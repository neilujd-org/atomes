import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Edition } from '../catalog/catalog';
import { profileCollection, profileLexicons } from '../library/profile-record';
import type { AccountId, Did } from './accounts';
import { createHidden, type Hidden } from './hidden';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, type Profiles } from './profile';
import { publicRepo } from './public-repo';
import { fakePublicRepo, type FakePublicRepo } from './public-repo.fake';
import { createPublishing, NoAtprotoAccountError, NotPublicError, type Publishing } from './publishing';
import { NeedsConsentError } from './sharing';
import type { DatabaseSync } from 'node:sqlite';
import { allPartsOff, type Parts } from '../library/visible';

const owner = 'account-owner' as AccountId;
const did = 'did:plc:owner' as Did;
const at = '2026-11-13T10:00:00.000Z';
const isbn1 = '9782723478991';
const isbn2 = '9782723479004';
const edition = (isbn: string, work: string): Edition =>
  ({ isbn, title: work, work: { id: work, title: work }, series: { id: 'wd:S1', title: 'S1', sameAs: [] } }) as unknown as Edition;
const editions = new Map([
  [isbn1, edition(isbn1, 'wd:Q1')],
  [isbn2, edition(isbn2, 'wd:Q2')],
]);
const allParts: Parts = { owned: true, statuses: true, toBuy: true, loans: true, follows: true, statistics: true };

// The PDS pauses (public-repo.ts) do not wait in tests.
const noWait = { wait: () => Promise.resolve(), now: () => Date.now() };

let db: DatabaseSync;
let library: LibraryStore;
let profiles: Profiles;
let hidden: Hidden;
let pds: FakePublicRepo;
let noConsent: boolean;
let linked: boolean;
let publishing: Publishing;
let unpublished: AccountId[];
// How many times the wanted records were rebuilt (it reads the editions each time).
let rebuilt: number;

beforeEach(() => {
  db = openDatabase(':memory:', librarySteps);
  library = createLibraryStore(openDatabase(':memory:', librarySteps));
  profiles = createProfiles(db);
  hidden = createHidden(db);
  pds = fakePublicRepo(did);
  noConsent = false;
  linked = true;
  unpublished = [];
  rebuilt = 0;
  publishing = createPublishing({
    db,
    library,
    profiles,
    hidden,
    editions: (isbns) => (rebuilt += 1, new Map(isbns.flatMap((isbn) => (editions.has(isbn) ? [[isbn, editions.get(isbn)!] as const] : [])))),
    access: { repoOf: () => Promise.resolve(noConsent ? undefined : publicRepo(pds.handler, did, ['app.atomes.copy', 'app.atomes.readingStatus', 'app.atomes.follow', 'app.atomes.toBuy', profileCollection], noWait)) },
    didOf: () => (linked ? did : undefined),
    now: () => new Date(at),
    afterUnpublish: (account) => {
      unpublished.push(account);
      return Promise.resolve();
    },
  });
});

afterEach(() => {
  publishing.close();
  library.close();
});

function fillLibrary() {
  library.put(owner, 'app.atomes.copy', 'c1', { $type: 'app.atomes.copy', isbn: isbn1, works: ['wd:Q1'], createdAt: at });
  library.put(owner, 'app.atomes.copy', 'c2', { $type: 'app.atomes.copy', isbn: isbn2, works: ['wd:Q2'], createdAt: at });
  library.put(owner, 'app.atomes.readingStatus', 'wd:Q1', { $type: 'app.atomes.readingStatus', work: 'wd:Q1', isbn: isbn1, status: 'read', updatedAt: at });
  library.put(owner, 'app.atomes.follow', 'wd:S1', { $type: 'app.atomes.follow', series: 'wd:S1', anchorIsbn: isbn1, status: 'following', dismissed: [isbn2], otherEditions: [isbn2], updatedAt: at });
  library.put(owner, 'app.atomes.loan', 'l1', { $type: 'app.atomes.loan', copy: 'c1', borrower: 'Alice', lentAt: at, createdAt: at });
  library.put(owner, 'app.atomes.label', 'lab1', { $type: 'app.atomes.label', name: 'Secret label', works: ['wd:Q1'], createdAt: at });
  library.put(owner, 'app.atomes.toBuy', isbn2, { $type: 'app.atomes.toBuy', isbn: isbn2, createdAt: at });
}

function publicProfile(parts: Parts = allParts, audience: 'public' | 'shared' = 'public') {
  profiles.save(owner, { name: 'Julien', audience, parts, indexing: false, giftCheck: false });
}

const keys = () => [...pds.records.keys()].sort();

describe('publishing', () => {
  test('writes the records the Profile shows and app.atomes.profile, and no Loan, no Label', async () => {
    fillLibrary();
    publicProfile();

    const state = await publishing.setPublished(owner, true);

    expect(keys()).toEqual([
      'app.atomes.copy/c1',
      'app.atomes.copy/c2',
      'app.atomes.follow/wd:S1',
      'app.atomes.profile/self',
      'app.atomes.readingStatus/wd:Q1',
      `app.atomes.toBuy/${isbn2}`,
    ]);
    expect(state).toMatchObject({ published: true, pending: false });
    expect(() => profileLexicons.assertValidRecord(profileCollection, pds.records.get('app.atomes.profile/self'))).not.toThrow();
    expect(JSON.stringify([...pds.records.values()])).not.toMatch(/Alice|Secret label|dismissed|otherEditions/);
  });

  test('publishes only the parts that show, and the records each part holds', async () => {
    fillLibrary();
    publicProfile({ ...allPartsOff, statuses: true });

    await publishing.setPublished(owner, true);

    expect(keys()).toEqual(['app.atomes.profile/self', 'app.atomes.readingStatus/wd:Q1']);
  });

  test('a Hidden Work never reaches the PDS, and hiding one deletes its records there', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);

    hidden.set(owner, 'work', 'wd:Q1', true);
    await publishing.changed(owner);

    // The Follow is anchored on a Volume of the Hidden Work: it goes too (withoutHidden).
    expect(keys()).toEqual(['app.atomes.copy/c2', 'app.atomes.profile/self', `app.atomes.toBuy/${isbn2}`]);
  });

  test('a part turned off deletes its records', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);

    publicProfile({ ...allParts, owned: false, toBuy: false });
    await publishing.changed(owner);

    expect(keys()).toEqual(['app.atomes.follow/wd:S1', 'app.atomes.profile/self', 'app.atomes.readingStatus/wd:Q1']);
    expect(pds.records.get('app.atomes.profile/self')).toMatchObject({ parts: { owned: false, toBuy: false } });
  });

  test('a record change follows, one record at a time', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);
    pds.calls.length = 0;

    library.put(owner, 'app.atomes.copy', 'c3', { $type: 'app.atomes.copy', isbn: isbn1, works: ['wd:Q1'], createdAt: at });
    await publishing.recordChanged(owner, 'app.atomes.copy', 'c3');
    library.delete(owner, 'app.atomes.copy', 'c1');
    await publishing.recordChanged(owner, 'app.atomes.copy', 'c1');
    library.put(owner, 'app.atomes.loan', 'l2', { $type: 'app.atomes.loan', copy: 'c3', borrower: 'Bob', lentAt: at, createdAt: at });
    await publishing.recordChanged(owner, 'app.atomes.loan', 'l2');

    expect(keys()).toContain('app.atomes.copy/c3');
    expect(keys()).not.toContain('app.atomes.copy/c1');
    expect(keys().some((key) => key.includes('loan'))).toBe(false);
    expect(pds.calls.filter((call) => call.includes('listRecords'))).toEqual([]);
  });

  test('a Hidden Label hides its Works, and adding a Work to it follows', async () => {
    fillLibrary();
    publicProfile();
    hidden.set(owner, 'label', 'lab1', true);
    await publishing.setPublished(owner, true);
    expect(keys()).toEqual(['app.atomes.copy/c2', 'app.atomes.profile/self', `app.atomes.toBuy/${isbn2}`]);

    library.put(owner, 'app.atomes.label', 'lab1', { $type: 'app.atomes.label', name: 'Secret label', works: ['wd:Q1', 'wd:Q2'], createdAt: at });
    await publishing.recordChanged(owner, 'app.atomes.label', 'lab1');

    expect(keys()).toEqual(['app.atomes.profile/self']);
  });

  test('leaving Public deletes everything and turns the switch off', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);

    publicProfile(allParts, 'shared');
    const state = await publishing.changed(owner);

    expect(keys()).toEqual([]);
    expect(state).toMatchObject({ published: false, pending: false });
    expect(unpublished).toEqual([owner]);
  });

  test('switching off deletes everything, whoever wrote it in the published collections', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);
    pds.records.set('app.atomes.copy/stray', { $type: 'app.atomes.copy' });

    await publishing.setPublished(owner, false);

    expect(keys()).toEqual([]);
  });

  test('a failure leaves the reader pending, and the next change tries again', async () => {
    fillLibrary();
    publicProfile();
    pds.network.failAfter = 2;

    const failed = await publishing.setPublished(owner, true);

    expect(failed).toMatchObject({ published: true, pending: true });
    expect(keys().length).toBeLessThan(6);

    pds.network.failAfter = undefined;
    const retried = await publishing.state(owner);

    expect(retried.pending).toBe(false);
    expect(keys()).toHaveLength(6);
  });

  test('a PDS that answers 429 twice, then 200, gets the record written, with no pending state', async () => {
    fillLibrary();
    publicProfile();
    pds.network.refuse = 2;

    const state = await publishing.setPublished(owner, true);

    expect(state).toMatchObject({ published: true, pending: false });
    expect(keys()).toHaveLength(6);
    expect(pds.calls.filter((call) => call.startsWith('refused'))).toHaveLength(2);
  });

  test('a PDS that keeps answering 429 leaves the reader pending with no error log, and the later run finishes without a sign-in', async () => {
    fillLibrary();
    publicProfile();
    pds.network.refuse = Infinity;
    pds.network.resetIn = 3600;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await publishing.setPublished(owner, true)).toMatchObject({ published: true, pending: true });
    expect(keys()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();

    pds.network.refuse = 0;
    await publishing.syncPending();

    expect(keys()).toHaveLength(6);
    expect(await publishing.state(owner)).toMatchObject({ published: true, pending: false });
  });

  test('a sync again writes nothing when the PDS already holds every record', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);
    const before = pds.calls.length;

    await publishing.sync(owner);

    expect(pds.calls.slice(before).filter((call) => call.startsWith('POST'))).toEqual([]);
  });

  test('a sync that reaches half of the PDS limit stops, and the later runs write the rest', async () => {
    fillLibrary();
    publicProfile();
    pds.network.limit = { points: 6, used: 0 };

    expect(await publishing.setPublished(owner, true)).toMatchObject({ pending: true });
    expect(keys()).toHaveLength(4);

    pds.network.limit = { points: 6, used: 0 };
    await publishing.syncPending();

    expect(keys()).toHaveLength(6);
    expect(await publishing.state(owner)).toMatchObject({ pending: false });
  });

  test('an unpublish that fails stays pending, and deletes later', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);

    pds.network.online = false;
    const state = await publishing.setPublished(owner, false);
    expect(state).toMatchObject({ published: false, pending: true });
    expect(keys()).toHaveLength(6);

    pds.network.online = true;
    await publishing.signedIn(owner);

    expect(keys()).toEqual([]);
    expect(await publishing.state(owner)).toMatchObject({ published: false, pending: false });
  });

  test('the switch is refused when the Audience is not Public', async () => {
    fillLibrary();
    publicProfile(allParts, 'shared');

    await expect(publishing.setPublished(owner, true)).rejects.toBeInstanceOf(NotPublicError);
    expect(keys()).toEqual([]);
    expect(publishing.active(owner)).toBe(false);
  });

  test('the switch is refused when no AT Protocol Account is linked', async () => {
    publicProfile();
    linked = false;

    await expect(publishing.setPublished(owner, true)).rejects.toBeInstanceOf(NoAtprotoAccountError);
    expect(publishing.active(owner)).toBe(false);
  });

  test('the switch needs a session that may write: nothing is saved without it', async () => {
    publicProfile();
    noConsent = true;

    await expect(publishing.setPublished(owner, true)).rejects.toBeInstanceOf(NeedsConsentError);
    expect(publishing.active(owner)).toBe(false);
  });

  test('a change does nothing while the reader publishes nothing', async () => {
    fillLibrary();
    publicProfile();

    await publishing.recordChanged(owner, 'app.atomes.copy', 'c1');
    await publishing.changed(owner);

    expect(pds.calls).toEqual([]);
  });

  test('an Account delete deletes the published records and forgets the rows', async () => {
    fillLibrary();
    publicProfile();
    await publishing.setPublished(owner, true);

    const { publishedLeft } = await publishing.forget(owner);

    expect(publishedLeft).toBe(false);
    expect(keys()).toEqual([]);
    expect(db.prepare('select count(*) as n from pds_publish').get()).toEqual({ n: 0 });
  });
});

test('a burst of record changes rebuilds what the PDS must hold once, not once for each record', async () => {
  fillLibrary();
  publicProfile();
  await publishing.setPublished(owner, true);
  rebuilt = 0;

  await Promise.all(['c1', 'c2'].map((rkey) => publishing.recordChanged(owner, 'app.atomes.copy', rkey)));

  expect(rebuilt).toBe(1);
  expect(keys()).toContain('app.atomes.copy/c2');
});
