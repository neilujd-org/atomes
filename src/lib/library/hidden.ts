// Hidden (glossary, ADR 0022): a Work, Series or Label that the reader keeps off
// their Profile. The marks are read when a Profile opens, never copied to each
// Work, so a Volume added after the mark is Hidden too. Pure.
import type { Edition } from '../catalog/catalog';
import { isSeries } from './ids';
import type { Label } from './label';
import type { Editions, Library } from './model';
import type { Saved } from './records';

export const hiddenKinds = ['work', 'series', 'label'] as const;
export type HiddenKind = (typeof hiddenKinds)[number];

// Work and Series by Catalog identifier; Labels by record key.
export interface HiddenMarks {
  works: string[];
  series: string[];
  labels: string[];
}

export const noMarks: HiddenMarks = { works: [], series: [], labels: [] };

// What the Library keeps of a reader's Profile: the records of no Hidden Work.
// A Loan goes with its Copy, a Follow with its Series.
export function withoutHidden(library: Library, marks: HiddenMarks, labels: Saved<Label>[], editions: Editions): Library {
  const hiddenLabels = labels.filter(({ rkey }) => marks.labels.includes(rkey)).map(({ value }) => value);
  const works = new Set([...marks.works, ...hiddenLabels.flatMap((label) => label.works)]);
  const series = [...marks.series, ...hiddenLabels.flatMap((label) => label.series ?? [])];
  const seriesHidden = (of: Edition['series'], id?: string) => series.some((hidden) => isSeries(of, hidden) || hidden === id);
  const editionHidden = (isbn: string, ...named: string[]) => {
    const edition = editions.get(isbn);
    // No Edition: the Series of the book is unknown, so it cannot be proven outside a Hidden Series. Fail closed.
    if (!edition) return series.length > 0 || [...named, `isbn:${isbn}`].some((work) => works.has(work));
    return [...named, `isbn:${isbn}`, edition.work.id].some((work) => works.has(work)) || seriesHidden(edition.series);
  };
  const hiddenCopies = new Set(library.copies.filter(({ value }) => editionHidden(value.isbn, ...value.works)).map(({ rkey }) => rkey));
  return {
    copies: library.copies.filter(({ rkey }) => !hiddenCopies.has(rkey)),
    readingStatuses: library.readingStatuses.filter(({ value }) => !editionHidden(value.isbn, value.work)),
    follows: library.follows.filter(({ value }) => !(seriesHidden(editions.get(value.anchorIsbn)?.series ?? null, value.series) || editionHidden(value.anchorIsbn))),
    loans: library.loans.filter(({ value }) => !hiddenCopies.has(value.copy)),
    toBuy: library.toBuy.filter(({ value }) => !editionHidden(value.isbn)),
  };
}
