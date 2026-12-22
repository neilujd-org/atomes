// What a Profile shows (ADR 0022): the part of a Library that a visitor may
// see, whatever the Audience. Pure. Each record is rebuilt field by field, so
// a field added to a record later never leaks. A Loan loses its borrower (it
// names a third person); no Label goes through, so no Label name can show.
import type { Library } from './model';
import { earlierReadsOf, ratingOf, withEarlierReads, withRating } from './reads';

export const partNames = ['owned', 'statuses', 'toBuy', 'loans', 'follows', 'statistics'] as const;
export type Part = (typeof partNames)[number];
export type Parts = Record<Part, boolean>;

export const allPartsOff: Parts = { owned: false, statuses: false, toBuy: false, loans: false, follows: false, statistics: false };

// `statistics` shows numbers, never records: they count the whole Library without
// what the reader Hid, whatever the other parts (profile-view.ts).
export function visibleLibrary(library: Library, parts: Parts): Library {
  return {
    copies: parts.owned
      ? library.copies.map(({ rkey, value: { isbn, works, acquiredAt, details, createdAt } }) => ({ rkey, value: { isbn, works, acquiredAt, details, createdAt } }))
      : [],
    readingStatuses: parts.statuses
      ? library.readingStatuses.map(({ rkey, value }) => {
          const { work, isbn, status, startedAt, finishedAt, updatedAt } = value;
          return { rkey, value: withRating(withEarlierReads({ work, isbn, status, startedAt, finishedAt, updatedAt }, earlierReadsOf(value)), ratingOf(value)) };
        })
      : [],
    follows: parts.follows
      ? library.follows
          // A Dropped Series is no Followed Series: its record only stops the app from following it again.
          .filter(({ value }) => value.status === 'following')
          .map(({ rkey, value: { series, anchorIsbn, status, updatedAt } }) => ({ rkey, value: { series, anchorIsbn, status, updatedAt } }))
      : [],
    loans: parts.loans
      ? library.loans.map(({ rkey, value: { copy, lentAt, returnedAt, createdAt } }) => ({ rkey, value: { copy, borrower: '', lentAt, returnedAt, createdAt } }))
      : [],
    toBuy: parts.toBuy ? library.toBuy.map(({ rkey, value: { isbn, createdAt } }) => ({ rkey, value: { isbn, createdAt } })) : [],
  };
}
