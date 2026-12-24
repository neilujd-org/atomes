// The sign-in, Library and sharing parts of this server, built once from its
// settings: `auth.sqlite` and `library.sqlite` in DATA_DIR (ADR 0012, ADR 0013).
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NodeOAuthClient } from '@atproto/oauth-client-node';
import { createTransport } from 'nodemailer';
import { createAccessRequests, type AccessRequests } from './access-requests';
import type { Language } from '../i18n/i18n';
import { createAccounts, type AccountId, type Accounts } from './accounts';
import { cookieOf, type AuthDeps } from './auth';
import { createAuthStore } from './auth-store';
import type { EmailSignInDeps } from './email-sign-in';
import { createExperimental, type Experimental } from './experimental';
import { createSharingNotice, type SharingNotice } from './sharing-notice';
import type { LinkEmailDeps } from './link-email';
import { createLibraryStore, type LibraryStore } from './library-store';
import { devOutbox, smtpSender, type SendMail } from './mail';
import { openDatabase, openFile } from './migrate';
import { createHidden, type Hidden } from './hidden';
import { createCoverPhotos, type CoverPhotos } from './cover-photos';
import { createGuestMailSwitch, mailNewGuest, type GuestMailSwitch } from './guest-mail';
import { createGuests, type Guests } from './guests';
import { createGiftChecks, type GiftChecks } from './gift-checks';
import { createProfiles, type Profiles } from './profile';
import { authSteps, librarySteps } from './migrations';
import { createSafeFetch } from '@atproto-labs/fetch-node';
import { createOAuthClient, oauthPort, repoAccess, spaceHosts as oauthSpaceHosts } from './oauth';
import type { SpaceHosts } from './space-host';
import { createPushSubscriptions, type PushSubscriptions } from './push';
import { createRoles, type Roles } from './roles';
import { secretBox } from './secret-box';
import { settings, spaces as spacesSetting } from './settings';
import type { Edition } from '../catalog/catalog';
import { publishedCollections } from '../sharing/published';
import { createPublishing, type Publishing } from './publishing';
import { createSharing, logFailure, type Sharing } from './sharing';
import { retiredSharedCollections } from '../sharing/retired';
import { grantsPublishing, grantsRetiredSharing } from '../auth/client-config';
import { createSignInCodes } from './sign-in-codes';

let library: LibraryStore | undefined;
let accounts: Accounts | undefined;
let roles: Roles | undefined;
let accessRequests: AccessRequests | undefined;
let push: PushSubscriptions | undefined;
let experimental: Experimental | undefined;
let sharingNoticeStore: SharingNotice | undefined;
let profiles: Profiles | undefined;
let hidden: Hidden | undefined;
let coverPhotos: CoverPhotos | undefined;
let guests: Guests | undefined;
let guestMailSwitch: GuestMailSwitch | undefined;
let giftChecks: GiftChecks | undefined;
let sharing: Promise<Sharing> | undefined;
let publishing: Promise<Publishing> | undefined;
let auth: Promise<AuthDeps & { client: NodeOAuthClient }> | undefined;
let migrated: string | undefined;
let emailSignIn: Promise<EmailSignInDeps> | undefined;
let spaces: Promise<SpaceHosts> | undefined;

// Development only (import.meta.env.DEV, fixed at build time): the mails of
// the dev server, read on /dev/outbox. No mail leaves it.
export const outbox = devOutbox();

// The Space hosts of the readers (ADR 0024). Development only, with
// SPACE_HOST=fake: the in-memory fake, for the whole process. The check is on
// import.meta.env.DEV, fixed at build time: a built server never holds the fake.
export function spaceHosts(): Promise<SpaceHosts> {
  spaces ??=
    import.meta.env.DEV && process.env.SPACE_HOST === 'fake'
      ? import('./space-host.fake').then(({ fakeSpaceHosts }) => fakeSpaceHosts())
      : // https only, public addresses only, 10 s: the PDS address comes from a DID document.
        authDeps().then(({ client }) => oauthSpaceHosts(client, createSafeFetch({ responseMaxSize: 64 * 1024, timeout: 10_000 })));
  return spaces;
}

// Whether this request sees Spaces: SPACES=on. Development only, with
// SPACE_HOST=fake: the cookie `atomes-dev-spaces=on|off` wins for that browser,
// so the E2E server keeps SPACES off for every other spec (e2e/spaces.spec.ts).
export function spacesOn(request: Request): boolean {
  const forced = import.meta.env.DEV && process.env.SPACE_HOST === 'fake' ? cookieOf(request, 'atomes-dev-spaces') : undefined;
  return forced === 'on' || forced === 'off' ? forced === 'on' : spacesSetting(process.env);
}

// DATA_DIR, with the migration steps of `library.sqlite` and `auth.sqlite`
// run once, before any store opens (ADR 0016).
function dataDir() {
  if (migrated === undefined) {
    const { dataDir: dir, previewAccountEmail } = settings();
    mkdirSync(dir, { recursive: true });
    // The auth steps read the Accounts of library.sqlite.
    const libraryAccounts = createAccounts(openDatabase(join(dir, 'library.sqlite'), librarySteps));
    try {
      openDatabase(join(dir, 'auth.sqlite'), authSteps(libraryAccounts)).close();
      if (previewAccountEmail) libraryAccounts.ofEmail(previewAccountEmail);
    } finally {
      libraryAccounts.close();
    }
    migrated = dir;
  }
  return migrated;
}

const open = (name: string) => openFile(join(dataDir(), name));

// A service cached as a promise must not keep a rejection for ever: the next call starts it again.
function retryable<T>(promise: Promise<T>, forget: () => void): Promise<T> {
  promise.catch(forget);
  return promise;
}

export function libraryStore(): LibraryStore {
  library ??= createLibraryStore(open('library.sqlite'));
  return library;
}

// The Accounts and their identities, in `library.sqlite` (ADR 0016).
export function accountStore(): Accounts {
  accounts ??= createAccounts(open('library.sqlite'));
  return accounts;
}

// The Admin role (ADR 0020), in `library.sqlite`.
export function roleStore(): Roles {
  roles ??= createRoles(open('library.sqlite'));
  return roles;
}

// The Access Requests (ADR 0025), in `library.sqlite`, next to the Accounts.
export function accessRequestStore(): AccessRequests {
  accessRequests ??= createAccessRequests(open('library.sqlite'));
  return accessRequests;
}

// The push subscriptions of the devices (ADR 0023), in `library.sqlite`.
export function pushSubscriptions(): PushSubscriptions {
  push ??= createPushSubscriptions(open('library.sqlite'));
  return push;
}

// The Experimental switch of each Account (Settings), in `library.sqlite`.
export function experimentalSettings(): Experimental {
  experimental ??= createExperimental(open('library.sqlite'));
  return experimental;
}

// The one-time notice after sharing by category ended (ATO-186), in `library.sqlite`.
export function sharingNotice(): SharingNotice {
  sharingNoticeStore ??= createSharingNotice(open('library.sqlite'));
  return sharingNoticeStore;
}

// The Profiles (ADR 0022), in `library.sqlite`.
export function profileStore(): Profiles {
  profiles ??= createProfiles(open('library.sqlite'));
  return profiles;
}

// The Hidden marks (ADR 0022), in `library.sqlite`.
export function hiddenStore(): Hidden {
  hidden ??= createHidden(open('library.sqlite'));
  return hidden;
}

// The Cover Photos (ATO-34), in `library.sqlite`.
export function coverPhotoStore(): CoverPhotos {
  coverPhotos ??= createCoverPhotos(open('library.sqlite'));
  return coverPhotos;
}

// The Guests of Private Profiles (ADR 0022), in `library.sqlite`.
export function guestStore(): Guests {
  guests ??= createGuests(open('library.sqlite'));
  return guests;
}

// The switch "Email me when a reader accepts my request" of each Account, in `library.sqlite`.
export function guestMailSetting(): GuestMailSwitch {
  guestMailSwitch ??= createGuestMailSwitch(open('library.sqlite'));
  return guestMailSwitch;
}

// The mail to a new Guest (guest-mail.ts), after the owner accepted: the same sender as the Sign-in Code mail.
export async function mailNewGuestOf(owner: AccountId, visitor: AccountId, language: Language | null): Promise<void> {
  const { sendMail, site } = await emailSignInDeps();
  await mailNewGuest({ accounts: accountStore(), profiles: profileStore(), setting: guestMailSetting(), sendMail, site }, owner, visitor, language);
}

// The limits and the count of Gift Check (ADR 0022), in `library.sqlite`.
export function giftCheckStore(): GiftChecks {
  giftChecks ??= createGiftChecks({ db: open('library.sqlite') });
  return giftChecks;
}

// A new connection to `library.sqlite`, for a store of another module (admin-instance.ts).
export const libraryDatabase = () => open('library.sqlite');

export function authDeps(): Promise<AuthDeps & { client: NodeOAuthClient }> {
  auth ??= retryable((async () => {
    const { appOrigin, sessionKey } = settings();
    const store = createAuthStore({ db: open('auth.sqlite'), box: secretBox(sessionKey), seen: (account) => accountStore().seen(account) });
    const client = await createOAuthClient(settings(), store);
    // Signed in again: send what waited for the session (sharing.ts).
    const onSignedIn = (account: AccountId) =>
      sharingService()
        .then((sharing) => sharing.signedIn(account))
        .catch((error: unknown) => logFailure('after sign-in', error));
    // Publishing, or deletes that wait: the sign-in asks for write access again (ATO-76).
    const writes = async (account: AccountId) => {
      const [publishing, sharing] = await Promise.all([publishingService(), sharingService()]);
      return publishing.active(account) || sharing.pending(account);
    };
    return { oauth: oauthPort(client), store, accounts: accountStore(), appOrigin, client, onSignedIn, writes };
  })(), () => (auth = undefined));
  return auth;
}

// What waits to be deleted from the PDS after sharing by category (sharing.ts).
export function sharingService(): Promise<Sharing> {
  sharing ??= retryable(Promise.all([authDeps(), publishingService()]).then(([{ client }, publishing]) =>
    createSharing({
      db: open('library.sqlite'),
      access: repoAccess(client, grantsRetiredSharing, retiredSharedCollections),
      didOf: (account) => accountStore().identitiesOf(account).did,
      deferTo: (account) => publishing.active(account),
    }),
  ), () => (sharing = undefined));
  return sharing;
}

// The Public Profile published on the AT Protocol Account (ADR 0022, publishing.ts).
// Its session needs the scope of the published collections, so a reader signed in
// before signs in again once.
export function publishingService(): Promise<Publishing> {
  // The Catalog module imports this one: load it when the service starts, not at import.
  publishing ??= retryable(Promise.all([authDeps(), import('../catalog/instance')]).then(([{ client }, { catalog }]) =>
    createPublishing({
      db: open('library.sqlite'),
      library: libraryStore(),
      profiles: profileStore(),
      hidden: hiddenStore(),
      editions: (isbns) => {
        const found = new Map<string, Edition>();
        for (const isbn of isbns) {
          const edition = catalog().stored(isbn);
          if (edition) found.set(isbn, edition);
        }
        return found;
      },
      access: repoAccess(client, grantsPublishing, publishedCollections),
      didOf: (account) => accountStore().identitiesOf(account).did,
      // What sharing by category left, and waited for the Profile to end, is deleted now.
      afterUnpublish: (account) => sharingService().then((sharing) => void sharing.sync(account)),
    }),
  ), () => (publishing = undefined));
  return publishing;
}

// The Sign-in Codes in `auth.sqlite`, and the mail that sends them: SMTP in a
// built server (settings.ts requires SMTP_URL and MAIL_FROM there), the dev
// outbox on the dev server.
export function emailSignInDeps(): Promise<EmailSignInDeps> {
  emailSignIn ??= authDeps().then(({ store, onSignedIn }) => {
    const { smtpUrl, mailFrom, appOrigin, port } = settings();
    let sendMail: SendMail = outbox.send;
    if (!import.meta.env.DEV) {
      // A built server started with NODE_ENV=development skips that check: fail, never keep mails here.
      if (!smtpUrl || !mailFrom) throw new Error('SMTP_URL and MAIL_FROM are required in a built server');
      sendMail = smtpSender(createTransport(smtpUrl), mailFrom);
    }
    return { accounts: accountStore(), store, codes: createSignInCodes({ db: open('auth.sqlite') }), sendMail, onSignedIn, site: appOrigin ?? `http://127.0.0.1:${port}` };
  });
  return emailSignIn;
}

// Adding an email address in Settings: the Sign-in Codes and the mail of the sign-in.
export async function linkEmailDeps(): Promise<LinkEmailDeps> {
  const { store, codes, sendMail, site } = await emailSignInDeps();
  return { accounts: accountStore(), store, codes, sendMail, site };
}
