// A book that a reader brings from another app (ATO-196, ADR 0022 "Import from
// other apps"): each source (BookHive today) gives a list of these, and one
// source-neutral import matches them to the Catalog and merges them
// (src/lib/server/book-import.ts). Everything in it comes from outside: the
// server checks each field again when the list comes back from the browser.
import { readIsbn } from './ids';
import { longestNote, noteLength } from './note-join';
import { isRating, mostEarlierReads, type Read } from './reads';

export type ImportedStatus = 'unread' | 'reading' | 'read' | 'abandoned';

export interface ImportedBook {
  // Only for the report and the Search link: never written to a record.
  title: string;
  authors: string[];
  // ISBN-13, or null when the source gives no valid ISBN.
  isbn: string | null;
  // Null when the source gives no status.
  status: ImportedStatus | null;
  // Calendar days, as `YYYY-MM-DDT00:00:00.000Z` (day.ts).
  startedAt?: string;
  finishedAt?: string;
  // Oldest first, as in a Reading Status.
  earlierReads: Read[];
  // 1 to 10: 5 stars with halves (ATO-234).
  rating?: number;
  owned: boolean;
  // The review text of the source, with no spaces around it, as a Private Note
  // keeps it (ATO-238). Only for that note: never in another record.
  review?: string;
  // The source holds a review text over the limit of a Private Note: the text
  // itself does not travel, and is never cut.
  reviewTooLong?: true;
}

export const longestTitle = 300;
const longestAuthor = 200;
const mostAuthors = 10;
const statuses: readonly string[] = ['unread', 'reading', 'read', 'abandoned'];

const text = (value: unknown, limit: number) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');

// The calendar day of a date-time, in UTC; undefined when it is not one.
export function dayOfDateTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return undefined;
  const day = new Date(time).toISOString().slice(0, 10);
  return /^\d{4}-/.test(day) ? `${day}T00:00:00.000Z` : undefined;
}

// The ISBN-13 of an ISBN-13 or ISBN-10 text, or null.
export function isbnOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const read = readIsbn(value);
  return 'isbn' in read ? read.isbn : null;
}

// The review of a book as a Private Note takes it, or only its mark when it is too long.
function reviewOf(value: unknown, tooLong: unknown): Pick<ImportedBook, 'review' | 'reviewTooLong'> {
  const kept = typeof value === 'string' ? value.trim() : '';
  // No grapheme is shorter than one code unit, and the lexicon takes at most 400,000 bytes.
  const fits = kept.length <= longestNote || (kept.length <= 400_000 && noteLength(kept) <= longestNote);
  if (kept && fits) return { review: kept };
  return kept || tooLong === true ? { reviewTooLong: true } : {};
}

// The book rebuilt field by field from untrusted data, or undefined when it has no title.
export function importedBookOf(value: unknown): ImportedBook | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const fields = value as Record<string, unknown>;
  const title = text(fields.title, longestTitle);
  if (!title) return undefined;
  const authors = (Array.isArray(fields.authors) ? fields.authors : []).slice(0, mostAuthors).map((each) => text(each, longestAuthor)).filter(Boolean);
  const status = typeof fields.status === 'string' && statuses.includes(fields.status) ? (fields.status as ImportedStatus) : null;
  const startedAt = dayOfDateTime(fields.startedAt);
  const finishedAt = dayOfDateTime(fields.finishedAt);
  const earlierReads = (Array.isArray(fields.earlierReads) ? fields.earlierReads : []).slice(-mostEarlierReads).flatMap((read): Read[] => {
    const each = typeof read === 'object' && read !== null ? (read as Record<string, unknown>) : {};
    const started = dayOfDateTime(each.startedAt);
    const finished = dayOfDateTime(each.finishedAt);
    return started || finished ? [{ ...(started && { startedAt: started }), ...(finished && { finishedAt: finished }) }] : [];
  });
  return {
    title,
    authors,
    isbn: isbnOf(fields.isbn),
    status,
    ...(startedAt && { startedAt }),
    ...(finishedAt && { finishedAt }),
    earlierReads,
    ...(isRating(fields.rating) && { rating: fields.rating }),
    owned: fields.owned === true,
    ...reviewOf(fields.review, fields.reviewTooLong),
  };
}
