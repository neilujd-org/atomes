import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Editions, Library } from './model';
import { profileView } from './profile-view';
import { allPartsOff, visibleLibrary, type Parts } from './visible';

const at = '2026-03-10T00:00:00.000Z';
const isbn = '9782723478991';
const edition: Edition = {
  isbn,
  title: 'One Piece',
  volumeTitle: null,
  authors: ['Eiichiro Oda'],
  publisher: 'Glénat',
  language: 'fr',
  format: null,
  cover: null,
  work: { id: 'wd:Q1', title: 'One Piece 56' },
  series: { id: 'wd:S1', title: 'One Piece', sameAs: [] },
  volumes: [56],
  volume: 56,
  sources: ['BnF'],
  fetchedAt: at,
};
const editions: Editions = new Map([[isbn, edition]]);
const library: Library = {
  copies: [{ rkey: 'c1', value: { isbn, works: ['wd:Q1'], acquiredAt: at, createdAt: at } }],
  readingStatuses: [{ rkey: 'wd:Q1', value: { work: 'wd:Q1', isbn, status: 'read', startedAt: at, finishedAt: at, updatedAt: at } }],
  follows: [],
  loans: [{ rkey: 'l1', value: { copy: 'c1', borrower: 'Marie Curie', lentAt: at, createdAt: at } }],
  toBuy: [],
};
const view = (...on: (keyof Parts)[]) => {
  const parts: Parts = { ...allPartsOff, ...Object.fromEntries(on.map((name) => [name, true])) };
  return profileView(visibleLibrary(library, parts), parts, editions, 'en', new Date('2026-12-01T12:00:00Z'));
};

describe('the Profile page content', () => {
  test('a part that is off is absent', () => {
    expect(view()).toEqual({});
  });

  test('Owned books and Loans carry their dates and no borrower', () => {
    const { owned, loans } = view('owned', 'loans');

    expect(owned).toEqual([{ title: 'One Piece', acquiredAt: 'Mar 10, 2026' }]);
    expect(loans).toEqual([{ title: 'One Piece', lentAt: 'Mar 10, 2026', returnedAt: undefined }]);
    expect(JSON.stringify(view('owned', 'loans'))).not.toContain('Marie');
  });

  test('Reading Statuses show paused as it is, and a status this app does not know as reading', () => {
    const paused = { work: 'wd:Q1', isbn, startedAt: at, updatedAt: at };
    const records: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...paused, status: 'paused' } }, { rkey: 'wd:Q2', value: { ...paused, work: 'wd:Q2', status: 'lent' as 'read' } }] };
    const parts: Parts = { ...allPartsOff, statuses: true };

    expect(profileView(visibleLibrary(records, parts), parts, editions, 'en', new Date()).statuses?.map(({ status }) => status)).toEqual(['paused', 'reading']);
  });

  test('Followed Series list a Followed Series and no Dropped Series, as many as Statistics count (ATO-240)', () => {
    const follow = { series: 'wd:S1', anchorIsbn: isbn, status: 'following' as const, updatedAt: at };
    const records: Library = { ...library, follows: [{ rkey: 'wd:S1', value: follow }, { rkey: 'wd:S2', value: { ...follow, series: 'wd:S2', status: 'dropped' } }] };
    const parts: Parts = { ...allPartsOff, follows: true, statistics: true };
    const shown = profileView(visibleLibrary(records, parts), parts, editions, 'en', new Date());

    expect(shown.follows).toEqual([{ title: 'One Piece' }]);
    expect(shown.statistics?.followed).toBe(1);
  });

  test('Reading Statuses list their earlier reads with their days, and Statistics count them (ATO-235)', () => {
    const reread: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, earlierReads: [{ finishedAt: '2024-05-02T00:00:00.000Z' }, {}] } }] };
    const parts: Parts = { ...allPartsOff, statuses: true, statistics: true };
    const shown = profileView(visibleLibrary(reread, parts), parts, editions, 'en', new Date('2026-12-01T12:00:00Z'));

    expect(shown.statuses?.[0].earlierReads).toEqual([
      { startedAt: undefined, finishedAt: 'May 2, 2024' },
      { startedAt: undefined, finishedAt: undefined },
    ]);
    expect(shown.statistics?.read).toBe(3);
  });

  test('Reading Statuses show the rating of each Work, none when it has none (ATO-234)', () => {
    const rated: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, rating: 7 } }] };
    const parts: Parts = { ...allPartsOff, statuses: true };

    expect(profileView(visibleLibrary(rated, parts), parts, editions, 'en', new Date()).statuses?.[0].rating).toBe(7);
    expect(view('statuses').statuses?.[0].rating).toBeUndefined();
  });

  test('Statistics count only the records of the parts that are on', () => {
    expect(view('statistics').statistics).toMatchObject({ read: 0, ownedCopies: 0, lentNow: 0 });
    expect(view('statistics', 'owned', 'statuses', 'loans').statistics).toMatchObject({ read: 1, ownedCopies: 1, lentNow: 1 });
  });
});
