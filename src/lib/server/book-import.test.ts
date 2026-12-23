// The source-neutral import of books from another app (ATO-196, ADR 0022
// "Import from other apps"): the real Library store over a temporary SQLite
// file, a Catalog that knows one Edition, through the request handler.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createAccounts, type AccountId, type Accounts } from './accounts';
import { bookImportRequest, largestBody, type BookImportDeps, type BookImportReport } from './book-import';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const copy = 'app.atomes.copy';
const status = 'app.atomes.readingStatus';
const note = 'app.atomes.note';
const isbn = '9782723478991';
const unknown = '9791099999993';
const work = 'wd:Q1';
const now = new Date('2026-12-22T10:00:00.000Z');
const day = (text: string) => `${text}T00:00:00.000Z`;

let dir: string;
let accounts: Accounts;
let library: LibraryStore;
let account: AccountId;
let keys: number;
let written: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomes-books-'));
  const file = join(dir, 'library.sqlite');
  accounts = createAccounts(openDatabase(file, librarySteps));
  library = createLibraryStore(openDatabase(file, librarySteps));
  account = accounts.ofDid('did:plc:reader');
  keys = 0;
  written = [];
});

afterEach(() => {
  library.close();
  accounts.close();
  rmSync(dir, { recursive: true, force: true });
});

const deps = (): BookImportDeps => ({
  account,
  library,
  workOf: (each) => (each === isbn ? work : undefined),
  newKey: () => `3lcopy${(keys += 1)}`,
  now: () => now,
  onWrite: (collection, rkey) => written.push(`${collection}/${rkey}`),
});

const book = (extra: Record<string, unknown> = {}) => ({ title: 'One Piece 56', authors: ['Eiichiro Oda'], isbn, status: 'read', earlierReads: [], owned: false, ...extra });

async function send(books: unknown): Promise<{ status: number; body: BookImportReport & { error?: string } }> {
  const response = await bookImportRequest(new Request('http://127.0.0.1/api/account/books', { method: 'POST', body: JSON.stringify(books) }), deps());
  return { status: response.status, body: (await response.json()) as BookImportReport & { error?: string } };
}

const statusOf = () => library.get(account, status, work);

describe('book import', () => {
  test('a matched book becomes a Reading Status of its Work, with its days, reads and rating', async () => {
    const { status: code, body } = await send({
      books: [book({ startedAt: day('2026-02-01'), finishedAt: day('2026-02-10'), rating: 7, earlierReads: [{ finishedAt: day('2022-01-02') }] })],
    });
    expect(code).toBe(200);
    expect(body).toEqual({ added: 1, replaced: 0, kept: 0, copies: 0, skipped: 0, notMatched: [], duplicates: [], notes: 0, notesLeftOut: [], notesNotMatched: 0 });
    expect(statusOf()).toEqual({
      $type: status,
      work,
      isbn,
      status: 'read',
      startedAt: day('2026-02-01'),
      finishedAt: day('2026-02-10'),
      earlierReads: [{ finishedAt: day('2022-01-02') }],
      rating: 7,
      updatedAt: now.toISOString(),
    });
    expect(written).toEqual([`${status}/${work}`]);
  });

  test('unread keeps no day, reading keeps no finish day', async () => {
    await send({ books: [book({ status: 'unread', startedAt: day('2026-02-01'), finishedAt: day('2026-02-10') })] });
    expect(statusOf()).toMatchObject({ status: 'unread' });
    expect(statusOf()).not.toHaveProperty('startedAt');
    expect(statusOf()).not.toHaveProperty('finishedAt');
  });

  test('an existing Reading Status keeps its status; the reads join and a missing rating comes in', async () => {
    library.put(account, status, work, { $type: status, work, isbn, status: 'reading', startedAt: day('2026-11-01'), updatedAt: '2026-11-01T00:00:00.000Z' });
    const { body } = await send({ books: [book({ startedAt: day('2026-02-01'), finishedAt: day('2026-02-10'), rating: 8 })] });
    expect(body).toMatchObject({ added: 0, replaced: 1, kept: 0 });
    expect(statusOf()).toEqual({
      $type: status,
      work,
      isbn,
      status: 'reading',
      startedAt: day('2026-11-01'),
      earlierReads: [{ startedAt: day('2026-02-01'), finishedAt: day('2026-02-10') }],
      rating: 8,
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
  });

  test('a second run changes nothing, and two books of the same Work do not fight', async () => {
    const books = { books: [book({ owned: true, finishedAt: day('2026-02-10') }), book({ finishedAt: day('2025-03-01') })] };
    const first = await send(books);
    expect(first.body).toMatchObject({ added: 1, replaced: 1, copies: 1, duplicates: ['One Piece 56'] });
    const after = statusOf();
    written = [];
    const second = await send(books);
    expect(second.body).toMatchObject({ added: 0, replaced: 0, kept: 2, copies: 0 });
    expect(statusOf()).toEqual(after);
    expect(written).toEqual([]);
    expect(library.list(account, copy)).toHaveLength(1);
  });

  test('owned makes a Copy of the Edition with no day; none when a Copy has this ISBN', async () => {
    await send({ books: [book({ owned: true })] });
    expect(library.list(account, copy)).toEqual([{ rkey: '3lcopy1', value: { $type: copy, isbn, works: [work], createdAt: now.toISOString() } }]);
  });

  test('a book with no ISBN, or one the Catalog does not know, is only listed; its review is counted', async () => {
    const { body } = await send({
      books: [book({ isbn: null, title: 'No ISBN', owned: true }), book({ isbn: unknown, title: 'Unknown', review: 'Good so far.' }), { title: '' }, 'junk'],
    });
    expect(body).toEqual({
      added: 0,
      replaced: 0,
      kept: 0,
      copies: 0,
      skipped: 0,
      notMatched: [
        { title: 'No ISBN', isbn: null },
        { title: 'Unknown', isbn: unknown },
      ],
      duplicates: [],
      notes: 0,
      notesLeftOut: [],
      notesNotMatched: 1,
    });
    expect(written).toEqual([]);
  });

  test('a review text becomes the Private Note of its Work, even with no status; never written to the PDS', async () => {
    const { body } = await send({ books: [book({ status: null, review: 'Line one\n<b>two</b>' })] });
    expect(body).toMatchObject({ added: 0, notes: 1, notesLeftOut: [], notesNotMatched: 0 });
    expect(statusOf()).toBeUndefined();
    expect(library.get(account, note, work)).toEqual({ $type: note, work, isbn, text: 'Line one\n<b>two</b>', createdAt: now.toISOString(), updatedAt: now.toISOString() });
  });

  test('a note that has a text never changes; the same text says nothing, another one is listed', async () => {
    const mine = { $type: note, work, isbn, text: 'Mine', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    library.put(account, note, work, mine);
    expect((await send({ books: [book({ review: 'Mine' })] })).body).toMatchObject({ notes: 0, notesLeftOut: [] });
    expect((await send({ books: [book({ review: 'Theirs' })] })).body).toMatchObject({ notes: 0, notesLeftOut: [{ title: 'One Piece 56', reason: 'HasNote' }] });
    expect(library.get(account, note, work)).toEqual(mine);
  });

  test('two books of one Work: the first text fills the note, the second is listed; a second run is quiet', async () => {
    const books = { books: [book({ review: 'First' }), book({ title: 'One Piece 56 (again)', review: 'Second' })] };
    expect((await send(books)).body).toMatchObject({ notes: 1, notesLeftOut: [{ title: 'One Piece 56 (again)', reason: 'HasNote' }] });
    expect(library.get(account, note, work)).toMatchObject({ text: 'First' });
    expect((await send({ books: [book({ review: 'First' })] })).body).toMatchObject({ notes: 0, notesLeftOut: [] });
  });

  test('a text over the limit is listed and never cut, whether the browser sends the mark or the text', async () => {
    const { body } = await send({ books: [book({ reviewTooLong: true }), book({ title: 'Raw', review: 'a'.repeat(10_001) })] });
    expect(body).toMatchObject({ notes: 0, notesLeftOut: [{ title: 'One Piece 56', reason: 'TooLong' }, { title: 'Raw', reason: 'TooLong' }] });
    expect(library.get(account, note, work)).toBeUndefined();
  });

  test('a full BookHive library with its review texts fits in one body', async () => {
    // The BookHive read stops at 40 MB in all (bookhive.ts): the list the browser sends back is smaller.
    expect(largestBody).toBeGreaterThanOrEqual(40 * 1024 * 1024 + 4 * 1024 * 1024);
    const review = 'é'.repeat(5_000);
    const { status: code, body } = await send({ books: Array.from({ length: 1_000 }, () => book({ review })) });
    expect(code).toBe(200);
    expect(body).toMatchObject({ notes: 1 });
    expect(body.notesLeftOut).toHaveLength(0);
  });

  test('a body that is not a list of books, or too many books, is refused', async () => {
    expect((await send({ nope: true })).status).toBe(400);
    expect((await send('x')).status).toBe(400);
    expect((await send({ books: Array.from({ length: 10_001 }, () => ({ title: 'x' })) })).status).toBe(400);
  });
});
