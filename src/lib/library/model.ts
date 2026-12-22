// The Library model: the reader's records and Catalog data in, what a screen
// shows out. Pure: no Space, no network, so every rule here is tested alone.
import type { Edition } from '../catalog/catalog';
import type { LineName } from '../catalog/lines';
import { coverUrl } from '../catalog/client.ts';
import { bcp47 } from '../catalog/languages.ts';
import { pageLanguage, translator, type Language } from '../i18n/i18n.ts';
import type { Copy } from './copy';
import { dayOf, storedDay } from './day.ts';
import { isEditionWork } from './ids.ts';
import type { Follow } from './follow';
import type { Loan } from './loan';
import type { ReadingStatus } from './reading-status';
import { earlierReadsOf, isRating, latestFirst, ratingOf, withEarlierReads, withRating, type Read } from './reads.ts';
import { knownStatus, type Status } from './statuses.ts';
import type { Saved } from './records';
import type { ToBuy } from './to-buy';

export interface Library {
  copies: Saved<Copy>[];
  readingStatuses: Saved<ReadingStatus>[];
  follows: Saved<Follow>[];
  loans: Saved<Loan>[];
  // The Editions added to To Buy by hand; the rest of To Buy is computed (to-buy.ts).
  toBuy: Saved<ToBuy>[];
  // The reader's Cover Photos (ATO-34): version by ISBN (cover-photo.ts). Only
  // the reader's own screens set it: a Profile or the Gift Check never shows one.
  photos?: ReadonlyMap<string, string>;
}

// Catalog answers by ISBN. An ISBN missing here is unknown to the Catalog, or
// could not be asked (offline).
export type Editions = ReadonlyMap<string, Edition>;

export interface BookPage {
  work: string;
  // The Edition a new Reading Status points at: the one read, else the first Copy's.
  isbn: string;
  title: string;
  volumeTitle: string | null;
  authors: string[];
  series: string | null;
  volume: string | null;
  // The Catalog's Volumes of the Edition, several for an omnibus; none when it does not know them.
  volumes: number[];
  // The Catalog cover: a path on the Atomes server.
  cover: string | null;
  // The reader's Cover Photo, for the first ISBN of their Copies that has one.
  // It shows in front of the Catalog cover (coverOf).
  photo?: { isbn: string; url: string };
  // The BnF and the day it gave the cover (ATO-248), only when that cover is
  // the one on the page: none for the other sources or behind a photo.
  coverSource: Edition['coverSource'];
  status: Status;
  // Calendar days (day.ts); undefined on a record saved with none.
  startedAt: string | undefined;
  finishedAt: string | undefined;
  // The earlier reads of a reader who read the Work again (ATO-235), the
  // latest first; `at` is the place of the read in the record.
  earlierReads: { at: number; startedAt: string | undefined; finishedAt: string | undefined }[];
  // 1 to 10, half stars (ATO-234); undefined when the reader gave none.
  rating: number | undefined;
  copies: BookCopy[];
}

export interface BookCopy {
  rkey: string;
  isbn: string;
  // Publisher, language and format, as far as the Catalog knows them.
  edition: string;
  // The day the reader got it, if they said (ADR 0019).
  acquiredAt: string | undefined;
  // Who has this Copy now; undefined when the reader has it.
  loan: { rkey: string; borrower: string; lentAt: string } | undefined;
  // Returned Loans, latest first.
  pastLoans: { borrower: string; lentAt: string; returnedAt: string }[];
}

// `isbn`: an Edition of the Work, for a Work not in the Library (a New
// Volume): the page then shows it from the Catalog (bookPage).
export function bookHref(work: string, isbn?: string): string {
  return `/book?work=${encodeURIComponent(work)}${isbn ? `&isbn=${encodeURIComponent(isbn)}` : ''}`;
}

// The ISBNs the Book page asks the Catalog for: those of the Work's Copies and
// Reading Status. An `isbn:` Work too: the Catalog gives it to a Volume it
// knows only from BnF, and it remembers the ISBNs it does not know.
export function bookIsbns(work: string, library: Library): string[] {
  const { copiesByWork, statusesByWork } = indexOf(library);
  const isbns = [...(copiesByWork.get(work) ?? []).map(({ value }) => value.isbn), ...(statusesByWork.get(work) ?? []).map(({ value }) => value.isbn)];
  return [...new Set(isbns)];
}

// The Library's records by key, made once per Library object: a screen asks
// for every book, and filtering the full lists for each would cost N × N.
// A Library is never changed in place (a save makes a new one), so the index
// of an object stays true. Each list keeps the Library's order.
interface Index {
  copiesByWork: Map<string, Saved<Copy>[]>;
  copiesByIsbn: Map<string, Saved<Copy>[]>;
  statusesByWork: Map<string, Saved<ReadingStatus>[]>;
  loansByCopy: Map<string, Saved<Loan>[]>;
}

const indexes = new WeakMap<Library, Index>();

function indexOf(library: Library): Index {
  let index = indexes.get(library);
  if (index) return index;
  index = { copiesByWork: new Map(), copiesByIsbn: new Map(), statusesByWork: new Map(), loansByCopy: new Map() };
  for (const copy of library.copies) {
    for (const work of new Set(copy.value.works)) push(index.copiesByWork, work, copy);
    push(index.copiesByIsbn, copy.value.isbn, copy);
  }
  for (const status of library.readingStatuses) push(index.statusesByWork, status.rkey, status);
  for (const loan of library.loans) push(index.loansByCopy, loan.value.copy, loan);
  indexes.set(library, index);
  return index;
}

function push<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

// Undefined when the Work is not in the Library (no Copy and no Reading
// Status), unless `named`, the Edition of the link (bookHref), is an Edition
// of the Work the Catalog gives: then the page shows it, unread, with no Copy.
export function bookPage(work: string, library: Library, editions: Editions, language: Language = pageLanguage(), named?: string): BookPage | undefined {
  const copies = copiesOf(work, library);
  const readingStatus = currentReadingStatus(work, library);
  const fromCatalog = named === undefined ? undefined : editions.get(named);
  const isbn = readingStatus?.isbn ?? copies[0]?.value.isbn ?? (fromCatalog?.work.id === work ? named : undefined);
  if (isbn === undefined) return undefined;

  // The Catalog's Edition (workEdition), else what the reader typed on a
  // Copy. On an `isbn:` Work a typed title wins: it is the reader's own. On a
  // Catalog Work (a typed book moved there, ATO-35) the Catalog title wins.
  const edition = workEdition(work, library, editions) ?? fromCatalog;
  const details = copies.find(({ value }) => value.details)?.value.details;
  const typedTitle = isEditionWork(work) ? details?.title : undefined;
  const photo = photoOf(copies.map(({ value }) => value.isbn), library);

  return {
    work,
    isbn,
    title: typedTitle ?? edition?.title ?? details?.title ?? translator(language)('book.isbn', isbn),
    volumeTitle: edition?.volumeTitle ?? null,
    authors: edition?.authors ?? details?.authors ?? [],
    series: edition?.series?.title ?? details?.series ?? null,
    volume: edition && edition.volume !== null ? String(edition.volume) : (details?.volume ?? null),
    volumes: edition?.volumes ?? [],
    cover: edition ? coverUrl(edition) : null,
    photo,
    coverSource: photo ? undefined : edition?.coverSource,
    status: readingStatus?.status ?? 'unread',
    startedAt: readingStatus?.startedAt,
    finishedAt: readingStatus?.finishedAt,
    earlierReads: latestFirst(readingStatus ? earlierReadsOf(readingStatus) : []).map(({ at, startedAt, finishedAt }) => ({ at, startedAt, finishedAt })),
    rating: readingStatus && ratingOf(readingStatus),
    copies: copies.map(({ rkey, value }) => {
      const loans = loansOf(rkey, library);
      const open = loans.find(({ value: loan }) => loan.returnedAt === undefined);
      return {
        rkey,
        isbn: value.isbn,
        edition: editionLabel(editions.get(value.isbn), language),
        acquiredAt: value.acquiredAt,
        loan: open && { rkey: open.rkey, borrower: open.value.borrower, lentAt: open.value.lentAt },
        pastLoans: loans.flatMap(({ value: { borrower, lentAt, returnedAt } }) => (returnedAt ? [{ borrower, lentAt, returnedAt }] : [])),
      };
    }),
  };
}

// The reader's Cover Photo among these ISBNs (ATO-34). The version in the
// address makes a new photo a new address, for the browser and the service worker.
function photoOf(isbns: readonly string[], library: Library): { isbn: string; url: string } | undefined {
  for (const isbn of isbns) {
    const version = library.photos?.get(isbn);
    if (version !== undefined) return { isbn, url: `/api/photos/${isbn}?v=${version}` };
  }
  return undefined;
}

// The cover of an Edition on the reader's own screens: their Cover Photo, which
// stays until they remove it, else the Catalog cover.
export function coverOf(edition: Edition, library: Library): string | null {
  return photoOf([edition.isbn], library)?.url ?? coverUrl(edition);
}

// The Copies of a Work, the first one added first.
export function copiesOf(work: string, library: Library): Saved<Copy>[] {
  return [...(indexOf(library).copiesByWork.get(work) ?? [])].sort((a, b) => a.value.createdAt.localeCompare(b.value.createdAt) || a.rkey.localeCompare(b.rkey));
}

// The Catalog's Edition of a Work of the Library, for every screen that shows
// the book: the Edition of this Work, else any Edition the Catalog knows of
// its ISBNs (an omnibus, or a Work the Catalog identified later), the one
// read first, then the Copies from the first added.
export function workEdition(work: string, library: Library, editions: Editions): Edition | undefined {
  const isbns = [currentReadingStatus(work, library)?.isbn ?? [], copiesOf(work, library).map(({ value }) => value.isbn)].flat();
  const known = isbns.flatMap((isbn) => editions.get(isbn) ?? []);
  return known.find((each) => each.work.id === work) ?? known[0];
}

// The Loans of one Copy, latest first: its history, and at most one open
// Loan to show (two devices may each have opened one).
export function loansOf(copy: string, library: Library): Saved<Loan>[] {
  return [...(indexOf(library).loansByCopy.get(copy) ?? [])].sort((a, b) => b.value.lentAt.localeCompare(a.value.lentAt) || b.rkey.localeCompare(a.rkey));
}

// The Loan to save when the reader lends a Copy: open, from now.
export function lend(copy: string, borrower: string, now: Date): Loan {
  return { copy, borrower: borrower.trim(), lentAt: now.toISOString(), createdAt: now.toISOString() };
}

// The Loans to save when a Copy comes back: each open one gets its return date.
export function returnLoans(copy: string, library: Library, now: Date): Saved<Loan>[] {
  return library.loans
    .filter(({ value }) => value.copy === copy && value.returnedAt === undefined)
    .map(({ rkey, value }) => ({ rkey, value: { ...value, returnedAt: now.toISOString() } }));
}

// The one rule for "the reader owns this Work" (ADR 0010, amendment
// 2026-11-09), used by Owned-Unread, Missing Volumes, To Buy and Series
// counts: a Copy contains the Work, or is this Edition (saved as `isbn:`
// before the Catalog knew its Work). A lent Copy is still owned. When a Copy
// gets an end date, a Copy with one stops counting here.
export function isOwned(edition: Pick<Edition, 'isbn' | 'work'>, library: Library): boolean {
  const { copiesByIsbn, copiesByWork } = indexOf(library);
  return copiesByIsbn.has(edition.isbn) || copiesByWork.has(edition.work.id);
}

// When the reader added their first Copy of an Edition or of its Work (the
// isOwned rule): the date Shelf Check shows. Undefined when they own none.
export function addedOn(edition: Pick<Edition, 'isbn' | 'work'>, library: Library): string | undefined {
  const { copiesByIsbn, copiesByWork } = indexOf(library);
  return [...(copiesByIsbn.get(edition.isbn) ?? []), ...(copiesByWork.get(edition.work.id) ?? [])].map(({ value }) => value.createdAt).sort()[0];
}

// "Owned" for a Work of the Library, by the rule above: a Copy lists the
// Work, or is the Edition of its Reading Status (saved as `isbn:`).
export function ownsWork(work: string, library: Library): boolean {
  return bookIsbns(work, library).some((isbn) => isOwned({ isbn, work: { id: work, title: '' } }, library));
}

// The Reading Status to save when the reader picks `chosen` for a Work, or
// undefined when it is the current one: saving it again would change nothing,
// and "unread" with no record is already true (ADR 0010).
// A dated change (one Work, today: Book page, Volume sheet, Shelf Check) sets
// the days of ADR 0019. A change that is not dated (a bulk mark, Series
// Onboarding) says "read before": it sets no day and keeps the days there are.
export function statusChange(
  work: string,
  isbn: string,
  chosen: Status,
  library: Library,
  now: Date,
  { dated }: { dated: boolean },
): ReadingStatus | undefined {
  const current = currentReadingStatus(work, library);
  if ((current?.status ?? 'unread') === chosen) return undefined;
  const { startedAt, finishedAt } = dated ? datedDays(chosen, current?.startedAt, dayOf(now)) : { ...current };
  // The earlier reads (ATO-235) and the rating (ATO-234) stay through every
  // change: only the reader's remove takes them out.
  const next = withEarlierReads(
    {
      work,
      isbn: current?.isbn ?? isbn,
      status: chosen,
      ...(startedAt && { startedAt }),
      ...(finishedAt && { finishedAt }),
      updatedAt: now.toISOString(),
    },
    current ? earlierReadsOf(current) : [],
  );
  return withRating(next, current && ratingOf(current));
}

// The Reading Status to save when the reader gives, changes or removes
// (`undefined`) the rating of a Work on the Book page (ATO-234), or undefined
// when nothing changes. A Work with no record gets an unread one; removing
// the rating keeps the record (unread and no record mean the same).
export function ratingChange(work: string, isbn: string, rating: number | undefined, library: Library, now: Date): ReadingStatus | undefined {
  if (rating !== undefined && !isRating(rating)) throw new Error(`Not a rating: ${String(rating)}`);
  const current = readingStatusOf(work, library);
  if ((current && ratingOf(current)) === rating) return undefined;
  return withRating({ ...(current ?? { work, isbn, status: 'unread' as const }), updatedAt: now.toISOString() }, rating);
}

// "Read again" on the Book page, for a Work read (ATO-235): a new read starts
// today, and the read before joins the earlier reads with its days.
export function readAgain(current: ReadingStatus, now: Date): ReadingStatus {
  const { startedAt, finishedAt, ...rest } = current;
  const before: Read = { ...(startedAt && { startedAt }), ...(finishedAt && { finishedAt }) };
  return withEarlierReads({ ...rest, status: 'reading', startedAt: dayOf(now), updatedAt: now.toISOString() }, [...earlierReadsOf(current), before]);
}

function datedDays(chosen: Status, startedAt: string | undefined, today: string): Pick<ReadingStatus, 'startedAt' | 'finishedAt'> {
  switch (chosen) {
    case 'reading':
      return { startedAt: startedAt ?? today };
    case 'read':
      return { startedAt, finishedAt: today };
    case 'paused':
    case 'abandoned':
      return { startedAt };
    case 'unread':
      return {};
  }
}

// The Reading Status with one day corrected by the reader on the Book page.
// `typed` is the value of a date field, `YYYY-MM-DD`; empty removes the day.
// A finish day before the start day is refused.
export function dayCorrection(
  current: ReadingStatus,
  field: 'startedAt' | 'finishedAt',
  typed: string,
  now: Date,
): ReadingStatus | { problem: 'finished-before-started' } {
  return correctedDays({ ...current, updatedAt: now.toISOString() }, field, typed);
}

function correctedDays<T extends Read>(read: T, field: keyof Read, typed: string): T | { problem: 'finished-before-started' } {
  const next = { ...read };
  const stored = storedDay(typed);
  if (stored) next[field] = stored;
  else delete next[field];
  if (next.startedAt && next.finishedAt && next.finishedAt < next.startedAt) return { problem: 'finished-before-started' };
  return next;
}

// The Reading Status with one earlier read corrected or removed by the reader
// on the Book page (ATO-235). `at`: the place of the read in the record.
export function earlierReadChange(
  current: ReadingStatus,
  at: number,
  change: { field: keyof Read; typed: string } | 'remove',
  now: Date,
): ReadingStatus | { problem: 'finished-before-started' } {
  const reads = earlierReadsOf(current);
  if (change === 'remove') reads.splice(at, 1);
  else {
    const read = correctedDays(reads[at] ?? {}, change.field, change.typed);
    if ('problem' in read) return read;
    reads[at] = read;
  }
  return withEarlierReads({ ...current, updatedAt: now.toISOString() }, reads);
}

export function currentStatus(work: string, library: Library): Status {
  return currentReadingStatus(work, library)?.status ?? 'unread';
}

function currentReadingStatus(work: string, library: Library): ReadingStatus | undefined {
  const value = readingStatusOf(work, library);
  return value && { ...value, status: knownStatus(value.status) };
}

// The Reading Status record of a Work as saved, a status this app does not know included.
export function readingStatusOf(work: string, library: Library): ReadingStatus | undefined {
  return indexOf(library).statusesByWork.get(work)?.[0]?.value;
}

// The name of an Edition Line (glossary): its publisher and the years of its
// Editions, "Glénat · 1993–2000" (ADR 0010, amendment 2026-11-14).
export function lineLabel(name: LineName, uiLanguage: Language = pageLanguage()): string {
  const years = name.first !== null && name.last !== null ? translator(uiLanguage)('series.line-years', name.first, name.last) : null;
  return [name.publisher, years].filter(Boolean).join(' · ');
}

// The book's language is named in the UI language: "French", "français".
export function editionLabel(edition: Edition | undefined, uiLanguage: Language = pageLanguage()): string {
  if (!edition) return '';
  return [edition.publisher, languageName(edition, uiLanguage), edition.format].filter(Boolean).join(' · ');
}

// The language of an Edition in the words of the UI ("French"), else its code as the source gave it.
export function languageName({ language }: Pick<Edition, 'language'>, uiLanguage: Language = pageLanguage()): string | null {
  const code = language && bcp47[language];
  return code ? (new Intl.DisplayNames(uiLanguage, { type: 'language' }).of(code) ?? language) : language;
}
