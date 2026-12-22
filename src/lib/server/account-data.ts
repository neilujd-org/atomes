// What a reader can do with the data this instance keeps of them (ADR 0012,
// ADR 0016, CORE-55), always for the Account of the browser session: no
// request names an Account.
//   GET  /api/account/export  One JSON file: every record of the Account, in
//                             lexicon shape, by collection, its Hidden marks,
//                             its Cover Photos (base64) and its identities.
//   POST /api/account/import  Merges an export file into the Library
//                             (account-import.ts).
//   POST /api/account/delete  Deletes the Account: records, Shared choices,
//                             identities, sessions, OAuth session. Answers
//                             { sharedLeft } and removes the cookie.
// The privacy notice (src/pages/privacy.astro) points to both.
import { lexicons } from '../library/records';
import type { AccountId, Accounts, Did } from './accounts';
import { sessionCookieHeader } from './auth';
import type { AuthStore } from './auth-store';
import type { Experimental } from './experimental';
import { importRequest } from './account-import';
import type { Hidden } from './hidden';
import type { CoverPhotos } from './cover-photos';
import type { Guests } from './guests';
import type { GiftChecks } from './gift-checks';
import type { Profiles } from './profile';
import type { LibraryStore } from './library-store';
import type { PushSubscriptions } from './push';
import type { Publishing } from './publishing';
import type { Sharing } from './sharing';

// What the delete of an Account needs: every store that keeps a row of it.
export interface DeleteDeps {
  accounts: Pick<Accounts, 'identitiesOf' | 'forget'>;
  library: Pick<LibraryStore, 'forget'>;
  sharing: Pick<Sharing, 'forget'>;
  // The Public Profile published on the PDS (ADR 0022): its records go with the Account.
  publishing: Pick<Publishing, 'forget'>;
  auth: Pick<AuthStore, 'forget'>;
  // Ends the OAuth session of the DID on its PDS and here (OAuthPort.revoke).
  revoke: (did: Did) => Promise<void>;
  // The Catalog keeps a Series Correction for every reader, without its author.
  catalog: { forgetAuthor(account: AccountId): void };
  // The push subscriptions of every device of the Account (ADR 0023).
  push: Pick<PushSubscriptions, 'forget'>;
  // The Experimental switch of Settings.
  experimental: Pick<Experimental, 'forget'>;
  // The Profile (ADR 0022).
  profiles: Pick<Profiles, 'forget'>;
  // The Hidden marks (ADR 0022).
  hidden: Pick<Hidden, 'forget'>;
  // Its Guests, requests and blocks, as owner and as visitor (ADR 0022).
  guests: Pick<Guests, 'forget'>;
  // Its Gift Check counts (ADR 0022).
  giftChecks: Pick<GiftChecks, 'forget'>;
  // Its Cover Photos (ATO-34).
  photos: Pick<CoverPhotos, 'forget'>;
}

export interface AccountDataDeps extends DeleteDeps {
  account: AccountId;
  hidden: Pick<Hidden, 'marks' | 'set' | 'forget'>;
  library: Pick<LibraryStore, 'changesSince' | 'get' | 'list' | 'put' | 'forget'>;
  profiles: Pick<Profiles, 'settings' | 'save' | 'forget'>;
  photos: Pick<CoverPhotos, 'list' | 'get' | 'put' | 'isFull' | 'forget'>;
  // After each record the import writes, as the Library API does (the Profile mirror).
  onWrite?: (collection: string, rkey: string) => void;
  // After an import that added Hidden marks or made the Profile Private: the PDS must follow.
  onImported?: () => void;
}

// Every record type of the lexicons (ADR 0010).
const recordCollections = [...lexicons].flatMap((doc) => (doc.defs.main?.type === 'record' ? [doc.id] : [])).sort();

const noStore = { 'cache-control': 'no-store' };

export async function handleAccountRequest(request: Request, deps: AccountDataDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/account/export' && request.method === 'GET') return exportLibrary(deps);
  if (pathname === '/api/account/import' && request.method === 'POST') return importRequest(request, deps);
  if (pathname === '/api/account/delete' && request.method === 'POST') return deleteAccount(deps);
  return Response.json({ error: 'NotFound', message: 'Not found' }, { status: 404, headers: noStore });
}

function exportLibrary({ account, accounts, library, hidden, profiles, photos }: AccountDataDeps): Response {
  const records: Record<string, { rkey: string; value: unknown }[]> = Object.fromEntries(recordCollections.map((collection) => [collection, []]));
  for (const { collection, rkey, value } of library.changesSince(account, 0).records) {
    (records[collection] ??= []).push({ rkey, value });
  }
  for (const list of Object.values(records)) list.sort((a, b) => (a.rkey < b.rkey ? -1 : a.rkey > b.rkey ? 1 : 0));
  const { did, email } = accounts.identitiesOf(account);
  const now = new Date();
  // The Profile settings, with no link: the import never brings a link (ADR 0022).
  const profile = { ...profiles.settings(account), link: undefined };
  const photoList = photos.list(account).flatMap(({ isbn }) => {
    const photo = photos.get(account, isbn);
    return photo ? [{ isbn, type: 'image/jpeg', data: Buffer.from(photo.bytes).toString('base64') }] : [];
  });
  const body = { exportedAt: now.toISOString(), identities: { email, atprotoAccount: did }, records, hidden: hidden.marks(account), profile, photos: photoList };
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      ...noStore,
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="atomes-library-${now.toISOString().slice(0, 10)}.json"`,
    },
  });
}

// The full delete of an Account (CORE-55), for "Delete my account" and for the
// delete by an Admin (ADR 0020): the Shared records on the PDS first, while the
// OAuth session can still reach it; then every row of the instance, whatever
// the PDS answered: the Library, the author of its Series Corrections, its
// push subscriptions, its Experimental switch, its sessions, its open Invites, its role, its
// identities and the Account.
// `sharedLeft`: the Shared or published records stay on the PDS, which could not be reached.
export async function forgetAccount(account: AccountId, { accounts, library, sharing, publishing, auth, revoke, catalog, push, experimental, profiles, hidden, guests, giftChecks, photos }: DeleteDeps): Promise<{ sharedLeft: boolean }> {
  const { did } = accounts.identitiesOf(account);
  const shared = await sharing.forget(account);
  const published = await publishing.forget(account);
  const sharedLeft = shared.sharedLeft || published.publishedLeft;
  if (did) await revoke(did).catch(() => undefined);
  library.forget(account);
  catalog.forgetAuthor(account);
  push.forget(account);
  experimental.forget(account);
  profiles.forget(account);
  hidden.forget(account);
  guests.forget(account);
  giftChecks.forget(account);
  photos.forget(account);
  auth.forget(account, did);
  accounts.forget(account);
  return { sharedLeft };
}

async function deleteAccount(deps: AccountDataDeps): Promise<Response> {
  const { sharedLeft } = await forgetAccount(deps.account, deps);
  return Response.json({ sharedLeft }, { headers: { ...noStore, 'set-cookie': sessionCookieHeader('', 0) } });
}
