// The content of a Profile page (ADR 0022). It gets the Library without what
// the reader Hid, and shows only the parts the reader turned on, made only
// from the records a visitor may see (visible.ts), so nothing here can name a
// borrower or a Label. Statistics count that whole Library, whatever the other
// parts (ADR 0022, amendment of 2026-12-22): never a Hidden book. Pure.
import { coverUrl } from '../catalog/client';
import { compareText, type Language } from '../i18n/i18n';
import { dateFieldValue, releaseDayText } from './day';
import { fold, libraryBooks } from './browse';
import { earlierReadsOf, latestFirst, ratingOf } from './reads';
import type { Editions, Library } from './model';
import { statistics } from './stats';
import { knownStatus, type Status } from './statuses';
import { visibleLibrary, type Parts } from './visible';

// What a tile shows of a book. `cover` is a path on the Atomes server, for a
// cover the Catalog stores. `title` is undefined for a Loan of a Copy the page does not show.
export interface ProfileBook {
  title: string | undefined;
  series: string | null;
  volume: string | null;
  // Every Volume of the Edition itself: an omnibus has several. Empty when only a Copy gives the number.
  volumes: number[];
  volumeTitle: string | null;
  cover: string | null;
}

// Each list goes by Series, then Volume number, then title. Days are written as the language writes them.
export interface ProfileView {
  owned?: (ProfileBook & { acquiredAt: string | undefined })[];
  statuses?: (ProfileBook & {
    status: Status;
    startedAt: string | undefined;
    finishedAt: string | undefined;
    // The earlier reads of a Work read again (ATO-235), the latest first.
    earlierReads: { startedAt: string | undefined; finishedAt: string | undefined }[];
    // 1 to 10, half stars (ATO-234).
    rating: number | undefined;
  })[];
  toBuy?: ProfileBook[];
  loans?: (ProfileBook & { lentAt: string; returnedAt: string | undefined })[];
  follows?: ProfileBook[];
  statistics?: { read: number; added: number; ownedCopies: number; reading: number; lentNow: number; followed: number };
}

const unnamed: ProfileBook = { title: undefined, series: null, volume: null, volumes: [], volumeTitle: null, cover: null };

export function profileView(everything: Library, parts: Parts, editions: Editions, language: Language, today: Date): ProfileView {
  const library = visibleLibrary(everything, parts);
  const books = new Map(libraryBooks(library, editions, []).map((book) => [book.work, book]));
  const day = (stored: string | undefined) => (stored ? releaseDayText(dateFieldValue(stored), language) : undefined);
  const ofIsbn = (isbn: string): ProfileBook => {
    const edition = editions.get(isbn);
    if (!edition) return { ...unnamed, title: isbn };
    return { title: edition.title, series: edition.series?.title ?? null, volume: edition.volume === null ? null : String(edition.volume), volumes: edition.volumes, volumeTitle: edition.volumeTitle, cover: coverUrl(edition) };
  };
  const ofWork = (work: string | undefined, isbn: string): ProfileBook => {
    const book = work === undefined ? undefined : books.get(work);
    return book ? { title: book.title, series: book.series, volume: book.volume, volumes: editions.get(isbn)?.volumes ?? [], volumeTitle: book.volumeTitle, cover: book.cover } : ofIsbn(isbn);
  };
  const compare = compareText(language);
  const inOrder = <Book extends ProfileBook>(list: Book[]) =>
    list.sort((a, b) => compare(a.series ?? a.title ?? '', b.series ?? b.title ?? '') || volumeNumber(a) - volumeNumber(b) || compare(a.title ?? '', b.title ?? ''));
  const view: ProfileView = {};
  if (parts.owned) view.owned = inOrder(library.copies.map(({ value }) => ({ ...ofWork(value.works[0], value.isbn), acquiredAt: day(value.acquiredAt) })));
  if (parts.statuses) {
    view.statuses = inOrder(
      library.readingStatuses.map(({ value }) => ({
        ...ofWork(value.work, value.isbn),
        status: knownStatus(value.status),
        startedAt: day(value.startedAt),
        finishedAt: day(value.finishedAt),
        earlierReads: latestFirst(earlierReadsOf(value)).map((read) => ({ startedAt: day(read.startedAt), finishedAt: day(read.finishedAt) })),
        rating: ratingOf(value),
      })),
    );
  }
  if (parts.toBuy) view.toBuy = inOrder(library.toBuy.map(({ value }) => ofIsbn(value.isbn)));
  if (parts.loans) {
    view.loans = inOrder(
      library.loans.map(({ value }) => {
        const copy = library.copies.find(({ rkey }) => rkey === value.copy);
        return { ...(copy ? ofWork(copy.value.works[0], copy.value.isbn) : unnamed), lentAt: day(value.lentAt)!, returnedAt: day(value.returnedAt) };
      }),
    );
  }
  if (parts.follows) {
    view.follows = inOrder(
      library.follows.map(({ value }) => {
        const anchor = editions.get(value.anchorIsbn);
        return { ...unnamed, title: anchor?.series?.title ?? value.series, cover: anchor ? coverUrl(anchor) : null };
      }),
    );
  }
  if (parts.statistics) {
    const count = profileStatistics(everything, editions, language, today);
    view.statistics = { read: count.read, added: count.added, ownedCopies: count.owned.copies, reading: count.reading, lentNow: count.loans.lentNow, followed: count.followed };
  }
  return view;
}

// The Statistics of a Profile: every period, every Label. `library` is without what the
// reader Hid. The Profile page and the published profile record (ATO-225) both count with it.
export function profileStatistics(library: Library, editions: Editions, language: Language, today: Date) {
  return statistics({ library, editions, labels: [], query: { period: 'all', label: null, ownedOnly: false }, language, today });
}

// A book with no Volume number, or one that is not a number, comes after the numbered Volumes of its Series.
function volumeNumber({ volume }: ProfileBook): number {
  const number = volume === null ? Number.NaN : Number(volume);
  return Number.isNaN(number) ? Number.MAX_SAFE_INTEGER : number;
}

// The books of a list that a visitor's words find, in their title or their Series (no accents, no case).
export function foundBooks<Book extends ProfileBook>(books: Book[], text: string): Book[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return books.filter((book) => words.every((word) => fold(`${book.title ?? ''} ${book.series ?? ''}`).includes(word)));
}

// One tile for the Volumes of a Series, with the cover of its first Volume that has one.
export interface SeriesTile {
  series: string;
  cover: string | null;
  count: number;
}

// A list in order, shorter: the books of one Series become one tile. A Series with one book stays a book.
export function seriesTiles<Book extends ProfileBook>(books: Book[]): (Book | SeriesTile)[] {
  const tiles: (Book | SeriesTile)[] = [];
  for (const book of books) {
    const volumes = book.series === null ? [] : books.filter(({ series }) => series === book.series);
    if (volumes.length < 2) tiles.push(book);
    else if (volumes[0] === book) tiles.push({ series: book.series!, cover: volumes.find(({ cover }) => cover)?.cover ?? null, count: volumes.length });
  }
  return tiles;
}
