// The real AuthClient: the Atomes server signs the reader in (ADR 0013). The
// device keeps only the Account it saw last (its ID and handle, no token), so
// the session still opens offline (ADR 0002).
import { lookupEdition } from '../catalog/client';
import { staleNotice } from '../library/stale';
import { isNetworkFailure } from '../network';
import { toast } from '../toast';
import { indexedDbLocalCopy, type LocalCopy } from '../space/local-copy';
import { currentSubscription, forgetAlerts } from '../push/device';
import { instanceFetch, instanceOwner, openInstanceStore } from '../space/instance-store';
import type { Space } from '../space/queued-store';
import { deviceData } from './device-data';
import { accountKey } from './gate-boot';
import { signInPath } from './return-to';
import { gate, signOut, type Account, type AuthClient } from './session';

// The session check gives up after this: with no saved account, the gate then
// opens the sign-in screen, which says it needs the network. The screen stays
// hidden until then (gate-boot.ts).
const sessionTimeoutMs = 5_000;

export interface ServerClientDeps {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  // Posts the sign-in form: the page leaves.
  submitSignIn: (handle: string, returnTo: string) => void;
  localCopy: Pick<LocalCopy, 'move'>;
  // The push subscription of this browser (New Volume alerts, ADR 0023).
  pushSubscription?: () => Promise<Pick<PushSubscription, 'endpoint' | 'unsubscribe'> | null>;
}

// What a device of before Accounts saved: the reader's DID.
type SavedBefore = { did: string; handle: string };

export function serverAuthClient(deps: ServerClientDeps): AuthClient {
  function savedValue(): Account | SavedBefore | undefined {
    const value = deps.storage.getItem(accountKey);
    return value ? (JSON.parse(value) as Account | SavedBefore) : undefined;
  }
  // Offline with the old shape, the DID stays the key of the local copy.
  function saved(): Account | undefined {
    const value = savedValue();
    return value && 'did' in value ? { id: value.did, handle: value.handle } : value;
  }

  return {
    async init() {
      let response: Response;
      let answer: Account | undefined;
      const timeout = AbortSignal.timeout(sessionTimeoutMs);
      try {
        response = await deps.fetch('/api/session', { cache: 'no-store', credentials: 'same-origin', signal: timeout });
        // The body too: WebKit cuts the answer of a page that leaves, and the
        // status can have come by then. That is the network failing, as below.
        if (response.ok) answer = (await response.json()) as Account;
      } catch (caught) {
        // A server that does not answer is out of reach, as with no network.
        // Read the signal, not the error: WebKit rejects with AbortError, not TimeoutError.
        const error = timeout.aborted ? new TypeError('No answer from /api/session', { cause: caught }) : caught;
        if (!isNetworkFailure(error)) throw error;
        // Offline: the device copy and the write queue still work (ADR 0013).
        const account = saved();
        if (!account) throw error;
        return account;
      }
      if (response.status === 401) {
        deps.storage.removeItem(accountKey);
        return undefined;
      }
      if (!answer) throw new Error(`HTTP ${response.status} for /api/session`);
      const { id, handle, email, atproto, admin } = answer;
      const account: Account = { id, handle, email, atproto, admin };
      // First answer with an Account on a device of before Accounts: the local
      // copy, the write queue and the sync state move from the DID key, once,
      // before any store opens, then the new shape is saved (ADR 0016).
      const before = savedValue();
      if (before && 'did' in before && before.did !== id) await deps.localCopy.move(instanceOwner(before.did), instanceOwner(id));
      deps.storage.setItem(accountKey, JSON.stringify(account));
      return account;
    },
    signIn(handle, returnTo) {
      deps.submitSignIn(handle, returnTo);
      // The page leaves for the PDS.
      return new Promise(() => {});
    },
    async signOut() {
      // While the session still holds: no push reaches this device after it.
      const subscription = await deps.pushSubscription?.().catch(() => null);
      if (subscription) await forgetAlerts(deps.fetch, subscription);
      deps.storage.removeItem(accountKey);
      const response = await deps.fetch('/oauth/sign-out', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status} for /oauth/sign-out`);
    },
  };
}

function submitSignIn(handle: string, returnTo: string) {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = '/oauth/sign-in';
  for (const [name, value] of [
    ['handle', handle],
    ['next', returnTo],
  ]) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}

export function createAuthClient(): AuthClient {
  return serverAuthClient({
    fetch: (input, init) => fetch(input, init),
    storage: localStorage,
    submitSignIn,
    localCopy: indexedDbLocalCopy(),
    pushSubscription: currentSubscription,
  });
}

let checked: Promise<Account | undefined> | undefined;

// The session check of this page load: the gate (AppShell) and the screen
// share one ask to the server. A check that failed is not kept: the next ask
// tries again.
export function checkedAccount(): Promise<Account | undefined> {
  return (checked ??= createAuthClient()
    .init()
    .catch((error: unknown) => {
      checked = undefined;
      throw error;
    }));
}

// The gate of every app screen: a visitor with no session goes to the sign-in
// screen, which sends them back here after the sign-in. A screen that stays
// shows if gateBootScript hid it.
// A reader who leaves the screen during the check goes where they asked, not
// to the sign-in screen (ATO-66): WebKit cuts the check with the TypeError of
// offline, so with no saved account the gate gives the sign-in screen. WebKit
// sends beforeunload before it cuts the check (pagehide comes too late).
export async function gateScreen(): Promise<void> {
  let leaving = false;
  const leave = () => (leaving = true);
  addEventListener('beforeunload', leave);
  // AppShell marks the page when the instance has the Landing page (LANDING_PAGE).
  const landing = document.documentElement.dataset.landing === 'on';
  const href = await gate({ init: checkedAccount }, location.pathname + location.search + location.hash, { landing }).finally(() =>
    removeEventListener('beforeunload', leave),
  );
  if (href && leaving) return;
  if (href) location.replace(href);
  else delete document.documentElement.dataset.gate;
}

// Signs the reader out of this device and the server (Settings, sidebar), then
// goes to the sign-in screen. Gives the message to show instead when something
// went wrong that the reader must read first: the page stays.
export async function signOutHere(): Promise<string | undefined> {
  const account = await checkedAccount().catch(() => undefined);
  const { message } = account ? await signOut(createAuthClient(), account, deviceData(indexedDbLocalCopy())) : {};
  if (!message) location.replace(signInPath);
  return message;
}

// The signed-in reader and their Library store on this instance. Undefined when
// signed out: the gate is sending the visitor to the sign-in screen.
// A change refused because another device changed the record first gets a
// toast that names the book (ADR 0012).
// One store per page load: the screens of a page (the Book page and its Labels
// island) share one write queue, so a waiting save is never sent twice. An
// open that failed is not kept: the next ask opens again, with no reload.
export function openOwnSpace(): Promise<{ account: Account; space: Space } | undefined> {
  return (own ??= openStore().catch((error: unknown) => {
    own = undefined;
    throw error;
  }));
}

let own: Promise<{ account: Account; space: Space } | undefined> | undefined;

async function openStore(): Promise<{ account: Account; space: Space } | undefined> {
  const account = await checkedAccount();
  if (!account) return undefined;
  const space = openInstanceStore(instanceFetch, account.id, indexedDbLocalCopy(), (write) => {
    void staleNotice(write, { space, lookup: lookupEdition }).then((text) => toast(text, { error: true }));
  });
  return { account, space };
}
