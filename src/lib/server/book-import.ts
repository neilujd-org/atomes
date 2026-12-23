// Import of books from another app into the Library of the Account of the
// browser session (ADR 0022 "Import from other apps", ATO-196). Source-neutral:
// BookHive today (bookhive.ts), Goodreads and others later (ATO-199) send the
// same list of imported books.
//   POST /api/account/books  {books: ImportedBook[]}. Answers BookImportReport;
//                            400 InvalidBooks, 413 TooLarge.
// Each book is checked again (it came back from the browser). A book matches
// by its ISBN to an Edition the Catalog already stored (no source call: the
// browser asked the Catalog for each ISBN first); any other book is only
// listed. An existing Reading Status keeps its status and days: no field of
// BookHive says when a book last changed, so the safe side wins. Only reads
// and a missing rating join (joinReadingStatuses). A review text fills the
// Private Note of its Work only when the Work has none (ATO-238): an import never
// changes a note, nor joins two.
import { importedBookOf, type ImportedBook } from '../library/imported-book';
import { noteCollection } from '../library/note';
import { joinReadingStatuses } from '../library/reads';
import { lexicons } from '../library/records';
import type { AccountId } from './accounts';
import { bodyUpTo } from './account-import';
import type { LibraryStore } from './library-store';

export const mostBooks = 10_000;
// The BookHive read stops at 40 MB of records (bookhive.ts); the list the
// browser sends back holds less than those records, review texts included.
export const largestBody = 48 * 1024 * 1024;
const copyCollection = 'app.atomes.copy';
const readingStatusCollection = 'app.atomes.readingStatus';

export interface BookImportDeps {
  account: AccountId;
  library: Pick<LibraryStore, 'get' | 'list' | 'put'>;
  // The Work of the Edition the Catalog stored for this ISBN, with no source call.
  workOf: (isbn: string) => string | undefined;
  // A record key for a new Copy (a TID).
  newKey: () => string;
  now: () => Date;
  // Called after each record written, as the Library API does (Profile mirror).
  onWrite?: (collection: string, rkey: string) => void;
}

export interface BookImportReport {
  added: number;
  replaced: number;
  kept: number;
  // Copies added.
  copies: number;
  // Reading Statuses that failed their lexicon after the merge (none expected).
  skipped: number;
  // Books with no ISBN or one the Catalog does not know: the reader adds them with Search.
  notMatched: { title: string; isbn: string | null }[];
  // Titles of books whose Work an earlier book of the list already had: possible duplicates.
  duplicates: string[];
  // Review texts that became Private Notes (ATO-238).
  notes: number;
  // Review texts of matched books that did not, and why: titles only, never texts.
  notesLeftOut: { title: string; reason: 'HasNote' | 'TooLong' }[];
  // Review texts of the books in notMatched.
  notesNotMatched: number;
}

type Json = Record<string, unknown>;

// The Reading Status a book gives, or undefined when it says nothing to keep.
function readingStatusOf(book: ImportedBook, work: string, isbn: string, now: Date): Json | undefined {
  const status = book.status ?? (book.rating !== undefined || book.earlierReads.length > 0 ? 'unread' : undefined);
  if (!status) return undefined;
  return {
    $type: readingStatusCollection,
    work,
    isbn,
    status,
    ...(status !== 'unread' && book.startedAt && { startedAt: book.startedAt }),
    ...((status === 'read' || status === 'abandoned') && book.finishedAt && { finishedAt: book.finishedAt }),
    ...(book.earlierReads.length > 0 && { earlierReads: book.earlierReads }),
    ...(book.rating !== undefined && { rating: book.rating }),
    updatedAt: now.toISOString(),
  };
}

const isValid = (collection: string, value: object) => {
  try {
    lexicons.assertValidRecord(collection, value);
    return true;
  } catch {
    return false;
  }
};

export function importBooks(list: unknown[], { account, library, workOf, newKey, now, onWrite }: BookImportDeps): BookImportReport {
  const report: BookImportReport = { added: 0, replaced: 0, kept: 0, copies: 0, skipped: 0, notMatched: [], duplicates: [], notes: 0, notesLeftOut: [], notesNotMatched: 0 };
  const write = (collection: string, rkey: string, value: object) => {
    library.put(account, collection, rkey, value);
    onWrite?.(collection, rkey);
  };
  const owned = new Set<string>();
  for (const { value } of library.list(account, copyCollection)) {
    const isbn = (value as Json | null)?.isbn;
    if (typeof isbn === 'string') owned.add(isbn);
  }
  const at = now();
  const seen = new Set<string>();
  for (const raw of list) {
    const book = importedBookOf(raw);
    if (!book) continue;
    const work = book.isbn ? workOf(book.isbn) : undefined;
    if (!book.isbn || !work) {
      report.notMatched.push({ title: book.title, isbn: book.isbn });
      if (book.review !== undefined || book.reviewTooLong) report.notesNotMatched += 1;
      continue;
    }
    if (seen.has(work)) report.duplicates.push(book.title);
    seen.add(work);
    const built = readingStatusOf(book, work, book.isbn, at);
    if (built) {
      const existing = library.get(account, readingStatusCollection, work) as Json | undefined;
      const next = existing ? joinReadingStatuses(existing, built) : built;
      if (next === existing) report.kept += 1;
      else if (!isValid(readingStatusCollection, next)) report.skipped += 1;
      else {
        write(readingStatusCollection, work, next);
        if (existing) report.replaced += 1;
        else report.added += 1;
      }
    }
    if (book.owned && !owned.has(book.isbn)) {
      write(copyCollection, newKey(), { $type: copyCollection, isbn: book.isbn, works: [work], createdAt: at.toISOString() });
      owned.add(book.isbn);
      report.copies += 1;
    }
    const reason = book.review === undefined ? (book.reviewTooLong ? 'TooLong' : undefined) : addNote(work, book.isbn, book.review);
    if (reason) report.notesLeftOut.push({ title: book.title, reason });
  }
  return report;

  // Undefined when the note holds the text now, or held it already.
  function addNote(work: string, isbn: string, text: string): 'HasNote' | 'TooLong' | undefined {
    const existing = library.get(account, noteCollection, work) as Json | undefined;
    if (existing) return existing.text === text ? undefined : 'HasNote';
    const note = { $type: noteCollection, work, isbn, text, createdAt: at.toISOString(), updatedAt: at.toISOString() };
    if (!isValid(noteCollection, note)) return 'TooLong';
    write(noteCollection, work, note);
    report.notes += 1;
    return undefined;
  }
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function bookImportRequest(request: Request, deps: BookImportDeps): Promise<Response> {
  const tooLarge = () => reply(413, { error: 'TooLarge' });
  const invalid = () => reply(400, { error: 'InvalidBooks' });
  if (Number(request.headers.get('content-length') ?? 0) > largestBody) return tooLarge();
  const bytes = await bodyUpTo(request, largestBody);
  if (!bytes) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return invalid();
  }
  const books = typeof body === 'object' && body !== null ? (body as Json).books : undefined;
  if (!Array.isArray(books) || books.length > mostBooks) return invalid();
  return reply(200, importBooks(books, deps));
}
