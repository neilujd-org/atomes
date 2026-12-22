import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { AccountId, Did } from './accounts';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { fakePublicRepo, type FakePublicRepo } from './public-repo.fake';
import { publicRepo } from './public-repo';
import { createSharing, type Sharing } from './sharing';
import { retiredSharedCollections } from '../sharing/retired';

const owner = 'account-owner' as AccountId;
const other = 'account-other' as AccountId;
const dids = new Map<AccountId, Did>([
  [owner, 'did:plc:owner'],
  [other, 'did:plc:other'],
]);
const accountOf = (did: Did) => [...dids].find(([, each]) => each === did)![0];
const at = '2026-11-13T10:00:00.000Z';

let db: DatabaseSync;
let pds: Map<AccountId, FakePublicRepo>;
// Accounts whose OAuth session has ended.
let ended: Set<string>;
// Accounts with a Public Profile published.
let publishing: Set<string>;
let sharing: Sharing;

beforeEach(() => {
  db = openDatabase(':memory:', librarySteps);
  pds = new Map([owner, other].map((account) => [account, fakePublicRepo(dids.get(account)!)]));
  ended = new Set();
  publishing = new Set();
  sharing = createSharing({
    db,
    access: { repoOf: (did) => Promise.resolve(ended.has(accountOf(did)) ? undefined : publicRepo(pds.get(accountOf(did))!.handler, did, retiredSharedCollections, { wait: () => Promise.resolve(), now: () => Date.now() })) },
    didOf: (account) => dids.get(account),
    deferTo: (account) => publishing.has(account),
  });
});

afterEach(() => sharing.close());

// What sharing by category left on the PDS of a reader, and what else lives there.
function leftBySharing(account = owner) {
  const records = pds.get(account)!.records;
  records.set('app.atomes.readingStatus/wd:Q1', { $type: 'app.atomes.readingStatus', work: 'wd:Q1', status: 'read', updatedAt: at });
  records.set('app.atomes.readingStatus/wd:Q2', { $type: 'app.atomes.readingStatus', work: 'wd:Q2', status: 'reading', updatedAt: at });
  records.set('app.atomes.label/3l2label', { $type: 'app.atomes.label', name: 'Manga', works: ['wd:Q1'], createdAt: at });
  records.set('app.atomes.follow/wd:Q673', { $type: 'app.atomes.follow', series: 'wd:Q673', status: 'following', updatedAt: at });
  records.set('app.atomes.copy/3l2copy', { $type: 'app.atomes.copy', isbn: '9782723478991', createdAt: at });
}
const keys = (account = owner) => [...pds.get(account)!.records.keys()].sort();
const markPending = (account = owner) => db.prepare('insert into sharing_pending (account) values (?)').run(account);

describe('deleting what sharing by category left on the PDS', () => {
  test('a pending reader gets every record of the three collections deleted, and the mark cleared', async () => {
    leftBySharing();
    markPending();

    await sharing.sync(owner);

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(sharing.pending(owner)).toBe(false);
  });

  test('a reader that is not pending is not touched', async () => {
    leftBySharing();

    await sharing.sync(owner);

    expect(keys()).toHaveLength(5);
    expect(pds.get(owner)!.calls).toEqual([]);
  });

  test('another reader is not touched', async () => {
    leftBySharing();
    leftBySharing(other);
    markPending();

    await sharing.sync(owner);

    expect(keys(other)).toHaveLength(5);
  });

  test('an ended session stays pending until the reader signs in again, then it deletes', async () => {
    leftBySharing();
    markPending();
    ended.add(owner);

    await sharing.sync(owner);
    await sharing.syncPending();

    expect(keys()).toHaveLength(5);
    expect(sharing.pending(owner)).toBe(true);

    ended.delete(owner);
    await sharing.signedIn(owner);

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(sharing.pending(owner)).toBe(false);
  });

  test('a PDS that cannot be reached leaves the reader pending, and the next try finishes', async () => {
    leftBySharing();
    markPending();
    pds.get(owner)!.network.online = false;

    await expect(sharing.sync(owner)).resolves.toBeUndefined();
    expect(sharing.pending(owner)).toBe(true);

    pds.get(owner)!.network.online = true;
    await sharing.syncPending();

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(sharing.pending(owner)).toBe(false);
  });

  test('syncPending tries every pending reader', async () => {
    leftBySharing();
    leftBySharing(other);
    markPending();
    markPending(other);

    await sharing.syncPending();

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(keys(other)).toEqual(['app.atomes.copy/3l2copy']);
  });

  test('while a Public Profile is published, only Labels go: the Profile owns the other two collections', async () => {
    leftBySharing();
    markPending();
    publishing.add(owner);

    await sharing.sync(owner);

    expect(keys()).toEqual(['app.atomes.copy/3l2copy', 'app.atomes.follow/wd:Q673', 'app.atomes.readingStatus/wd:Q1', 'app.atomes.readingStatus/wd:Q2']);
    expect(sharing.pending(owner)).toBe(true);

    publishing.delete(owner);
    await sharing.sync(owner);

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(sharing.pending(owner)).toBe(false);
  });

  test('an Account with no DID stays pending and nothing throws', async () => {
    dids.delete(other);
    markPending(other);

    await sharing.sync(other);

    expect(sharing.pending(other)).toBe(true);
    dids.set(other, 'did:plc:other');
  });
});

describe('deleting an Account', () => {
  test('a pending reader has the records deleted from the PDS', async () => {
    leftBySharing();
    markPending();

    expect(await sharing.forget(owner)).toEqual({ sharedLeft: false });

    expect(keys()).toEqual(['app.atomes.copy/3l2copy']);
    expect(sharing.pending(owner)).toBe(false);
  });

  test('says records may be left when the session has ended, and forgets the mark anyway', async () => {
    leftBySharing();
    markPending();
    ended.add(owner);

    expect(await sharing.forget(owner)).toEqual({ sharedLeft: true });

    expect(sharing.pending(owner)).toBe(false);
  });

  test('a reader that is not pending: nothing to delete', async () => {
    expect(await sharing.forget(owner)).toEqual({ sharedLeft: false });
    expect(pds.get(owner)!.calls).toEqual([]);
  });
});

test('a reader who turns publishing on while the delete runs keeps the records published after that', async () => {
  leftBySharing();
  markPending();
  // Publishing turns on after the first delete.
  publishing.has = () => pds.get(owner)!.calls.some((call) => call.endsWith('deleteRecord'));

  await sharing.sync(owner);

  expect(keys()).toEqual(['app.atomes.copy/3l2copy', 'app.atomes.follow/wd:Q673', 'app.atomes.readingStatus/wd:Q1']);
  expect(sharing.pending(owner)).toBe(true);
});
