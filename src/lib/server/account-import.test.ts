// The import of an Atomes export (ATO-185, ADR 0022 "Import"): the real stores
// over a temporary SQLite file, through the request handler.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { allPartsOff } from '../library/visible';
import { importRequest, largestImport, type ImportReport } from './account-import';
import { createAccounts, type AccountId, type Accounts } from './accounts';
import { createHidden, type Hidden } from './hidden';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, type Profiles } from './profile';
import { createCoverPhotos, maxPhotoBytes, maxPhotos, type CoverPhotos } from './cover-photos';

const copy = 'app.atomes.copy';
const label = 'app.atomes.label';
const loan = 'app.atomes.loan';
const status = 'app.atomes.readingStatus';
const isbn = '9782723478991';
const other = '9782723489034';
const early = '2026-01-01T00:00:00.000Z';
const mid = '2026-06-01T00:00:00.000Z';
const late = '2026-12-01T00:00:00.000Z';

let dir: string;
let accounts: Accounts;
let library: LibraryStore;
let profiles: Profiles;
let hidden: Hidden;
let photos: CoverPhotos;
let account: AccountId;
let written: string[];
let imported: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomes-import-'));
  const file = join(dir, 'library.sqlite');
  accounts = createAccounts(openDatabase(file, librarySteps));
  library = createLibraryStore(openDatabase(file, librarySteps));
  const db = openDatabase(file, librarySteps);
  profiles = createProfiles(db);
  hidden = createHidden(db);
  photos = createCoverPhotos(db);
  account = accounts.ofDid('did:plc:reader');
  written = [];
  imported = 0;
});

afterEach(() => {
  library.close();
  accounts.close();
  rmSync(dir, { recursive: true, force: true });
});

const copyValue = (createdAt: string, extra = {}) => ({ $type: copy, isbn, works: ['wd:Q1'], createdAt, ...extra });
const statusValue = (updatedAt: string, state = 'read') => ({ $type: status, work: 'wd:Q1', isbn, status: state, updatedAt });
const labelValue = (name: string, works: string[], createdAt = early) => ({ $type: label, name, works, createdAt });

async function send(file: unknown, size?: number): Promise<{ status: number; body: ImportReport & { error?: string } }> {
  const body = typeof file === 'string' ? file : JSON.stringify(file);
  const headers: Record<string, string> = size === undefined ? {} : { 'content-length': String(size) };
  const response = await importRequest(new Request('https://atomes.test/api/account/import', { method: 'POST', body, headers }), {
    account,
    library,
    profiles,
    hidden,
    photos,
    onWrite: (collection, rkey) => written.push(`${collection}/${rkey}`),
    onImported: () => void (imported += 1),
  });
  return { status: response.status, body: (await response.json()) as ImportReport & { error?: string } };
}

const exportOf = (records: Record<string, { rkey: string; value: unknown }[]>, rest: object = {}) => ({ records, ...rest });

test.each([
  ['an older imported version', early, 'kept', mid],
  ['a newer imported version', late, 'replaced', late],
  ['an equal date', mid, 'kept', mid],
] as const)('the same key: %s', async (_name, importedDate, outcome, remaining) => {
  library.put(account, status, 'wd:Q1', statusValue(mid, 'reading'));

  const { body } = await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: statusValue(importedDate, 'paused') }] }));

  expect(body[outcome]).toBe(1);
  expect((library.get(account, status, 'wd:Q1') as { updatedAt: string }).updatedAt).toBe(remaining);
});

// ATO-200: one Reading Goal per year, keyed by the year; the newer one stays.
test('a Reading Goal of the same year: the newer stays; another year is added', async () => {
  const goal = (books: number, createdAt: string, updatedAt: string, year = 2026) => ({ $type: 'app.atomes.goal', year, books, createdAt, updatedAt });
  library.put(account, 'app.atomes.goal', '2026', goal(24, early, mid));

  const { body } = await send(
    exportOf({ 'app.atomes.goal': [{ rkey: '2026', value: goal(12, early, early) }, { rkey: '2025', value: goal(30, early, late, 2025) }] }),
  );

  expect(body).toMatchObject({ kept: 1, added: 1 });
  expect(library.get(account, 'app.atomes.goal', '2026')).toEqual(goal(24, early, mid));
  expect(library.get(account, 'app.atomes.goal', '2025')).toEqual(goal(30, early, late, 2025));

  await send(exportOf({ 'app.atomes.goal': [{ rkey: '2026', value: goal(40, early, late) }] }));
  expect(library.get(account, 'app.atomes.goal', '2026')).toEqual(goal(40, early, late));
});

// ATO-238: one Private Note per Work, keyed by the Work; the newer one stays, and a note over the limit is skipped.
test('a Private Note of the same Work: the newer stays; one over 10,000 characters is skipped', async () => {
  const kind = 'app.atomes.note';
  const note = (text: string, updatedAt: string, work = 'wd:Q1') => ({ $type: kind, work, isbn: '9782723478991', text, createdAt: early, updatedAt });
  library.put(account, kind, 'wd:Q1', note('Mine', mid));

  const { body } = await send(
    exportOf({ [kind]: [{ rkey: 'wd:Q1', value: note('Older', early) }, { rkey: 'wd:Q2', value: note('x'.repeat(10_001), late, 'wd:Q2') }] }),
  );

  expect(body).toMatchObject({ kept: 1, skipped: 1 });
  expect(library.get(account, kind, 'wd:Q1')).toEqual(note('Mine', mid));
  expect(library.get(account, kind, 'wd:Q2')).toBeUndefined();

  await send(exportOf({ [kind]: [{ rkey: 'wd:Q1', value: note('Newer', late) }] }));
  expect(library.get(account, kind, 'wd:Q1')).toEqual(note('Newer', late));
});

test('a record that is not there is added, and the write goes through onWrite', async () => {
  const { body } = await send(exportOf({ [copy]: [{ rkey: '3abc', value: copyValue(early) }] }));

  expect(body.added).toBe(1);
  expect(library.get(account, copy, '3abc')).toEqual(copyValue(early));
  expect(written).toEqual([`${copy}/3abc`]);
});

test('importing the same file twice changes nothing the second time', async () => {
  library.put(account, copy, '3old', copyValue(early));
  library.put(account, label, 'lab1', labelValue('Sci-fi', ['wd:Q1']));
  const file = exportOf(
    {
      [copy]: [{ rkey: '3jzfcijpj2z2a', value: copyValue(mid) }],
      [label]: [{ rkey: 'lab2', value: labelValue('sci-fi', ['wd:Q2']) }, { rkey: 'lab3', value: labelValue('Manga', ['wd:Q1']) }],
      [status]: [{ rkey: 'wd:Q1', value: statusValue(mid) }],
      [loan]: [{ rkey: '3jzfcijpj2z2c', value: { $type: loan, copy: '3jzfcijpj2z2a', borrower: 'Sam', lentAt: mid, createdAt: mid } }],
    },
    { hidden: { works: ['wd:Q1'], series: [], labels: ['lab2'] }, profile: { name: 'Sam', audience: 'public', parts: { ...allPartsOff, owned: true }, indexing: true } },
  );
  await send(file);
  const after = library.changesSince(account, 0);
  const marks = hidden.marks(account);
  const profile = profiles.settings(account);

  const { body } = await send(file);

  expect(body).toMatchObject({ added: 0, replaced: 0, skipped: 0, duplicates: [], hiddenAdded: 0, madePrivate: false });
  expect(library.changesSince(account, 0)).toEqual(after);
  expect(hidden.marks(account)).toEqual(marks);
  expect(profiles.settings(account)).toEqual(profile);
});

// ATO-235, ADR 0022 amendment: two Reading Statuses of one Work join their reads.
describe('the reads of two Reading Statuses of one Work are joined', () => {
  const d = (date: string) => `${date}T00:00:00.000Z`;
  const reads = () => (library.get(account, status, 'wd:Q1') as { earlierReads?: unknown }).earlierReads;

  test('into an empty Library, every read comes in', async () => {
    const value = { ...statusValue(mid), finishedAt: d('2026-05-01'), earlierReads: [{ finishedAt: d('2024-01-01') }, {}] };

    await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value }] }));

    expect(library.get(account, status, 'wd:Q1')).toEqual(value);
  });

  test('the newer gives the status and the current read; the earlier reads of both and the finished read of the older join', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(late, 'reading'), startedAt: d('2026-11-01'), earlierReads: [{ finishedAt: d('2025-01-01') }] });
    const older = { ...statusValue(mid), startedAt: d('2026-04-01'), finishedAt: d('2026-05-01'), earlierReads: [{ finishedAt: d('2024-01-01') }, { finishedAt: d('2025-01-01') }] };

    const { body } = await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: older }] }));

    expect(body.replaced).toBe(1);
    expect(library.get(account, status, 'wd:Q1')).toMatchObject({ status: 'reading', startedAt: d('2026-11-01'), updatedAt: late });
    expect(reads()).toEqual([{ finishedAt: d('2025-01-01') }, { finishedAt: d('2024-01-01') }, { startedAt: d('2026-04-01'), finishedAt: d('2026-05-01') }]);
  });

  test('a read with the days of the current read that stays counts once', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(late), finishedAt: d('2026-05-01') });

    const { body } = await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(mid, 'paused'), earlierReads: [{ finishedAt: d('2026-05-01') }] } }] }));

    expect(body.kept).toBe(1);
    expect('earlierReads' in (library.get(account, status, 'wd:Q1') as object)).toBe(false);
  });

  test('reads with no day: the larger number of the two records stays, the current read that stays counted once', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(mid), earlierReads: [{}] });

    await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(early, 'reading'), earlierReads: [{}, {}, {}] } }] }));

    // The newer record is read with no day, and one earlier read with no day: two. The older has three.
    expect(reads()).toEqual([{}, {}]);
  });

  test('the same file with earlier reads imported twice changes nothing the second time', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(late, 'reading'), earlierReads: [{ finishedAt: d('2025-01-01') }] });
    const file = exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(mid), finishedAt: d('2026-05-01'), earlierReads: [{}, {}] } }] });
    await send(file);
    const after = library.changesSince(account, 0);

    const { body } = await send(file);

    expect(body).toMatchObject({ added: 0, replaced: 0, kept: 1 });
    expect(library.changesSince(account, 0)).toEqual(after);
  });
});

// ATO-234, ADR 0022 amendment: one rating per Work; the newer record gives it, else the older one keeps it.
describe('the rating of two Reading Statuses of one Work', () => {
  const rating = () => (library.get(account, status, 'wd:Q1') as { rating?: unknown }).rating;

  test('into an empty Library, the rating comes in', async () => {
    const value = { ...statusValue(mid, 'unread'), rating: 9 };

    await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value }] }));

    expect(library.get(account, status, 'wd:Q1')).toEqual(value);
  });

  test('the newer gives the rating', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(early), rating: 4 });

    await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(mid), rating: 8 } }] }));

    expect(rating()).toBe(8);
  });

  test('when only the older has a rating, it stays on the newer, both ways', async () => {
    library.put(account, status, 'wd:Q1', { ...statusValue(late, 'reading') });
    const { body } = await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(mid), rating: 6 } }] }));
    expect(body.replaced).toBe(1);
    expect(library.get(account, status, 'wd:Q1')).toMatchObject({ status: 'reading', updatedAt: late, rating: 6 });

    library.put(account, status, 'wd:Q2', { ...statusValue(early), work: 'wd:Q2', rating: 3 });
    await send(exportOf({ [status]: [{ rkey: 'wd:Q2', value: { ...statusValue(mid, 'reading'), work: 'wd:Q2' } }] }));
    expect(library.get(account, status, 'wd:Q2')).toMatchObject({ status: 'reading', rating: 3 });
  });

  test('with no rating on either, none comes; the same rated file twice changes nothing', async () => {
    library.put(account, status, 'wd:Q1', statusValue(early));
    await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: statusValue(mid) }] }));
    expect('rating' in (library.get(account, status, 'wd:Q1') as object)).toBe(false);

    const file = exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(early), rating: 5 } }] });
    await send(file);
    const after = library.changesSince(account, 0);
    expect((await send(file)).body).toMatchObject({ replaced: 0, kept: 1 });
    expect(library.changesSince(account, 0)).toEqual(after);
  });

  test('a rating that is not a whole number from 1 to 10 skips its record, as any field against the lexicon', async () => {
    const { body } = await send(exportOf({ [status]: [{ rkey: 'wd:Q1', value: { ...statusValue(mid), rating: 11 } }] }));

    expect(body).toMatchObject({ added: 0, skipped: 1 });
  });
});

test('a Copy with the ISBN of an existing Copy under another key is kept and listed as a possible duplicate', async () => {
  library.put(account, copy, '3old', copyValue(early));

  const { body } = await send(exportOf({ [copy]: [{ rkey: '3new', value: copyValue(early) }, { rkey: '3two', value: copyValue(early, { isbn: other }) }] }));

  expect(body.added).toBe(2);
  expect(body.duplicates).toEqual([{ isbn, rkey: '3new', existing: '3old' }]);
  expect(library.get(account, copy, '3new')).toBeDefined();
});

test('Labels with the same name become one Label with the Works and Series of both', async () => {
  library.put(account, label, 'lab1', { ...labelValue('Sci-fi', ['wd:Q1']), series: ['wd:Q10'] });

  const { body } = await send(exportOf({ [label]: [{ rkey: 'lab2', value: { ...labelValue(' sci-fi ', ['wd:Q2', 'wd:Q1']), series: ['wd:Q11'] } }] }));

  expect(body.replaced).toBe(1);
  expect(library.list(account, label)).toHaveLength(1);
  expect(library.get(account, label, 'lab1')).toMatchObject({ name: 'Sci-fi', works: ['wd:Q1', 'wd:Q2'], series: ['wd:Q10', 'wd:Q11'] });
});

test('a Label with the same key follows the date rule, not the name rule', async () => {
  library.put(account, label, 'lab1', labelValue('Old', ['wd:Q1'], early));

  await send(exportOf({ [label]: [{ rkey: 'lab1', value: labelValue('Renamed', ['wd:Q2'], late) }] }));

  expect(library.get(account, label, 'lab1')).toMatchObject({ name: 'Renamed', works: ['wd:Q2'] });
});

test('a Loan comes with its Copy: a Loan of a Copy that is nowhere is skipped', async () => {
  const value = { $type: loan, copy: '3jzfcijpj2z2b', borrower: 'Sam', lentAt: mid, createdAt: mid };

  const { body } = await send(exportOf({ [loan]: [{ rkey: '3jzfcijpj2z2c', value }] }));

  expect(body).toMatchObject({ added: 0, skipped: 1 });
  expect(library.get(account, loan, '3loan')).toBeUndefined();
});

test('a bad record is skipped and listed; the rest is imported', async () => {
  const { status: code, body } = await send(
    exportOf({
      [copy]: [{ rkey: '3bad', value: { $type: copy, isbn: 'nope' } }, { rkey: '3good', value: copyValue(early) }],
      'app.other.thing': [{ rkey: 'x', value: {} }],
    }),
  );

  expect(code).toBe(200);
  expect(body.added).toBe(1);
  expect(body.skipped).toBe(2);
  expect(body.skippedRecords.map(({ collection, rkey }) => `${collection}/${rkey}`)).toEqual([`${copy}/3bad`, 'app.other.thing/x']);
  expect(library.get(account, copy, '3bad')).toBeUndefined();
  expect(library.get(account, copy, '3good')).toBeDefined();
});

test('identifiers stay as they are, atomes: ones too', async () => {
  const value = { $type: copy, isbn, works: ['atomes:5d3f9a'], createdAt: early };

  await send(exportOf({ [copy]: [{ rkey: '3at', value }] }));

  expect(library.get(account, copy, '3at')).toEqual(value);
});

test('the Profile of the Account stays, but Private; Hidden marks are added and never removed', async () => {
  profiles.save(account, { name: 'Mine', audience: 'public', parts: { ...allPartsOff, loans: true }, indexing: true, giftCheck: true });
  hidden.set(account, 'work', 'wd:Q9', true);

  const { body } = await send(
    exportOf({}, { hidden: { works: ['wd:Q1'], series: [], labels: [] }, profile: { name: 'Theirs', audience: 'public', parts: { ...allPartsOff, owned: true }, indexing: false, giftCheck: false } }),
  );

  expect(body).toMatchObject({ profile: 'kept', madePrivate: true, hiddenAdded: 1 });
  expect(profiles.settings(account)).toMatchObject({ name: 'Mine', audience: 'private', parts: { ...allPartsOff, loans: true }, indexing: true, giftCheck: true });
  expect(hidden.marks(account).works.sort()).toEqual(['wd:Q1', 'wd:Q9']);
});

test('an Account with no Profile takes the imported one, Private, with no link from the file', async () => {
  const { body } = await send(exportOf({}, { profile: { name: 'Theirs', audience: 'shared', link: 'stolen', parts: { ...allPartsOff, owned: true }, indexing: true } }));

  expect(body.profile).toBe('added');
  const settings = profiles.settings(account);
  expect(settings).toMatchObject({ name: 'Theirs', audience: 'private', parts: { ...allPartsOff, owned: true }, indexing: true });
  expect(settings.link).not.toBe('stolen');
});

test('an imported giftCheck comes in only as a boolean', async () => {
  const { body } = await send(exportOf({}, { profile: { name: 'Theirs', parts: allPartsOff, indexing: false, giftCheck: 'yes' } }));

  expect(body.profile).toBe('added');
  expect(profiles.settings(account).giftCheck).toBe(false);
});

test('an imported giftCheck of true comes in on a new Profile', async () => {
  await send(exportOf({}, { profile: { name: 'Theirs', parts: allPartsOff, indexing: false, giftCheck: true } }));

  expect(profiles.settings(account).giftCheck).toBe(true);
});

test('a file with a bad Hidden mark or Profile name skips them and imports the rest', async () => {
  const { body } = await send(exportOf({ [copy]: [{ rkey: '3a', value: copyValue(early) }] }, { hidden: { works: ['bad id'], series: [], labels: [] }, profile: { name: 'x'.repeat(41) } }));

  expect(body).toMatchObject({ added: 1, skipped: 2, profile: 'none' });
});

test('a file that is not an export is refused with nothing written', async () => {
  expect((await send('not json')).status).toBe(400);
  expect((await send({ records: 3 })).status).toBe(400);
  expect((await send([])).status).toBe(400);
  expect(library.changesSince(account, 0).records).toEqual([]);
});

test('a file over the size limit is refused', async () => {
  expect((await send(exportOf({}), largestImport + 1)).status).toBe(413);
  expect((await send(' '.repeat(largestImport + 1))).status).toBe(413);
});

test('the room of the Cover Photos is for photos only: more records, or more photos than an Account can have, are refused with nothing written', async () => {
  const filler = 'x'.repeat(10 * 1024 * 1024);
  expect((await send(exportOf({}, { note: filler }))).status).toBe(413);
  const tooMany = Array.from({ length: maxPhotos + 1 }, () => ({ isbn: '9782723478991', type: 'image/jpeg', data: '' }));
  expect((await send(exportOf({ [copy]: [{ rkey: '3a', value: copyValue(early) }] }, { photos: tooMany }))).status).toBe(413);
  expect(library.changesSince(account, 0).records).toEqual([]);
});

test('a streamed file with no length stops being read once it passes the size limit', async () => {
  const chunk = new Uint8Array(64 * 1024).fill(32);
  let read = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      read += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const request = new Request('https://atomes.test/api/account/import', { method: 'POST', body: endless, duplex: 'half' } as RequestInit);

  const response = await importRequest(request, { account, library, profiles, hidden, photos });

  expect(response.status).toBe(413);
  expect(read).toBeLessThan(largestImport + 4 * chunk.byteLength);
});

test('the export of an Account with no Profile brings no Profile and skips nothing', async () => {
  const { body } = await send(exportOf({}, { profile: { name: '', audience: 'private', parts: allPartsOff, indexing: false } }));

  expect(body).toMatchObject({ skipped: 0, profile: 'none' });
  expect(profiles.settings(account).link).toBeNull();
});

test('an existing Label with no works still merges with a Label of the same name', async () => {
  library.put(account, label, 'lab1', { $type: label, name: 'Sci-fi', createdAt: early });

  const { status, body } = await send(exportOf({ [label]: [{ rkey: 'lab2', value: labelValue('sci-fi', ['wd:Q2']) }] }));

  expect(status).toBe(200);
  expect(body.replaced).toBe(1);
  expect(library.get(account, label, 'lab1')).toMatchObject({ works: ['wd:Q2'] });
});

test('a Hidden mark or a Profile made Private tells the caller, so the PDS follows; a plain import does not', async () => {
  await send(exportOf({ [copy]: [{ rkey: '3abc', value: copyValue(early) }] }));
  expect(imported).toBe(0);

  await send(exportOf({}, { hidden: { works: ['wd:Q1'], series: [], labels: [] } }));
  expect(imported).toBe(1);

  profiles.save(account, { ...profiles.settings(account), name: 'Me', audience: 'public' });
  const { body } = await send(exportOf({}));
  expect(body.madePrivate).toBe(true);
  expect(imported).toBe(2);
});

// Cover Photos (ATO-34): base64 JPEG with its ISBN, under the same rules as the upload.
const jpeg = (fill: number, size = 64) => Uint8Array.from({ length: size }, (_, at) => (at < 3 ? [0xff, 0xd8, 0xff][at] : fill));
const photoEntry = (forIsbn: string, bytes: Uint8Array, type = 'image/jpeg') => ({ isbn: forIsbn, type, data: Buffer.from(bytes).toString('base64') });

test('a Cover Photo comes in for an ISBN with a Copy, after the Copies of the file', async () => {
  const { body } = await send(exportOf({ [copy]: [{ rkey: '3abc', value: copyValue(early) }] }, { photos: [photoEntry(isbn, jpeg(1))] }));

  expect(body).toMatchObject({ added: 1, photosAdded: 1, skipped: 0 });
  expect(photos.get(account, isbn)?.bytes).toEqual(jpeg(1));
});

test('an import never replaces a Cover Photo that is already there', async () => {
  library.put(account, copy, '3abc', copyValue(early));
  photos.put(account, isbn, jpeg(1));

  const { body } = await send(exportOf({}, { photos: [photoEntry(isbn, jpeg(2))] }));

  expect(body).toMatchObject({ photosAdded: 0, skipped: 0 });
  expect(photos.get(account, isbn)?.bytes).toEqual(jpeg(1));
});

test('a Cover Photo that the upload would refuse is skipped and listed; the rest is imported', async () => {
  library.put(account, copy, '3abc', copyValue(early));
  library.put(account, copy, '3def', { ...copyValue(early), isbn: other });
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

  const { body } = await send(
    exportOf({}, {
      photos: [
        photoEntry('9791099999993', jpeg(1)),
        photoEntry(isbn, svg),
        photoEntry(isbn, jpeg(1, maxPhotoBytes + 1)),
        { isbn: other, type: 'image/jpeg', data: 42 },
        'not a photo',
        photoEntry(other, jpeg(3)),
      ],
    }),
  );

  expect(body).toMatchObject({ photosAdded: 1, skipped: 5 });
  expect(body.skippedRecords.every((entry) => entry.collection === 'photo')).toBe(true);
  expect(photos.list(account).map((photo) => photo.isbn)).toEqual([other]);
});
