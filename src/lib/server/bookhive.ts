// Reads the BookHive library of an AT Protocol Account (ATO-196, ADR 0022
// "Import from other apps"): the public `buzz.bookhive.book` records of its
// repo, with com.atproto.repo.listRecords, which needs no sign-in. GET calls
// only: the import never writes to the PDS. Every record is untrusted: each
// field is checked and rebuilt (imported-book.ts). The fetch the server passes
// refuses private addresses, http and big answers (instance.ts).
import { isValidDid, isValidHandle } from '@atproto/syntax';
import { dayOfDateTime, importedBookOf, isbnOf, type ImportedBook, type ImportedStatus } from '../library/imported-book';

export interface BookhiveDeps {
  // The DID and PDS of a handle or DID; undefined when none answers.
  resolve: (identifier: string) => Promise<{ did: string; pds: string } | undefined>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
}

export type BookhiveResult = { books: ImportedBook[] } | { error: 'NoAccount' | 'Unreachable' | 'TooLarge' };

const collection = 'buzz.bookhive.book';
const pageSize = 100;
// 100 pages of 100: a library of at most 10 000 books.
const mostPages = 100;
const longestPage = 4 * 1024 * 1024;
// Over all the pages: a PDS that sends big pages, or slow ones, stops early.
const mostBytes = 40 * 1024 * 1024;
const longestRead = 60_000;

const statusOf: Record<string, ImportedStatus> = {
  'buzz.bookhive.defs#finished': 'read',
  'buzz.bookhive.defs#reading': 'reading',
  'buzz.bookhive.defs#abandoned': 'abandoned',
  'buzz.bookhive.defs#wantToRead': 'unread',
};

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

// A `buzz.bookhive.book` record as an imported book; undefined with no title.
export function bookOfRecord(value: unknown): ImportedBook | undefined {
  const record = fieldsOf(value);
  const identifiers = fieldsOf(record.identifiers);
  const previous = Array.isArray(record.previousReads) ? record.previousReads.slice(0, 200) : [];
  return importedBookOf({
    title: record.title,
    authors: typeof record.authors === 'string' ? record.authors.slice(0, 4096).split('\t') : [],
    isbn: isbnOf(identifiers.isbn13) ?? isbnOf(identifiers.isbn10),
    status: typeof record.status === 'string' ? statusOf[record.status] : undefined,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    // BookHive lists the latest read first.
    earlierReads: previous.reverse().map((read) => {
      const each = fieldsOf(read);
      return { startedAt: dayOfDateTime(each.startedAt), finishedAt: dayOfDateTime(each.finishedAt) };
    }),
    rating: record.stars,
    owned: record.owned,
    review: typeof record.review === 'string' && record.review.trim() !== '',
  });
}

const isHttps = (url: string) => {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};

export async function readBookhive(identifier: string, deps: BookhiveDeps): Promise<BookhiveResult> {
  if (!isValidHandle(identifier) && !isValidDid(identifier)) return { error: 'NoAccount' };
  let account: { did: string; pds: string } | undefined;
  try {
    account = await deps.resolve(identifier);
  } catch {
    account = undefined;
  }
  if (!account || !isHttps(account.pds)) return { error: 'NoAccount' };
  const books: ImportedBook[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let bytes = 0;
  const deadline = Date.now() + longestRead;
  for (let page = 0; page < mostPages; page += 1) {
    if (Date.now() > deadline) return { error: 'Unreachable' };
    const url = new URL('/xrpc/com.atproto.repo.listRecords', account.pds);
    url.search = new URLSearchParams({ repo: account.did, collection, limit: String(pageSize), ...(cursor && { cursor }) }).toString();
    let answer: { records?: unknown; cursor?: unknown };
    try {
      const response = await deps.fetch(url.toString(), { method: 'GET', redirect: 'error', headers: { accept: 'application/json' } });
      if (!response.ok) return { error: 'Unreachable' };
      const body = await response.text();
      if (body.length > longestPage) return { error: 'Unreachable' };
      bytes += body.length;
      if (bytes > mostBytes) return { error: 'TooLarge' };
      answer = fieldsOf(JSON.parse(body));
    } catch {
      return { error: 'Unreachable' };
    }
    const records = Array.isArray(answer.records) ? answer.records : [];
    // More than asked: the 10 000-book limit would not hold.
    if (records.length > pageSize) return { error: 'TooLarge' };
    for (const record of records) {
      const book = bookOfRecord(fieldsOf(record).value);
      if (book) books.push(book);
    }
    const next = typeof answer.cursor === 'string' && answer.cursor.length <= 512 ? answer.cursor : undefined;
    // No cursor, or one already asked: the last page.
    if (!next || seen.has(next)) return { books };
    seen.add(next);
    cursor = next;
  }
  return { error: 'TooLarge' };
}

export interface BookhiveRequestDeps extends BookhiveDeps {
  // The DID of the AT Protocol Account linked to the Account, if any.
  linked: string | undefined;
  // One more read for this Account in the limit; false when it is over.
  allow: () => boolean;
}

const statusOfError = { NoAccount: 404, Unreachable: 502, TooLarge: 413 } as const;
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

// POST /api/account/bookhive  {handle?}: the books of that AT Protocol Account,
// else of the linked one. The handle comes in the body so that no access log
// keeps it, and this server logs none.
export async function bookhiveRequest(request: Request, { linked, allow, ...deps }: BookhiveRequestDeps): Promise<Response> {
  let handle: unknown;
  try {
    const text = await request.text();
    handle = text.length <= 1024 ? fieldsOf(JSON.parse(text)).handle : undefined;
  } catch {
    handle = undefined;
  }
  const typed = typeof handle === 'string' ? handle.trim().replace(/^@/, '').toLowerCase() : '';
  const identifier = typed || linked;
  if (!identifier) return reply(404, { error: 'NoAccount' });
  if (!allow()) return reply(429, { error: 'TooMany' });
  const result = await readBookhive(identifier, deps);
  return 'error' in result ? reply(statusOfError[result.error], result) : reply(200, result);
}
