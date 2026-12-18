import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import { noMarks, withoutHidden, type HiddenMarks } from './hidden';
import type { Label } from './label';
import type { Library } from './model';

const at = '2026-11-01T00:00:00.000Z';
const edition = (isbn: string, work: string, series: string | null): Edition =>
  ({ isbn, title: work, work: { id: work, title: work }, series: series ? { id: series, title: series, sameAs: [`${series}-alt`] } : null }) as Edition;

const editions = new Map([
  ['9782723478991', edition('9782723478991', 'wd:Q1', 'wd:S1')],
  ['9782723479004', edition('9782723479004', 'wd:Q2', 'wd:S1')],
  ['9782723479011', edition('9782723479011', 'wd:Q3', null)],
]);
const library: Library = {
  copies: [
    { rkey: 'c1', value: { isbn: '9782723478991', works: ['wd:Q1'], createdAt: at } },
    { rkey: 'c3', value: { isbn: '9782723479011', works: ['wd:Q3'], createdAt: at } },
  ],
  readingStatuses: [{ rkey: 'wd:Q1', value: { work: 'wd:Q1', isbn: '9782723478991', status: 'read', updatedAt: at } }],
  follows: [{ rkey: 'wd:S1', value: { series: 'wd:S1', anchorIsbn: '9782723478991', status: 'following', updatedAt: at } }],
  loans: [{ rkey: 'l1', value: { copy: 'c1', borrower: '', lentAt: at, createdAt: at } }],
  toBuy: [{ rkey: '9782723479004', value: { isbn: '9782723479004', createdAt: at } }],
};
const marks = (hidden: Partial<HiddenMarks>): HiddenMarks => ({ ...noMarks, ...hidden });
const labels = (...list: Partial<Label>[]) => list.map((label, index) => ({ rkey: `l${index}`, value: { name: 'x', works: [], createdAt: at, ...label } }));

describe('what Hidden marks keep off a Profile', () => {
  test('no mark: every record stays', () => {
    expect(withoutHidden(library, noMarks, [], editions)).toEqual(library);
  });

  test('a Hidden Work drops its Copies, Reading Statuses and Loans, and nothing else', () => {
    const shown = withoutHidden(library, marks({ works: ['wd:Q1'] }), [], editions);

    expect(shown.copies.map(({ rkey }) => rkey)).toEqual(['c3']);
    expect(shown.readingStatuses).toEqual([]);
    expect(shown.loans).toEqual([]);
    expect(shown.toBuy).toHaveLength(1);
  });

  test('a Hidden Series drops each Work of the Series, Follow and To Buy item, the Work of a Volume added after the mark too', () => {
    const shown = withoutHidden(library, marks({ series: ['wd:S1'] }), [], editions);

    expect(shown.copies.map(({ rkey }) => rkey)).toEqual(['c3']);
    expect(shown.follows).toEqual([]);
    expect(shown.toBuy).toEqual([]);

    const later = { ...library, copies: [...library.copies, { rkey: 'c9', value: { isbn: '9782723479028', works: ['wd:Q9'], createdAt: at } }] };
    const withVolume = new Map([...editions, ['9782723479028', edition('9782723479028', 'wd:Q9', 'wd:S1')]]);
    expect(withoutHidden(later, marks({ series: ['wd:S1'] }), [], withVolume).copies.map(({ rkey }) => rkey)).toEqual(['c3']);
  });

  test('a Hidden Label hides each of its Works and each Work of its Series', () => {
    const byWork = withoutHidden(library, marks({ labels: ['l0'] }), labels({ works: ['wd:Q3'] }), editions);
    const bySeries = withoutHidden(library, marks({ labels: ['l0'] }), labels({ series: ['wd:S1'] }), editions);

    expect(byWork.copies.map(({ rkey }) => rkey)).toEqual(['c1']);
    expect(bySeries.copies.map(({ rkey }) => rkey)).toEqual(['c3']);
    expect(bySeries.follows).toEqual([]);
  });

  test('a record whose Edition the Catalog does not know is hidden while a Series is Hidden, and shows otherwise', () => {
    const unknown: Library = { ...library, copies: [{ rkey: 'cx', value: { isbn: '9782723479028', works: ['isbn:9782723479028'], createdAt: at } }], readingStatuses: [], follows: [], loans: [], toBuy: [] };

    expect(withoutHidden(unknown, marks({ series: ['wd:S1'] }), [], editions).copies).toEqual([]);
    expect(withoutHidden(unknown, marks({ labels: ['l0'] }), labels({ series: ['wd:S1'] }), editions).copies).toEqual([]);
    expect(withoutHidden(unknown, marks({ works: ['wd:Q1'] }), [], editions).copies).toHaveLength(1);
    expect(withoutHidden(unknown, marks({ labels: ['l0'] }), labels({ works: ['wd:Q1'] }), editions).copies).toHaveLength(1);
    expect(withoutHidden(unknown, noMarks, [], editions).copies).toHaveLength(1);
  });

  test('a Label not marked hides nothing', () => {
    expect(withoutHidden(library, noMarks, labels({ works: ['wd:Q1'] }), editions)).toEqual(library);
  });
});
