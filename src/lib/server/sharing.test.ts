import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { AccountId, Did } from './accounts';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { fakePublicRepo, type FakePublicRepo } from './public-repo.fake';
import { publicRepo } from './public-repo';
import { createSharing, NeedsConsentError, type Sharing } from './sharing';

const owner = 'account-owner' as AccountId;
const other = 'account-other' as AccountId;
// The DID identity of each Account: the PDS knows only these.
const dids = new Map<AccountId, Did>([
  [owner, 'did:plc:owner'],
  [other, 'did:plc:other'],
]);
const accountOf = (did: Did) => [...dids].find(([, each]) => each === did)![0];
const at = '2026-11-13T10:00:00.000Z';
const onePiece = 'wd:Q1';
const secret = 'wd:Q-secret';

const status = (work: string, state = 'read') => ({ $type: 'app.atomes.readingStatus', work, isbn: '9782723478991', status: state, updatedAt: at });
const label = (name: string, works: string[]) => ({ $type: 'app.atomes.label', name, works, createdAt: at });
const follow = (series: string) => ({ $type: 'app.atomes.follow', series, anchorIsbn: '9782723478991', status: 'following', updatedAt: at });
const copy = { $type: 'app.atomes.copy', isbn: '9782723478991', works: [onePiece], createdAt: at };
const loan = { $type: 'app.atomes.loan', copy: '3l2copy', borrower: 'Alice', lentAt: at, createdAt: at };
const toBuy = { $type: 'app.atomes.toBuy', isbn: '9782723488525', createdAt: at };

let library: LibraryStore;
let pds: Map<AccountId, FakePublicRepo>;
// Accounts whose session may not write Shared records.
let noConsent: Set<string>;
let sharing: Sharing;

beforeEach(() => {
  library = createLibraryStore(openDatabase(':memory:', librarySteps));
  pds = new Map([owner, other].map((account) => [account, fakePublicRepo(dids.get(account)!)]));
  noConsent = new Set();
  sharing = createSharing({
    db: openDatabase(':memory:', librarySteps),
    library,
    access: {
      repoOf: (did) => Promise.resolve(noConsent.has(accountOf(did)) ? undefined : publicRepo(pds.get(accountOf(did))!.handler, did)),
    },
    didOf: (account) => dids.get(account),
  });
});

afterEach(() => {
  sharing.close();
  library.close();
});

// The whole Library of the owner: every record type.
function fillLibrary(account = owner) {
  library.put(account, 'app.atomes.readingStatus', onePiece, status(onePiece));
  library.put(account, 'app.atomes.readingStatus', secret, status(secret));
  library.put(account, 'app.atomes.label', '3l2label', label('Manga', [onePiece, secret]));
  library.put(account, 'app.atomes.follow', 'wd:Q673', follow('wd:Q673'));
  library.put(account, 'app.atomes.copy', '3l2copy', copy);
  library.put(account, 'app.atomes.loan', '3l2loan', loan);
  library.put(account, 'app.atomes.toBuy', '9782723488525', toBuy);
}

const publicKeys = (account = owner) => [...pds.get(account)!.records.keys()].sort();

describe('sharing a category', () => {
  test('writes its records to the public repo, and never a Copy, Loan or To Buy record', async () => {
    fillLibrary();

    await sharing.setShared(owner, 'readingStatuses', true);
    await sharing.setShared(owner, 'labels', true);
    await sharing.setShared(owner, 'follows', true);

    expect(publicKeys()).toEqual([
      'app.atomes.follow/wd:Q673',
      'app.atomes.label/3l2label',
      `app.atomes.readingStatus/${secret}`,
      `app.atomes.readingStatus/${onePiece}`,
    ]);
    expect(pds.get(owner)!.records.get(`app.atomes.readingStatus/${onePiece}`)).toEqual(status(onePiece));
    const everything = JSON.stringify([...pds.get(owner)!.records.values()]);
    expect(everything).not.toMatch(/app\.atomes\.(copy|loan|toBuy)|Alice|9782723488525/);
  });
});

describe('a shared follow (ADR 0023)', () => {
  test('never carries the Volumes the reader dismissed: Dismiss is Private', async () => {
    library.put(owner, 'app.atomes.follow', 'wd:Q673', { ...follow('wd:Q673'), since: at, dismissed: ['113'] });

    await sharing.setShared(owner, 'follows', true);

    expect(pds.get(owner)!.records.get('app.atomes.follow/wd:Q673')).toEqual({ ...follow('wd:Q673'), since: at });
  });
});

describe('a shared follow with Volumes from another edition (CORE-227)', () => {
  test('reaches the PDS without them: they are ISBNs of Copies, which are never Shared; the instance keeps them', async () => {
    const counted = { ...follow('wd:Q673'), otherEditions: ['9782723446884', '9782723446907'] };
    library.put(owner, 'app.atomes.follow', 'wd:Q673', counted);

    await sharing.setShared(owner, 'follows', true);
    expect(pds.get(owner)!.records.get('app.atomes.follow/wd:Q673')).toEqual(follow('wd:Q673'));

    // A change of the record later: still without them.
    library.put(owner, 'app.atomes.follow', 'wd:Q673', { ...counted, otherEditions: ['9782723446884'] });
    await sharing.recordChanged(owner, 'app.atomes.follow', 'wd:Q673');
    expect(JSON.stringify([...pds.get(owner)!.records.values()])).not.toMatch(/otherEditions|9782723446884/);
    expect(library.get(owner, 'app.atomes.follow', 'wd:Q673')).toMatchObject({ otherEditions: ['9782723446884'] });
  });
});

describe('a shared Reading Status with its days (ADR 0019)', () => {
  test('carries its start day and finish day to the public repo', async () => {
    const dated = { ...status(onePiece), startedAt: '2026-11-02T00:00:00.000Z', finishedAt: '2026-11-12T00:00:00.000Z' };
    library.put(owner, 'app.atomes.readingStatus', onePiece, dated);

    await sharing.setShared(owner, 'readingStatuses', true);

    expect(pds.get(owner)!.records.get(`app.atomes.readingStatus/${onePiece}`)).toEqual(dated);
  });
});

describe('a Work kept Private inside a Shared category', () => {
  test('keeps its Reading Status off the PDS and leaves it out of the shared Labels', async () => {
    fillLibrary();
    await sharing.setPrivate(owner, secret, true);

    await sharing.setShared(owner, 'readingStatuses', true);
    await sharing.setShared(owner, 'labels', true);

    expect(publicKeys()).toEqual(['app.atomes.label/3l2label', `app.atomes.readingStatus/${onePiece}`]);
    expect(pds.get(owner)!.records.get('app.atomes.label/3l2label')).toEqual(label('Manga', [onePiece]));
    expect(JSON.stringify([...pds.get(owner)!.records.values()])).not.toContain(secret);
    // The instance keeps the whole record: the devices still see it.
    expect(library.get(owner, 'app.atomes.label', '3l2label')).toEqual(label('Manga', [onePiece, secret]));
  });

  test('made Private after sharing, leaves the PDS; made Shared again, comes back', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);

    expect((await sharing.setPrivate(owner, secret, true)).privateWorks).toEqual([secret]);
    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${onePiece}`]);

    await sharing.setPrivate(owner, secret, false);
    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${secret}`, `app.atomes.readingStatus/${onePiece}`]);
  });

  test('stays off the PDS when its Reading Status changes later', async () => {
    fillLibrary();
    await sharing.setPrivate(owner, secret, true);
    await sharing.setShared(owner, 'readingStatuses', true);

    library.put(owner, 'app.atomes.readingStatus', secret, status(secret, 'reading'));
    await sharing.recordChanged(owner, 'app.atomes.readingStatus', secret);

    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${onePiece}`]);
  });
});

describe('unsharing a category', () => {
  test('deletes its records from the PDS and leaves the other Shared categories', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    await sharing.setShared(owner, 'follows', true);

    const after = await sharing.setShared(owner, 'readingStatuses', false);

    expect(publicKeys()).toEqual(['app.atomes.follow/wd:Q673']);
    expect(after).toMatchObject({ shared: { readingStatuses: false, follows: true, labels: false }, pending: false });
    // The records stay on the instance, Private.
    expect(library.list(owner, 'app.atomes.readingStatus')).toHaveLength(2);
  });

  test('when the PDS cannot be reached, is saved and pending, and the next sync deletes', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    pds.get(owner)!.network.online = false;

    expect(await sharing.setShared(owner, 'readingStatuses', false)).toMatchObject({ shared: { readingStatuses: false }, pending: true });

    pds.get(owner)!.network.online = true;
    expect(await sharing.sync(owner)).toMatchObject({ pending: false });
    expect(publicKeys()).toEqual([]);
  });
});

describe('a record that changes after sharing', () => {
  test('reaches the PDS when its category is Shared, and a delete removes it', async () => {
    await sharing.setShared(owner, 'readingStatuses', true);

    library.put(owner, 'app.atomes.readingStatus', onePiece, status(onePiece, 'reading'));
    await sharing.recordChanged(owner, 'app.atomes.readingStatus', onePiece);
    expect(pds.get(owner)!.records.get(`app.atomes.readingStatus/${onePiece}`)).toEqual(status(onePiece, 'reading'));

    library.delete(owner, 'app.atomes.readingStatus', onePiece);
    await sharing.recordChanged(owner, 'app.atomes.readingStatus', onePiece);
    expect(publicKeys()).toEqual([]);
  });

  test('stays on the instance when its category is not Shared, and calls no PDS', async () => {
    await sharing.setShared(owner, 'labels', true);
    const calls = pds.get(owner)!.calls.length;

    for (const [collection, rkey, value] of [
      ['app.atomes.readingStatus', onePiece, status(onePiece)],
      ['app.atomes.copy', '3l2copy', copy],
      ['app.atomes.loan', '3l2loan', loan],
      ['app.atomes.toBuy', '9782723488525', toBuy],
    ] as const) {
      library.put(owner, collection, rkey, value);
      await sharing.recordChanged(owner, collection, rkey);
    }

    expect(publicKeys()).toEqual([]);
    expect(pds.get(owner)!.calls.length).toBe(calls);
  });
});

describe('a failure halfway', () => {
  test('leaves the sharing pending; the next change finishes it, and a second sync writes nothing', async () => {
    fillLibrary();
    pds.get(owner)!.network.failAfter = 1;

    expect(await sharing.setShared(owner, 'readingStatuses', true)).toMatchObject({ shared: { readingStatuses: true }, pending: true });
    expect(publicKeys()).toHaveLength(1);

    pds.get(owner)!.network.failAfter = undefined;
    library.put(owner, 'app.atomes.follow', 'wd:Q673', follow('wd:Q673'));
    await sharing.recordChanged(owner, 'app.atomes.follow', 'wd:Q673');
    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${secret}`, `app.atomes.readingStatus/${onePiece}`]);
    expect((await sharing.state(owner)).pending).toBe(false);

    const writes = pds.get(owner)!.calls.filter((call) => call.startsWith('POST')).length;
    await sharing.sync(owner);
    expect(pds.get(owner)!.calls.filter((call) => call.startsWith('POST')).length).toBe(writes);
  });
});

describe('the permission to write Shared records', () => {
  test('missing, sharing is refused and nothing is saved or written', async () => {
    fillLibrary();
    noConsent.add(owner);

    await expect(sharing.setShared(owner, 'readingStatuses', true)).rejects.toThrow(NeedsConsentError);
    expect(await sharing.state(owner)).toMatchObject({ shared: { readingStatuses: false }, canShare: false, pending: false });
    expect(publicKeys()).toEqual([]);
  });

  test('missing, unsharing is still saved, pending until the reader signs in again', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    noConsent.add(owner);

    expect(await sharing.setShared(owner, 'readingStatuses', false)).toMatchObject({ shared: { readingStatuses: false }, pending: true });

    noConsent.delete(owner);
    await sharing.sync(owner);
    expect(publicKeys()).toEqual([]);
  });
});

describe('each reader', () => {
  test('shares only their own records, to their own repo', async () => {
    fillLibrary(owner);
    library.put(other, 'app.atomes.readingStatus', 'wd:Q-other', status('wd:Q-other'));

    await sharing.setShared(owner, 'readingStatuses', true);
    await sharing.setPrivate(owner, 'wd:Q-other', true);

    expect(publicKeys(owner)).toEqual([`app.atomes.readingStatus/${secret}`, `app.atomes.readingStatus/${onePiece}`]);
    expect(publicKeys(other)).toEqual([]);
    expect(await sharing.state(other)).toMatchObject({ shared: { readingStatuses: false }, privateWorks: [] });
  });
});

describe('what a Shared record may reveal', () => {
  test('a Reading Status whose record key is a Private Work stays off the PDS, whatever its work field says', async () => {
    library.put(owner, 'app.atomes.readingStatus', secret, status(onePiece));
    await sharing.setPrivate(owner, secret, true);

    await sharing.setShared(owner, 'readingStatuses', true);
    library.put(owner, 'app.atomes.readingStatus', secret, status(onePiece, 'reading'));
    await sharing.recordChanged(owner, 'app.atomes.readingStatus', secret);

    expect(publicKeys()).toEqual([]);
  });

  test('a Label whose Works are all Private is not Shared, and leaves the PDS', async () => {
    library.put(owner, 'app.atomes.label', '3l2secret', label('Secret Santa', [secret]));
    library.put(owner, 'app.atomes.label', '3l2empty', label('To sort', []));
    await sharing.setShared(owner, 'labels', true);
    expect(publicKeys()).toEqual(['app.atomes.label/3l2empty', 'app.atomes.label/3l2secret']);

    await sharing.setPrivate(owner, secret, true);
    expect(publicKeys()).toEqual(['app.atomes.label/3l2empty']);

    library.put(owner, 'app.atomes.label', '3l2secret', label('Secret Santa 2', [secret]));
    await sharing.recordChanged(owner, 'app.atomes.label', '3l2secret');
    expect(publicKeys()).toEqual(['app.atomes.label/3l2empty']);
    expect(JSON.stringify([...pds.get(owner)!.records.values()])).not.toContain('Secret Santa');
  });

  test('a Label on a Series only is Shared; a Label whose Works are all Private stays Private, Series or not', async () => {
    library.put(owner, 'app.atomes.label', '3l2series', { ...label('Shōnen', []), series: ['wd:Q673'] });
    library.put(owner, 'app.atomes.label', '3l2both', { ...label('Pirates', [secret]), series: ['wd:Q673'] });
    await sharing.setPrivate(owner, secret, true);

    await sharing.setShared(owner, 'labels', true);

    expect(publicKeys()).toEqual(['app.atomes.label/3l2series']);
    expect(pds.get(owner)!.records.get('app.atomes.label/3l2series')).toEqual({ ...label('Shōnen', []), series: ['wd:Q673'] });
    expect(JSON.stringify([...pds.get(owner)!.records.values()])).not.toContain('Pirates');
  });
});

describe('a change the PDS did not get', () => {
  test('keeping a Work Private says it is still on the PDS, and the next look at the state removes it', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    pds.get(owner)!.network.online = false;

    expect(await sharing.setPrivate(owner, secret, true)).toMatchObject({ privateWorks: [secret], pending: true });
    expect(publicKeys()).toContain(`app.atomes.readingStatus/${secret}`);

    pds.get(owner)!.network.online = true;
    expect(await sharing.state(owner)).toMatchObject({ pending: false });
    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${onePiece}`]);
  });

  test('the state of a reader with nothing pending calls no PDS write', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    const writes = () => pds.get(owner)!.calls.filter((call) => call.startsWith('POST') || call.endsWith('listRecords')).length;
    const before = writes();

    await sharing.state(owner);

    expect(writes()).toBe(before);
  });
});

test('a record change never rejects, even when the sharing tables fail', async () => {
  const broken = createSharing({ db: openDatabase(':memory:', librarySteps), library, access: { repoOf: () => Promise.resolve(undefined) }, didOf: () => undefined });
  broken.close();

  await expect(broken.recordChanged(owner, 'app.atomes.readingStatus', onePiece)).resolves.toBeUndefined();
});

test('an Account with no DID cannot share, and no PDS is called', async () => {
  fillLibrary(owner);
  dids.delete(owner);
  try {
    await expect(sharing.setShared(owner, 'readingStatuses', true)).rejects.toBeInstanceOf(NeedsConsentError);
    expect(await sharing.state(owner)).toMatchObject({ canShare: false, shared: { readingStatuses: false } });
    expect(pds.get(owner)!.calls).toEqual([]);
  } finally {
    dids.set(owner, 'did:plc:owner');
  }
});

describe('signing in again', () => {
  test('sends what waited for the permission, and calls no PDS when nothing waits', async () => {
    fillLibrary();
    await sharing.setShared(owner, 'readingStatuses', true);
    noConsent.add(owner);
    await sharing.setShared(owner, 'readingStatuses', false);
    expect(publicKeys()).toHaveLength(2);

    noConsent.delete(owner);
    await sharing.signedIn(owner);
    expect(publicKeys()).toEqual([]);

    const calls = pds.get(owner)!.calls.length;
    await sharing.signedIn(owner);
    expect(pds.get(owner)!.calls.length).toBe(calls);
  });
});

describe('while a Public Profile is published', () => {
  test('sharing writes nothing and deletes nothing in the PDS, and catches up when it ends', async () => {
    fillLibrary();
    let publishing = false;
    sharing.close();
    sharing = createSharing({
      db: openDatabase(':memory:', librarySteps),
      library,
      access: { repoOf: (did) => Promise.resolve(publicRepo(pds.get(accountOf(did))!.handler, did)) },
      didOf: (account) => dids.get(account),
      deferTo: () => publishing,
    });
    publishing = true;
    pds.get(owner)!.records.set('app.atomes.readingStatus/published', { $type: 'app.atomes.readingStatus' });

    await sharing.setShared(owner, 'readingStatuses', true);
    await sharing.recordChanged(owner, 'app.atomes.readingStatus', onePiece);

    expect(publicKeys()).toEqual(['app.atomes.readingStatus/published']);

    publishing = false;
    await sharing.sync(owner);

    expect(publicKeys()).toEqual([`app.atomes.readingStatus/${secret}`, `app.atomes.readingStatus/${onePiece}`]);
  });
});
