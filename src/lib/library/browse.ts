// The Library in Grid, List and Cover flow: one book per Work, and the shared
// toolbar (search, Search in, Sort, filters, count, Clear all). Pure, so the
// rules are tested in Node; src/islands/Library.tsx only renders them.
import { compareText, t, type Language } from '../i18n/i18n';
import { labelsAtoZ, onSeries, type Label } from './label';
import { bookPage, copiesOf, ownsWork, readingStatusOf, workEdition, type Editions, type Library } from './model';
import { catalogWorkOf } from './move-typed';
import { statuses, type Status } from './reading-status';
import type { Saved } from './records';

export interface LibraryBook {
  work: string;
  title: string;
  volumeTitle: string | null;
  authors: string[];
  series: string | null;
  volume: string | null;
  // A path on the Atomes server.
  cover: string | null;
  status: Status;
  // The reader has a Copy of it (ownsWork, model.ts); else it is here by its Reading Status only.
  owned: boolean;
  // The keys of the Labels that list this Work or its Series.
  labels: string[];
  // Its first Copy, else its Reading Status for a Work the reader does not own.
  addedAt: string;
  // What has no day (ATO-144): 'read' when it is read with no finish day or
  // has an earlier read with none (ATO-235), else
  // 'copy' when a Copy of it has no "Got on" day; null when nothing is missing.
  // One book counts once: the "No date" filter and the foot line of
  // Statistics (stats.ts) both count these books.
  undated: 'read' | 'copy' | null;
  // A typed book on its `isbn:` Work whose ISBN the Catalog knows now (ATO-35):
  // the reader can move it from its Book page.
  catalogKnows: boolean;
  // 1 to 10, half stars (ATO-234); undefined when the reader gave none.
  rating: number | undefined;
  // Read now or before (an earlier read, ATO-235): a read book with no rating is one to rate (ATO-239).
  everRead: boolean;
}

// The whole stars of a rating, 1 to 5: 4.5 is 4, and a half star alone is 1 (ATO-239).
// The rating filter and the bars of Statistics (stats.ts) both read it.
export function wholeStars(rating: number): number {
  return Math.max(1, Math.floor(rating / 2));
}

// The Volume of a book as every mode writes it, "Volume 9"; empty for a book with no Volume.
export function volumeLine({ volume }: Pick<LibraryBook, 'volume'>): string {
  return volume ? t('book.volume', volume) : '';
}

// The Library: every Work the reader has a Copy of or a Reading Status for.
export function libraryBooks(library: Library, editions: Editions, labels: Saved<Label>[]): LibraryBook[] {
  const works = new Set([...library.copies.flatMap(({ value }) => value.works), ...library.readingStatuses.map(({ rkey }) => rkey)]);
  return [...works].flatMap((work) => {
    const page = bookPage(work, library, editions);
    if (!page) return [];
    const owned = copiesOf(work, library);
    const copies = owned.map(({ value }) => value.createdAt);
    const reading = readingStatusOf(work, library);
    const statusAt = reading?.updatedAt ?? '';
    // Unknown until the Catalog answers for its Edition: no Series Label until then.
    const series = workEdition(work, library, editions)?.series;
    return {
      work,
      title: page.title,
      volumeTitle: page.volumeTitle,
      authors: page.authors,
      series: page.series,
      volume: page.volume,
      cover: page.photo?.url ?? page.cover,
      status: page.status,
      owned: ownsWork(work, library),
      labels: labels.filter(({ value }) => value.works.includes(work) || onSeries(value, series)).map(({ rkey }) => rkey),
      addedAt: copies.length > 0 ? copies.reduce((first, each) => (each < first ? each : first)) : statusAt,
      undated:
        (page.status === 'read' && reading?.finishedAt === undefined) || page.earlierReads.some(({ finishedAt }) => finishedAt === undefined)
          ? 'read'
          : owned.some(({ value }) => value.acquiredAt === undefined)
            ? 'copy'
            : null,
      catalogKnows: catalogWorkOf(work, editions) !== undefined,
      rating: page.rating,
      everRead: page.status === 'read' || page.earlierReads.length > 0,
    };
  });
}

export const searchIns = ['all', 'title', 'author', 'series', 'volumeTitle'] as const;
export type SearchIn = (typeof searchIns)[number];
export const sorts = ['title', 'author', 'series', 'added', 'rating'] as const;
export type SortBy = (typeof sorts)[number];
// The rating filter (ATO-239): a minimum of whole stars, or the books read with no rating.
export const ratingFilters = [5, 4, 3, 2, 1, 'none'] as const;
export type RatingFilter = (typeof ratingFilters)[number];

// What the toolbar asks for. A null filter takes every book.
export interface LibraryQuery {
  text: string;
  searchIn: SearchIn;
  sort: SortBy;
  author: string | null;
  series: string | null;
  status: Status | null;
  label: string | null;
  // true: owned only; false: not owned only (read with no Copy).
  owned: boolean | null;
  // "No date": only the books with a read or a Copy with no day.
  undated: boolean;
  // "Catalog knows": only the typed books the Catalog knows now (ATO-35).
  catalogKnows: boolean;
  rating: RatingFilter | null;
}

export const allBooks: LibraryQuery = {
  text: '',
  searchIn: 'all',
  sort: 'title',
  author: null,
  series: null,
  status: null,
  label: null,
  owned: null,
  undated: false,
  catalogKnows: false,
  rating: null,
};

// Clear all keeps the order the reader picked: it is not a filter.
export function clearAll(query: LibraryQuery): LibraryQuery {
  return { ...allBooks, sort: query.sort };
}

// The query the reader's Labels still allow: a Label deleted since the reader
// picked it (on this device or another) filters nothing, so it leaves the
// query. The count of filters on and the chips then read the same query.
export function liveQuery(query: LibraryQuery, labels: Saved<Label>[]): LibraryQuery {
  return query.label === null || labels.some(({ rkey }) => rkey === query.label) ? query : { ...query, label: null };
}

export interface Browsed {
  // The books found, in the order asked.
  books: LibraryBook[];
  total: number;
  // A search or a filter is on: the count says "n of total".
  filtered: boolean;
  // Every author and Series of the Library, A to Z, to filter by.
  authors: string[];
  series: string[];
  // Each chip counts the books the other filters leave; null is "all".
  statuses: { status: Status | null; count: number }[];
  owned: { owned: boolean | null; count: number }[];
  labels: { label: string | null; name: string; count: number }[];
  // The books with no date the other filters leave.
  undated: number;
  // The typed books the Catalog knows now that the other filters leave.
  catalogKnows: number;
  ratings: { rating: RatingFilter | null; count: number }[];
}

export function browse(books: LibraryBook[], labels: Saved<Label>[], asked: LibraryQuery, language: Language): Browsed {
  const query = liveQuery(asked, labels);
  const compare = compareText(language);
  const words = fold(query.text).split(/\s+/).filter(Boolean);
  // Each book's text is folded once, not once for each count below.
  const found = new Set(
    books.filter((book) => {
      const text = fold(searchedText(book, query.searchIn));
      return words.every((word) => text.includes(word));
    }),
  );
  const searched = (book: LibraryBook) => found.has(book);
  // Every filter but `skip`, so a chip can count what choosing it would give.
  const kept = (skip?: 'status' | 'owned' | 'label' | 'undated' | 'catalogKnows' | 'rating') =>
    books.filter(
      (book) =>
        searched(book) &&
        (query.author === null || book.authors.includes(query.author)) &&
        (query.series === null || book.series === query.series) &&
        (skip === 'status' || query.status === null || book.status === query.status) &&
        (skip === 'owned' || query.owned === null || book.owned === query.owned) &&
        (skip === 'label' || query.label === null || book.labels.includes(query.label)) &&
        (skip === 'undated' || !query.undated || book.undated !== null) &&
        (skip === 'catalogKnows' || !query.catalogKnows || book.catalogKnows) &&
        (skip === 'rating' || query.rating === null || rates(book, query.rating)),
    );

  const forStatus = kept('status');
  const forOwned = kept('owned');
  const forLabel = kept('label');
  const forRating = kept('rating');
  const { text, author, series, status, label, owned, undated, catalogKnows, rating } = query;
  return {
    books: kept().sort(order(query.sort, compare)),
    total: books.length,
    filtered: text.trim() !== '' || undated || catalogKnows || [author, series, status, label, owned, rating].some((each) => each !== null),
    authors: [...new Set(books.flatMap((book) => book.authors))].sort(compare),
    series: [...new Set(books.flatMap((book) => book.series ?? []))].sort(compare),
    statuses: [null, ...statuses].map((each) => ({
      status: each,
      count: each === null ? forStatus.length : forStatus.filter((book) => book.status === each).length,
    })),
    owned: [null, true, false].map((each) => ({
      owned: each,
      count: each === null ? forOwned.length : forOwned.filter((book) => book.owned === each).length,
    })),
    labels: [
      { label: null, name: '', count: forLabel.length },
      ...labelsAtoZ(labels, language).map(({ rkey, value }) => ({ label: rkey, name: value.name, count: forLabel.filter((book) => book.labels.includes(rkey)).length })),
    ],
    undated: kept('undated').filter((book) => book.undated !== null).length,
    catalogKnows: kept('catalogKnows').filter((book) => book.catalogKnows).length,
    ratings: [null, ...ratingFilters].map((each) => ({ rating: each, count: each === null ? forRating.length : forRating.filter((book) => rates(book, each)).length })),
  };
}

function rates({ rating, everRead }: LibraryBook, filter: RatingFilter): boolean {
  if (filter === 'none') return everRead && rating === undefined;
  return rating !== undefined && wholeStars(rating) >= filter;
}

function searchedText(book: LibraryBook, searchIn: SearchIn): string {
  const fields: Record<Exclude<SearchIn, 'all'>, string> = {
    title: book.title,
    author: book.authors.join(' '),
    series: book.series ?? '',
    volumeTitle: book.volumeTitle ?? '',
  };
  return searchIn === 'all' ? Object.values(fields).join(' ') : fields[searchIn];
}

// "asterix" finds "Astérix", "coeur" finds "Cœur": no accents, no case, ligatures split.
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae');
}

// An author as the sort reads the name: the surname first, "Herbert Frank".
// The Catalog gives "Frank Herbert", so the surname is the last word; a
// particle stays behind ("Antoine de Saint-Exupéry" goes under S).
export function sortName(author: string): string {
  const words = author.trim().split(/\s+/);
  return [words.at(-1), ...words.slice(0, -1)].join(' ');
}

type Compare = (a: string, b: string) => number;

function order(sort: SortBy, compare: Compare): (a: LibraryBook, b: LibraryBook) => number {
  const byTitle = (a: LibraryBook, b: LibraryBook) => compare(a.title, b.title) || compare(a.volume ?? '', b.volume ?? '');
  switch (sort) {
    case 'title':
      return byTitle;
    // By surname. A book with no author goes last.
    case 'author':
      return (a, b) => missingLast(a.authors[0], b.authors[0], (first, second) => compare(sortName(first), sortName(second))) || byTitle(a, b);
    case 'series':
      return (a, b) => compare(a.series ?? a.title, b.series ?? b.title) || compare(a.volume ?? '', b.volume ?? '') || byTitle(a, b);
    case 'added':
      return (a, b) => b.addedAt.localeCompare(a.addedAt) || byTitle(a, b);
    // "My rating" (ATO-234): the highest first; a book with no rating goes last.
    case 'rating':
      return (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || byTitle(a, b);
  }
}

function missingLast(a: string | undefined, b: string | undefined, compare: Compare): number {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1;
  return compare(a, b);
}
