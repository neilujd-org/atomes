import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import { giftAnswer } from './gift-check';
import { noMarks, type HiddenMarks } from './hidden';
import type { Label } from './label';
import type { Library } from './model';

const at = '2026-11-01T00:00:00.000Z';
const edition = (isbn: string, work: string, series: string | null): Edition =>
  ({ isbn, title: work, work: { id: work, title: work }, series: series ? { id: series, title: series, sameAs: [] } : null }) as Edition;

const editions = new Map([
  ['9782723478991', edition('9782723478991', 'wd:Q1', 'wd:S1')],
  ['9782723479004', edition('9782723479004', 'wd:Q1', 'wd:S1')], // another Edition of Q1
  ['9782723479011', edition('9782723479011', 'wd:Q3', null)],
  ['9782723479028', edition('9782723479028', 'wd:Q4', null)],
  ['9782723479035', edition('9782723479035', 'wd:Q5', 'wd:S2')],
]);
const empty: Library = { copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [] };
const copy = (isbn: string, work: string) => ({ rkey: `c-${isbn}`, value: { isbn, works: [work], createdAt: at } });
const marks = (hidden: Partial<HiddenMarks>): HiddenMarks => ({ ...noMarks, ...hidden });
const answer = (isbn: string, library: Library, options: { marks?: HiddenMarks; labels?: { rkey: string; value: Label }[]; computed?: string[] } = {}) =>
  giftAnswer(isbn, editions.get(isbn), library, { editions, marks: options.marks ?? noMarks, labels: options.labels ?? [], computed: new Set(options.computed) });

describe('the four answers of Gift Check', () => {
  const owned: Library = { ...empty, copies: [copy('9782723478991', 'wd:Q1')] };

  test('a Copy of this Edition: has it', () => {
    expect(answer('9782723478991', owned)).toBe('has-it');
  });

  test('a Copy of another Edition of the same Work: has another Edition', () => {
    expect(answer('9782723479004', owned)).toBe('has-another-edition');
  });

  test('on To Buy by hand: wants it', () => {
    const wanted: Library = { ...empty, toBuy: [{ rkey: '9782723479011', value: { isbn: '9782723479011', createdAt: at } }] };

    expect(answer('9782723479011', wanted)).toBe('wants-it');
  });

  test('on To Buy, computed from a Followed Series: wants it', () => {
    expect(answer('9782723479035', empty, { computed: ['9782723479035'] })).toBe('wants-it');
  });

  test('none of these: does not have it, for a book the Catalog does not know too', () => {
    expect(answer('9782723479028', owned)).toBe('does-not-have');
    expect(giftAnswer('9782723470001', undefined, owned, { editions, marks: noMarks, labels: [], computed: new Set() })).toBe('does-not-have');
  });

  test('a Copy of an Edition the Catalog does not know: has it', () => {
    const library: Library = { ...empty, copies: [copy('9782723470001', 'isbn:9782723470001')] };

    expect(giftAnswer('9782723470001', undefined, library, { editions, marks: noMarks, labels: [], computed: new Set() })).toBe('has-it');
  });

  test('has it wins over wants it', () => {
    const both: Library = { ...owned, toBuy: [{ rkey: '9782723478991', value: { isbn: '9782723478991', createdAt: at } }] };

    expect(answer('9782723478991', both)).toBe('has-it');
  });
});

describe('a Hidden Work always answers does not have it', () => {
  const owned: Library = { ...empty, copies: [copy('9782723478991', 'wd:Q1'), copy('9782723479011', 'wd:Q3')] };

  test('a Copy of a Hidden Work', () => {
    expect(answer('9782723478991', owned, { marks: marks({ works: ['wd:Q1'] }) })).toBe('does-not-have');
    expect(answer('9782723479004', owned, { marks: marks({ works: ['wd:Q1'] }) })).toBe('does-not-have');
    expect(answer('9782723479011', owned, { marks: marks({ works: ['wd:Q1'] }) })).toBe('has-it');
  });

  test('a Copy in a Hidden Series', () => {
    expect(answer('9782723478991', owned, { marks: marks({ series: ['wd:S1'] }) })).toBe('does-not-have');
  });

  test('a Copy under a Hidden Label', () => {
    const labels = [{ rkey: 'l0', value: { name: 'x', works: ['wd:Q3'], createdAt: at } }];

    expect(answer('9782723479011', owned, { marks: marks({ labels: ['l0'] }), labels })).toBe('does-not-have');
    expect(answer('9782723478991', owned, { marks: marks({ labels: ['l0'] }), labels })).toBe('has-it');
  });

  test('a Hidden Work on To Buy, by hand or computed', () => {
    const wanted: Library = { ...empty, toBuy: [{ rkey: '9782723479011', value: { isbn: '9782723479011', createdAt: at } }] };

    expect(answer('9782723479011', wanted, { marks: marks({ works: ['wd:Q3'] }) })).toBe('does-not-have');
    expect(answer('9782723479035', empty, { marks: marks({ series: ['wd:S2'] }), computed: ['9782723479035'] })).toBe('does-not-have');
  });
});
