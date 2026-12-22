import { describe, expect, test } from 'vitest';
import type { Library } from './model';
import { noMarks, withoutHidden } from './hidden';
import { allPartsOff, visibleLibrary, type Parts } from './visible';

const at = '2026-11-01T00:00:00.000Z';
const library: Library = {
  copies: [{ rkey: 'c1', value: { isbn: '9782723478991', works: ['wd:Q1'], acquiredAt: at, createdAt: at } }],
  readingStatuses: [{ rkey: 'wd:Q1', value: { work: 'wd:Q1', isbn: '9782723478991', status: 'read', startedAt: at, finishedAt: at, updatedAt: at } }],
  follows: [{ rkey: 'f1', value: { series: 'wd:S1', anchorIsbn: '9782723478991', status: 'following', updatedAt: at, dismissed: ['9780000000002'], otherEditions: ['9780000000019'] } }],
  loans: [{ rkey: 'l1', value: { copy: 'c1', borrower: 'Marie Curie', lentAt: at, returnedAt: at, createdAt: at } }],
  toBuy: [{ rkey: '9782723479004', value: { isbn: '9782723479004', createdAt: at } }],
};
const on = (...names: (keyof Parts)[]): Parts => ({ ...allPartsOff, ...Object.fromEntries(names.map((name) => [name, true])) });

describe('the records a visitor may see', () => {
  test('every part is off by default: no record at all', () => {
    expect(visibleLibrary(library, allPartsOff)).toEqual({ copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [] });
  });

  test('each part gives its records only when it is on', () => {
    expect(visibleLibrary(library, on('owned')).copies).toHaveLength(1);
    expect(visibleLibrary(library, on('owned')).readingStatuses).toHaveLength(0);
    expect(visibleLibrary(library, on('statuses')).readingStatuses).toHaveLength(1);
    expect(visibleLibrary(library, on('statuses')).copies).toHaveLength(0);
    expect(visibleLibrary(library, on('toBuy')).toBuy).toHaveLength(1);
    expect(visibleLibrary(library, on('follows')).follows).toHaveLength(1);
    expect(visibleLibrary(library, on('loans')).loans).toHaveLength(1);
  });

  test('a Loan never carries its borrower, and keeps its dates', () => {
    const [loan] = visibleLibrary(library, on('loans')).loans;

    expect(loan.value).toEqual({ copy: 'c1', borrower: '', lentAt: at, returnedAt: at, createdAt: at });
    expect(JSON.stringify(visibleLibrary(library, on('loans')))).not.toContain('Marie');
  });

  test('earlier reads go through with their days only (ATO-235)', () => {
    const extra = { finishedAt: at, note: 'secret' } as { finishedAt: string };
    const reread: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, earlierReads: [extra, {}] } }] };

    expect(visibleLibrary(reread, on('statuses')).readingStatuses[0].value.earlierReads).toStrictEqual([{ finishedAt: at }, {}]);
    expect(JSON.stringify(visibleLibrary(reread, on('statuses')))).not.toContain('secret');
    expect('earlierReads' in visibleLibrary(library, on('statuses')).readingStatuses[0].value).toBe(false);
  });

  test('the rating goes with the Reading Statuses part only, and never for a Hidden Work (ATO-234)', () => {
    const rated: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, rating: 7 } }] };
    const hidden = withoutHidden(rated, { ...noMarks, works: ['wd:Q1'] }, [], new Map());

    expect(visibleLibrary(rated, on('statuses')).readingStatuses[0].value.rating).toBe(7);
    expect(JSON.stringify(visibleLibrary(rated, on('owned', 'toBuy', 'loans', 'follows', 'statistics')))).not.toContain('rating');
    expect(JSON.stringify(visibleLibrary(hidden, on('statuses')))).not.toContain('rating');
    expect('rating' in visibleLibrary(library, on('statuses')).readingStatuses[0].value).toBe(false);
  });

  test('a Dropped Series does not show (ATO-240)', () => {
    const dropped = { rkey: 'f2', value: { ...library.follows[0].value, series: 'wd:S2', status: 'dropped' as const } };

    expect(visibleLibrary({ ...library, follows: [...library.follows, dropped] }, on('follows')).follows.map(({ rkey }) => rkey)).toEqual(['f1']);
  });

  test('a Follow keeps no private mark', () => {
    expect(JSON.stringify(visibleLibrary(library, on('follows')))).not.toContain('dismissed');
    expect(JSON.stringify(visibleLibrary(library, on('follows')))).not.toContain('otherEditions');
  });
});
