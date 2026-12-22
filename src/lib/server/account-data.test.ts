// The export and the delete of an Account (ADR 0012, ADR 0016, CORE-55): two
// readers on one instance, the real stores over temporary SQLite files, and the
// request handled as src/pages/api/account does: the Account comes from the
// browser session only.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createCatalog, type Catalog } from '../catalog/catalog';
import { fakePublicRepo } from './public-repo.fake';
import { publicRepo } from './public-repo';
import { createAccounts, type AccountId, type Accounts, type Did } from './accounts';
import { handleAccountRequest } from './account-data';
import { makeInvite } from './invites';
import { readerOf, sessionCookie, signInAs } from './auth';
import { createAuthStore, type AuthStore } from './auth-store';
import { createLibraryStore, type LibraryStore } from './library-store';
import { createExperimental, type Experimental } from './experimental';
import { createHidden, type Hidden } from './hidden';
import { createGuests, type Guests } from './guests';
import { createGiftChecks, type GiftChecks } from './gift-checks';
import { createProfiles, type Profiles } from './profile';
import { createCoverPhotos, type CoverPhotos } from './cover-photos';
import { allPartsOff } from '../library/visible';
import { createPushSubscriptions, type PushSubscriptions } from './push';
import { openDatabase } from './migrate';
import { authSteps, librarySteps } from './migrations';
import { secretBox } from './secret-box';
import { createPublishing, type Publishing } from './publishing';
import { publishedCollections } from '../sharing/published';
import { createSharing, type RepoAccess, type Sharing } from './sharing';
import { retiredSharedCollections } from '../sharing/retired';

const alice: Did = 'did:plc:alice';
const bob: Did = 'did:plc:bob';
const app = 'https://atomes.test';
const collections = [
  'app.atomes.copy',
  'app.atomes.follow',
  'app.atomes.goal',
  'app.atomes.label',
  'app.atomes.loan',
  'app.atomes.note',
  'app.atomes.readingStatus',
  'app.atomes.toBuy',
];

let dir: string;
let accounts: Accounts;
let auth: AuthStore;
let library: LibraryStore;
let sharing: Sharing;
let publishing: Publishing;
let catalog: Catalog;
let push: PushSubscriptions;
let experimental: Experimental;
let profiles: Profiles;
let hidden: Hidden;
let guests: Guests;
let giftChecks: GiftChecks;
let photos: CoverPhotos;
// The reader's public repo on their PDS: none until a test gives one.
let repoOf: RepoAccess['repoOf'];

function open() {
  repoOf = () => Promise.resolve(undefined);
  const access: RepoAccess = { repoOf: (did) => repoOf(did) };
  const file = join(dir, 'library.sqlite');
  accounts = createAccounts(openDatabase(file, librarySteps));
  catalog = createCatalog({ file: join(dir, 'catalog.sqlite'), fetch: () => Promise.reject(new TypeError('offline')), host: 'catalog.test', accounts });
  auth = createAuthStore({ db: openDatabase(join(dir, 'auth.sqlite'), authSteps(accounts)), box: secretBox(randomBytes(32)) });
  library = createLibraryStore(openDatabase(file, librarySteps));
  push = createPushSubscriptions(openDatabase(file, librarySteps));
  experimental = createExperimental(openDatabase(file, librarySteps));
  hidden = createHidden(openDatabase(file, librarySteps));
  const libraryDb = openDatabase(file, librarySteps);
  profiles = createProfiles(libraryDb);
  guests = createGuests(libraryDb);
  giftChecks = createGiftChecks({ db: libraryDb });
  photos = createCoverPhotos(libraryDb);
  sharing = createSharing({ db: openDatabase(file, librarySteps), access, didOf: (account) => accounts.identitiesOf(account).did });
  publishing = createPublishing({
    db: openDatabase(file, librarySteps),
    library,
    profiles,
    hidden,
    editions: () => new Map(),
    access,
    didOf: (account) => accounts.identitiesOf(account).did,
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomes-account-data-'));
  open();
});

afterEach(() => {
  catalog.close();
  sharing.close();
  publishing.close();
  library.close();
  auth.close();
  accounts.close();
  rmSync(dir, { recursive: true, force: true });
});

function signedIn(did: Did): string {
  const response = signInAs(new Request(`${app}/dev/sign-in-as?did=${encodeURIComponent(did)}`), { store: auth, accounts });
  return /atomes_session=([^;]*)/.exec(response.headers.get('set-cookie')!)![1];
}

function request(cookie: string, method: string, path: string, body?: string): Promise<Response> {
  const request = new Request(`${app}${path}`, { method, body, headers: { cookie: `${sessionCookie}=${cookie}` } });
  const reader = readerOf(request, { store: auth })!;
  return handleAccountRequest(request, {
    account: reader.account,
    accounts,
    library,
    sharing,
    publishing,
    auth,
    revoke: () => Promise.resolve(),
    catalog,
    push,
    experimental,
    profiles,
    hidden,
    guests,
    giftChecks,
    photos,
  });
}

// One record in each collection, with the reader's name in it.
function fill(account: AccountId, name: string) {
  for (const collection of collections) library.put(account, collection, `${name}-1`, { $type: collection, owner: name });
}

test('the export holds the Hidden marks of the Account only', async () => {
  const a = signedIn(alice);
  signedIn(bob);
  hidden.set(accounts.ofDid(alice), 'work', 'wd:Q1', true);
  hidden.set(accounts.ofDid(alice), 'label', 'rkey1', true);
  hidden.set(accounts.ofDid(bob), 'series', 'wd:Q9', true);

  const body = (await (await request(a, 'GET', '/api/account/export')).json()) as { hidden: unknown };

  expect(body.hidden).toEqual({ works: ['wd:Q1'], series: [], labels: ['rkey1'] });
});

test('the export holds the Cover Photos of the Account only, and another Account imports them', async () => {
  const a = signedIn(alice);
  const b = signedIn(bob);
  const isbn = '9782723478991';
  const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3);
  for (const did of [alice, bob]) {
    library.put(accounts.ofDid(did), 'app.atomes.copy', '3abc', { $type: 'app.atomes.copy', isbn, works: [`isbn:${isbn}`], createdAt: '2026-01-01T00:00:00.000Z' });
  }
  photos.put(accounts.ofDid(alice), isbn, jpeg);
  photos.put(accounts.ofDid(bob), '9791099999993', Uint8Array.of(0xff, 0xd8, 0xff, 9));

  const file = await (await request(a, 'GET', '/api/account/export')).text();
  photos.forget(accounts.ofDid(bob));
  const imported = await request(b, 'POST', '/api/account/import', file);

  expect((JSON.parse(file) as { photos: unknown }).photos).toEqual([{ isbn, type: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') }]);
  expect(await imported.json()).toMatchObject({ photosAdded: 1 });
  expect(photos.get(accounts.ofDid(bob), isbn)?.bytes).toEqual(jpeg);
});

test('the export holds the Profile settings, with no link', async () => {
  const a = signedIn(alice);
  profiles.save(accounts.ofDid(alice), { name: 'Alice', audience: 'shared', parts: { ...allPartsOff, owned: true }, indexing: false, giftCheck: false });

  const body = (await (await request(a, 'GET', '/api/account/export')).json()) as { profile: unknown };

  expect(body.profile).toEqual({ name: 'Alice', audience: 'shared', parts: { ...allPartsOff, owned: true }, indexing: false, giftCheck: false });
});

test('the export holds every collection of the Account, Loans included, and no record of another Account', async () => {
  const a = signedIn(alice);
  signedIn(bob);
  fill(accounts.ofDid(alice), 'alice');
  fill(accounts.ofDid(bob), 'bob');
  library.put(accounts.ofDid(alice), 'app.atomes.copy', 'gone', { $type: 'app.atomes.copy', owner: 'alice' });
  library.delete(accounts.ofDid(alice), 'app.atomes.copy', 'gone');

  const response = await request(a, 'GET', '/api/account/export');

  expect(response.status).toBe(200);
  expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="atomes-library-\d{4}-\d{2}-\d{2}\.json"$/);
  const body = (await response.json()) as { records: Record<string, { rkey: string; value: unknown }[]>; identities: unknown };
  expect(Object.keys(body.records).sort()).toEqual(collections);
  for (const collection of collections) {
    expect(body.records[collection]).toEqual([{ rkey: 'alice-1', value: { $type: collection, owner: 'alice' } }]);
  }
  expect(body.identities).toEqual({ atprotoAccount: alice });
  expect(JSON.stringify(body)).not.toContain('bob');
});

// Every value of every row of the instance's SQLite files that holds one of these.
function rowsHolding(values: readonly string[]): string[] {
  const found: string[] = [];
  for (const name of ['library.sqlite', 'auth.sqlite', 'catalog.sqlite']) {
    const db = new DatabaseSync(join(dir, name), { readOnly: true });
    const tables = db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[];
    for (const { name: table } of tables) {
      for (const row of db.prepare(`select * from "${table}"`).all()) {
        const text = JSON.stringify(row);
        if (values.some((value) => text.includes(value))) found.push(`${name} ${table} ${text}`);
      }
    }
    db.close();
  }
  return found;
}

// What alice has on the instance: the Invite she signed up with, records,
// Shared choices, an email address, an OAuth session, a Series Correction,
// a Release Report, the push subscription of a device with a push sent, and
// the Experimental switch on.
// A reader whose Shared categories the migration of ATO-186 ended: their records wait for a delete from the PDS.
function markPending(account: AccountId) {
  const db = new DatabaseSync(join(dir, 'library.sqlite'));
  db.prepare('insert or ignore into sharing_pending (account) values (?)').run(account);
  db.close();
}

async function aliceEverywhere() {
  const invites = new DatabaseSync(join(dir, 'library.sqlite'));
  const { token: invite } = makeInvite(invites);
  invites.close();
  accounts.signIn(alice, invite);
  const a = signedIn(alice);
  const b = signedIn(bob);
  const account = accounts.ofDid(alice);
  fill(account, 'alice');
  fill(accounts.ofDid(bob), 'bob');
  markPending(account);
  const email = 'alice@example.test';
  const db = new DatabaseSync(join(dir, 'library.sqlite'));
  db.prepare("insert into identity (account, kind, value) values (?, 'email', ?)").run(account, email);
  db.close();
  await auth.sessions<{ token: string }>().set(alice, { token: 'sealed' });
  const corrections = new DatabaseSync(join(dir, 'catalog.sqlite'));
  const correct = corrections.prepare(
    "insert into series_correction (isbn, anchor, volume, account, created_at) values (?, '9782723478991', 1, ?, '2026-11-16T10:00:00.000Z')",
  );
  correct.run('9780000000001', account);
  correct.run('9780000000003', accounts.ofDid(bob));
  corrections
    .prepare("insert into release_report (account, kind, anchor, volume, isbn, day, reported_at) values (?, 'announced', '9782723478991', 57, null, '2027-01-20', '2026-11-30T10:00:00.000Z')")
    .run(account);
  corrections.close();
  push.save(account, { endpoint: 'https://fcm.googleapis.com/fcm/send/alice', p256dh: 'p', auth: 'a', device: 'Phone', language: 'en' }, '2026-11-30');
  push.markSent(account, ['9782723478991'], '2026-11-30', true);
  experimental.setOthersUnconfirmed(account, true);
  hidden.set(account, 'work', 'wd:Q1', true);
  photos.put(account, '9782723478991', Uint8Array.of(0xff, 0xd8, 0xff, 1));
  profiles.save(account, { name: 'Alice', audience: 'public', parts: allPartsOff, indexing: false, giftCheck: false });
  // Alice as owner, as visitor, and as a blocked reader.
  guests.ask(account, accounts.ofDid(bob));
  guests.ask(accounts.ofDid(bob), account);
  guests.accept(accounts.ofDid(bob), account);
  guests.ask(account, 'account-zed' as AccountId);
  guests.block(account, 'account-zed' as AccountId);
  guests.ask('account-zed' as AccountId, account);
  guests.block('account-zed' as AccountId, account);
  giftChecks.take(account, 'ip:203.0.113.9');
  giftChecks.take('account-zed' as AccountId, 'ip:203.0.113.9');
  expect(rowsHolding([account, email, alice]).length).toBeGreaterThan(0);
  return { a, b, account, email, invite };
}

test('after a delete, no row of any table holds the Account ID, the email address or the DID; the other reader keeps everything', async () => {
  const { a, b, account, email, invite } = await aliceEverywhere();
  const bobBefore = (await (await request(b, 'GET', '/api/account/export')).json()) as object;

  const response = await request(a, 'POST', '/api/account/delete');

  expect(response.status).toBe(200);
  expect(response.headers.get('set-cookie')).toMatch(/^atomes_session=; .*Max-Age=0/);
  expect(rowsHolding([account, email, alice])).toEqual([]);
  expect(readerOf(new Request(app, { headers: { cookie: `${sessionCookie}=${a}` } }), { store: auth })).toBeUndefined();
  expect({ ...((await (await request(b, 'GET', '/api/account/export')).json()) as object), exportedAt: 0 }).toEqual({ ...bobBefore, exportedAt: 0 });
  // The Invite stays used: nobody signs up with it again.
  expect(accounts.inviteIsOpen(invite)).toBe(false);
  // The Corrections stay, with no author: other readers use them.
  expect(catalog.correctionAccount('9780000000001')).toBeUndefined();
  expect(catalog.correctionAccount('9780000000003')).toBe(accounts.ofDid(bob));
});

test('a delete removes the records still waiting for a delete from the PDS of the linked AT Protocol Account', async () => {
  const pds = fakePublicRepo(alice);
  repoOf = () => Promise.resolve(publicRepo(pds.handler, alice, retiredSharedCollections));
  const a = signedIn(alice);
  fill(accounts.ofDid(alice), 'alice');
  markPending(accounts.ofDid(alice));
  pds.records.set('app.atomes.readingStatus/wd:Q1', {});
  pds.records.set('app.atomes.label/wd:Q2', {});

  const response = await request(a, 'POST', '/api/account/delete');

  expect(await response.json()).toEqual({ sharedLeft: false });
  expect(pds.records.size).toBe(0);
});

test('a delete while the PDS is down still removes everything on the instance, and says the records are left', async () => {
  const pds = fakePublicRepo(alice);
  repoOf = () => Promise.resolve(publicRepo(pds.handler, alice, retiredSharedCollections));
  const { a, account, email } = await aliceEverywhere();
  pds.records.set('app.atomes.readingStatus/wd:Q1', {});
  pds.network.online = false;

  const response = await request(a, 'POST', '/api/account/delete');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sharedLeft: true });
  expect(rowsHolding([account, email, alice])).toEqual([]);
  expect(pds.records.size).toBe(1);
});

test('a delete removes the published Public Profile from the PDS and forgets its row', async () => {
  const pds = fakePublicRepo(alice);
  repoOf = () => Promise.resolve(publicRepo(pds.handler, alice, publishedCollections));
  const a = signedIn(alice);
  const account = accounts.ofDid(alice);
  profiles.save(account, { name: 'Alice', audience: 'public', parts: { owned: true, statuses: true, toBuy: true, loans: true, follows: true, statistics: true }, indexing: false, giftCheck: false });
  await publishing.setPublished(account, true);
  expect(pds.records.has('app.atomes.profile/self')).toBe(true);

  const response = await request(a, 'POST', '/api/account/delete');

  expect(await response.json()).toEqual({ sharedLeft: false });
  expect(pds.records.size).toBe(0);
  expect(publishing.active(account)).toBe(false);
});
