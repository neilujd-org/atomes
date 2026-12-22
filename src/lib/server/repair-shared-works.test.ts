import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createCatalog } from '../catalog/catalog';
import { recordedFetch } from '../catalog/recorded.fake';
import { copyCollection } from '../library/copy';
import { labelCollection } from '../library/label';
import { noteCollection } from '../library/note';
import { readingStatusCollection } from '../library/reading-status';
import type { AccountId } from './accounts';
import { createLibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { collections, planRepair, repairSharedWorks, type ReaderRecords } from './repair-shared-works';

const owner = 'account-owner' as AccountId;
const dropped = 'inv:91e782c2fc0f67739836a22c452f3623';
const volume2 = '9782876952065';
const volume3 = '9782876952072';
const kept = 'inv:31cee958a93ba50697a3fec2a32fc0c0'; // Volume 1's own Work
const volume1 = '9782876952058';

const status = (work: string, isbn: string, updatedAt = '2026-11-10T10:00:00.000Z') => ({
  $type: readingStatusCollection,
  work,
  isbn,
  status: 'read',
  updatedAt,
});
const copy = (isbn: string, works: string[]) => ({ $type: copyCollection, isbn, works, createdAt: '2026-11-10T10:00:00.000Z' });
const note = (work: string, isbn: string, text: string, updatedAt = '2026-11-10T10:00:00.000Z') => ({
  $type: noteCollection,
  work,
  isbn,
  text,
  createdAt: '2026-11-10T10:00:00.000Z',
  updatedAt,
});
const label = (name: string, works: string[]) => ({ $type: labelCollection, name, works, createdAt: '2026-11-10T10:00:00.000Z' });

const reader = (change: Partial<ReaderRecords> = {}): ReaderRecords => ({
  account: owner,
  readingStatuses: [],
  copies: [],
  labels: [],
  notes: [],
  ...change,
});
// The Catalog after the drop: Volumes 2 and 3 have their own Work, Volume 1 keeps its own.
const workOf = (isbn: string) => (isbn === volume1 ? kept : isbn === volume2 || isbn === volume3 ? `isbn:${isbn}` : undefined);
const droppedWorks = new Set([dropped]);

test('names the collections of the Library', () => {
  expect(collections).toEqual({ readingStatus: readingStatusCollection, copy: copyCollection, label: labelCollection, note: noteCollection });
});

describe('the repair of one reader', () => {
  test('moves a Reading Status on a dropped Work to the Work of the Edition read', () => {
    const repair = planRepair(reader({ readingStatuses: [{ rkey: dropped, value: status(dropped, volume2) }] }), droppedWorks, workOf);

    expect(repair.puts).toEqual([{ collection: readingStatusCollection, rkey: `isbn:${volume2}`, value: status(`isbn:${volume2}`, volume2) }]);
    expect(repair.deletes).toEqual([{ collection: readingStatusCollection, rkey: dropped }]);
    expect(repair.counts.readingStatuses).toBe(1);
  });

  test('a newer Reading Status already on the Work of the Edition stays; the old one goes', () => {
    const newer = status(`isbn:${volume2}`, volume2, '2026-11-14T10:00:00.000Z');
    const repair = planRepair(
      reader({ readingStatuses: [{ rkey: `isbn:${volume2}`, value: newer }, { rkey: dropped, value: status(dropped, volume2) }] }),
      droppedWorks,
      workOf,
    );

    expect(repair.puts).toEqual([]);
    expect(repair.deletes).toEqual([{ collection: readingStatusCollection, rkey: dropped }]);
  });

  // ATO-235, ADR 0022 amendment 2026-12-22: the older record's reads are not lost.
  test('when two Reading Statuses meet, the newer stays and the reads of the older join it', () => {
    const there = `isbn:${volume2}`;
    const older = { ...status(dropped, volume2), finishedAt: '2026-05-01T00:00:00.000Z', earlierReads: [{ finishedAt: '2024-01-01T00:00:00.000Z' }] };
    const newer = { ...status(there, volume2, '2026-11-14T10:00:00.000Z'), status: 'reading' };

    const kept = planRepair(reader({ readingStatuses: [{ rkey: there, value: newer }, { rkey: dropped, value: older }] }), droppedWorks, workOf);
    const moved = planRepair(reader({ readingStatuses: [{ rkey: dropped, value: { ...newer, work: dropped } }, { rkey: there, value: { ...older, work: there, updatedAt: '2026-11-01T10:00:00.000Z' } }] }), droppedWorks, workOf);

    const joined = [{ finishedAt: '2024-01-01T00:00:00.000Z' }, { finishedAt: '2026-05-01T00:00:00.000Z' }];
    expect(kept.puts).toEqual([{ collection: readingStatusCollection, rkey: there, value: { ...newer, earlierReads: joined } }]);
    expect(moved.puts).toEqual([{ collection: readingStatusCollection, rkey: there, value: { ...newer, work: there, earlierReads: joined } }]);
    expect(kept.deletes).toEqual([{ collection: readingStatusCollection, rkey: dropped }]);
  });

  // ATO-234: the rating of the older record stays when the newer has none.
  test('when two Reading Statuses meet, the rating of the newer wins, else the older one stays', () => {
    const there = `isbn:${volume2}`;
    const older = { ...status(dropped, volume2), status: 'unread', rating: 6 };
    const newer = { ...status(there, volume2, '2026-11-14T10:00:00.000Z'), status: 'reading' };
    const plan = (value: object) => planRepair(reader({ readingStatuses: [{ rkey: there, value }, { rkey: dropped, value: older }] }), droppedWorks, workOf).puts;

    expect(plan(newer)).toEqual([{ collection: readingStatusCollection, rkey: there, value: { ...newer, rating: 6 } }]);
    expect(plan({ ...newer, rating: 2 })).toEqual([]);
  });

  test("a Copy's dropped Work becomes the Work of the Copy's Edition; its other Works stay", () => {
    const repair = planRepair(
      reader({ copies: [{ rkey: '3l2copy', value: copy(volume3, [dropped]) }, { rkey: '3l2other', value: copy(volume1, [kept]) }] }),
      droppedWorks,
      workOf,
    );

    expect(repair.puts).toEqual([{ collection: copyCollection, rkey: '3l2copy', value: copy(volume3, [`isbn:${volume3}`]) }]);
    expect(repair.deletes).toEqual([]);
    expect(repair.counts.copies).toBe(1);
  });

  test('a Label naming a dropped Work is listed, not changed', () => {
    const repair = planRepair(reader({ labels: [{ rkey: '3l2label', value: label('Manga', [kept, dropped]) }] }), droppedWorks, workOf);

    expect(repair.labels).toEqual([{ rkey: '3l2label', name: 'Manga', works: [dropped] }]);
    expect(repair.puts).toEqual([]);
    expect(repair.counts.labels).toBe(1);
  });

  test('a record whose Edition the Catalog now gives another real Work moves to that Work', () => {
    // The record says Volume 1 under the dropped Work; the Catalog gives Volume 1 its own Work.
    const repair = planRepair(
      reader({ readingStatuses: [{ rkey: dropped, value: status(dropped, volume1) }], copies: [{ rkey: '3l2copy', value: copy(volume1, [dropped]) }] }),
      droppedWorks,
      workOf,
    );

    expect(repair.puts).toEqual([
      { collection: readingStatusCollection, rkey: kept, value: status(kept, volume1) },
      { collection: copyCollection, rkey: '3l2copy', value: copy(volume1, [kept]) },
    ]);
    expect(repair.deletes).toEqual([{ collection: readingStatusCollection, rkey: dropped }]);
  });

  // ATO-238: a Private Note follows its Work, and no text is lost.
  test('moves a Private Note on a dropped Work to the Work of its Edition', () => {
    const repair = planRepair(reader({ notes: [{ rkey: dropped, value: note(dropped, volume2, 'Mine') }] }), droppedWorks, workOf);

    expect(repair.puts).toEqual([{ collection: noteCollection, rkey: `isbn:${volume2}`, value: note(`isbn:${volume2}`, volume2, 'Mine') }]);
    expect(repair.deletes).toEqual([{ collection: noteCollection, rkey: dropped }]);
    expect(repair.counts.notes).toBe(1);
  });

  test('when two Private Notes meet, both texts stay, and the newer date', () => {
    const there = note(`isbn:${volume2}`, volume2, 'There', '2026-11-12T10:00:00.000Z');
    const repair = planRepair(
      reader({ notes: [{ rkey: `isbn:${volume2}`, value: there }, { rkey: dropped, value: note(dropped, volume2, 'Moved', '2026-11-14T10:00:00.000Z') }] }),
      droppedWorks,
      workOf,
    );

    expect(repair.puts).toEqual([{ collection: noteCollection, rkey: `isbn:${volume2}`, value: { ...there, text: 'There\n\nMoved', updatedAt: '2026-11-14T10:00:00.000Z' } }]);
    expect(repair.deletes).toEqual([{ collection: noteCollection, rkey: dropped }]);
  });

  test('two Private Notes over 10,000 characters together are not joined: the moving one stays, listed', () => {
    const there = note(`isbn:${volume2}`, volume2, 'x'.repeat(9000));
    const repair = planRepair(
      reader({ notes: [{ rkey: `isbn:${volume2}`, value: there }, { rkey: dropped, value: note(dropped, volume2, 'y'.repeat(2000)) }] }),
      droppedWorks,
      workOf,
    );

    expect(repair.puts).toEqual([]);
    expect(repair.deletes).toEqual([]);
    expect(repair.notesLeft).toEqual([dropped]);
    expect(repair.counts.notes).toBe(1);
  });

  test('records on a Work the Catalog still gives their Edition are left alone', () => {
    const repair = planRepair(
      reader({ readingStatuses: [{ rkey: kept, value: status(kept, volume1) }], copies: [{ rkey: '3l2copy', value: copy(volume1, [kept]) }] }),
      droppedWorks,
      workOf,
    );

    expect([repair.puts, repair.deletes]).toEqual([[], []]);
  });
});

describe('the repair script on an instance', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  async function instance() {
    const dir = mkdtempSync(join(tmpdir(), 'atomes-repair-'));
    dirs.push(dir);
    const catalog = createCatalog({ file: join(dir, 'catalog.sqlite'), fetch: recordedFetch().fetch, host: 'catalog.test', accounts: { findDid: () => undefined } });
    await catalog.lookup(volume2);
    await catalog.lookup(volume3);
    catalog.close();
    const library = createLibraryStore(openDatabase(join(dir, 'library.sqlite'), librarySteps));
    return { dir, library };
  }

  test('a dry run writes nothing', async () => {
    const { dir, library } = await instance();
    library.put(owner, readingStatusCollection, dropped, status(dropped, volume2));
    const rev = library.changesSince(owner, 0).rev;

    const report = repairSharedWorks(dir, { dryRun: true });

    expect(report.map(({ account, counts }) => [account, counts.readingStatuses])).toEqual([[owner, 1]]);
    expect(library.changesSince(owner, 0).rev).toBe(rev);
    library.close();
  });

  test('moves the Reading Status and the Copy, and devices learn it', async () => {
    const { dir, library } = await instance();
    library.put(owner, readingStatusCollection, dropped, status(dropped, volume2));
    library.put(owner, copyCollection, '3l2copy', copy(volume2, [dropped]));
    const rev = library.changesSince(owner, 0).rev;

    repairSharedWorks(dir, { dryRun: false });

    expect(library.list(owner, readingStatusCollection)).toEqual([{ rkey: `isbn:${volume2}`, value: status(`isbn:${volume2}`, volume2) }]);
    expect(library.get(owner, copyCollection, '3l2copy')).toEqual(copy(volume2, [`isbn:${volume2}`]));
    expect(library.changesSince(owner, rev).deleted).toEqual([{ collection: readingStatusCollection, rkey: dropped }]);
    library.close();
  });

  test('a Catalog that has not run the rule yet stops the repair', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atomes-repair-'));
    dirs.push(dir);

    expect(() => repairSharedWorks(dir, { dryRun: true })).toThrow(/catalog\.sqlite/);
  });
});
