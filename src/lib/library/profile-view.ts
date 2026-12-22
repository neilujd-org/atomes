// The content of a Profile page (ADR 0022): the parts the reader turned on,
// made only from the records a visitor may see (visible.ts), so nothing here
// can name a borrower or a Label. Statistics are computed from the same
// records (ADR 0019): they never count what the page does not show. Pure.
import { translator, type Language } from '../i18n/i18n';
import { dateFieldValue, releaseDayText } from './day';
import { libraryBooks } from './browse';
import { earlierReadsOf, latestFirst, ratingOf } from './reads';
import type { Editions, Library } from './model';
import { statistics } from './stats';
import { knownStatus, type Status } from './statuses';
import type { Parts } from './visible';

export interface ProfileView {
  // Days are written as the language writes them; `title` is undefined for a Copy the page does not show.
  // `volume` is text in the language ("Volume 9", "Volumes 1–3"), empty for a book with no Volume.
  owned?: { title: string; volume: string; acquiredAt: string | undefined }[];
  statuses?: {
    title: string;
    volume: string;
    status: Status;
    startedAt: string | undefined;
    finishedAt: string | undefined;
    // The earlier reads of a Work read again (ATO-235), the latest first.
    earlierReads: { startedAt: string | undefined; finishedAt: string | undefined }[];
    // 1 to 10, half stars (ATO-234).
    rating: number | undefined;
  }[];
  toBuy?: { title: string; volume: string }[];
  loans?: { title: string | undefined; volume: string; lentAt: string; returnedAt: string | undefined }[];
  follows?: { title: string }[];
  // A number of a part that is off is absent: it has no records to count, so 0 would be wrong.
  statistics?: { read?: number; added?: number; ownedCopies?: number; reading?: number; lentNow?: number; followed?: number };
}

export function profileView(library: Library, parts: Parts, editions: Editions, language: Language, today: Date): ProfileView {
  const books = libraryBooks(library, editions, []);
  const t = translator(language);
  const day = (stored: string | undefined) => (stored ? releaseDayText(dateFieldValue(stored), language) : undefined);
  // The Volumes are those of the Edition itself, so an omnibus gives them all; else the number typed on a Copy.
  const named = (isbn: string, work?: string) => {
    const book = books.find((each) => each.work === work);
    const edition = editions.get(isbn);
    const volumes = edition?.volumes ?? [];
    return {
      title: book?.title ?? edition?.title ?? isbn,
      volume: volumes.length > 0 ? t('book.volumes', volumes) : book?.volume ? t('book.volume', book.volume) : '',
    };
  };
  const view: ProfileView = {};
  if (parts.owned) view.owned = library.copies.map(({ value }) => ({ ...named(value.isbn, value.works[0]), acquiredAt: day(value.acquiredAt) }));
  if (parts.statuses) {
    view.statuses = library.readingStatuses.map(({ value }) => ({
      ...named(value.isbn, value.work),
      status: knownStatus(value.status),
      startedAt: day(value.startedAt),
      finishedAt: day(value.finishedAt),
      earlierReads: latestFirst(earlierReadsOf(value)).map((read) => ({ startedAt: day(read.startedAt), finishedAt: day(read.finishedAt) })),
      rating: ratingOf(value),
    }));
  }
  if (parts.toBuy) view.toBuy = library.toBuy.map(({ value }) => named(value.isbn));
  if (parts.loans) {
    view.loans = library.loans.map(({ value }) => {
      const copy = library.copies.find(({ rkey }) => rkey === value.copy);
      return { ...(copy ? named(copy.value.isbn, copy.value.works[0]) : { title: undefined, volume: '' }), lentAt: day(value.lentAt)!, returnedAt: day(value.returnedAt) };
    });
  }
  if (parts.follows) view.follows = library.follows.map(({ value }) => ({ title: editions.get(value.anchorIsbn)?.series?.title ?? value.series }));
  if (parts.statistics) {
    const count = statistics({ library, editions, labels: [], query: { period: 'all', label: null, ownedOnly: false }, language, today });
    view.statistics = {
      ...(parts.statuses && { read: count.read, reading: count.reading }),
      ...(parts.owned && { added: count.added, ownedCopies: count.owned.copies }),
      // Counted here: statistics() needs the Copy of a Loan, and Loans can show with Owned books off.
      ...(parts.loans && { lentNow: lentNow(library) }),
      ...(parts.follows && { followed: count.followed }),
    };
  }
  return view;
}

// Two devices may each have opened a Loan of one Copy: it is lent once.
function lentNow({ loans }: Library): number {
  return new Set(loans.flatMap(({ value }) => (value.returnedAt === undefined ? [value.copy] : []))).size;
}
