// Gift Check (ADR 0022): what a friend learns about one Edition before buying
// it as a gift. Four answers, never the Reading Status, and a Hidden Work
// always answers `does-not-have`. Pure: the server loads the records
// (server/gift-check-api.ts).
import type { Edition } from '../catalog/catalog';
import { editionWork } from './ids';
import { withoutHidden, type HiddenMarks } from './hidden';
import type { Label } from './label';
import type { Editions, Library } from './model';
import type { Saved } from './records';

export const giftAnswers = ['has-it', 'has-another-edition', 'wants-it', 'does-not-have'] as const;
export type GiftAnswer = (typeof giftAnswers)[number];

export interface GiftSources {
  // The Catalog's Editions of the ISBNs the Hidden marks need (the Copies, To Buy, Follows).
  editions: Editions;
  marks: HiddenMarks;
  labels: Saved<Label>[];
  // The ISBNs of To Buy computed from the Followed Series (to-buy.ts `followed`).
  computed: ReadonlySet<string>;
}

// `edition`: the Catalog's Edition of `isbn`, undefined when it does not
// know it (its Work is then `isbn:<isbn>`, ADR 0010). `library`: all the
// records of the owner.
export function giftAnswer(isbn: string, edition: Edition | undefined, library: Library, { editions, marks, labels, computed }: GiftSources): GiftAnswer {
  const known = edition ? new Map([...editions, [isbn, edition]]) : editions;
  // A probe on To Buy: Hidden marks drop it when the Work, Series or Label of the Edition is Hidden.
  const probe: Library = { copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [{ rkey: isbn, value: { isbn, createdAt: '' } }] };
  if (withoutHidden(probe, marks, labels, known).toBuy.length === 0) return 'does-not-have';
  const shown = withoutHidden(library, marks, labels, known);
  const work = edition?.work.id ?? editionWork(isbn);
  if (shown.copies.some(({ value }) => value.isbn === isbn)) return 'has-it';
  if (shown.copies.some(({ value }) => value.works.includes(work))) return 'has-another-edition';
  if (computed.has(isbn) || shown.toBuy.some(({ value }) => value.isbn === isbn)) return 'wants-it';
  return 'does-not-have';
}
