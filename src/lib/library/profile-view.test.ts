import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Editions, Library } from './model';
import { profileView, seriesTiles } from './profile-view';
import { withoutHidden } from './hidden';
import { allPartsOff, type Parts } from './visible';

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
const partsOn = (...on: (keyof Parts)[]): Parts => ({ ...allPartsOff, ...Object.fromEntries(on.map((name) => [name, true])) });
const view = (...on: (keyof Parts)[]) => profileView(library, partsOn(...on), editions, 'en', new Date('2026-12-01T12:00:00Z'));
const onePiece56 = { title: 'One Piece', series: 'One Piece', volume: '56', volumes: [56], volumeTitle: null, cover: null };
// A Library of Copies only: each book is `[ISBN, title, Series, Volume number]`.
const shelf = (...books: [string, string, string | null, number | null][]) => ({
  library: { ...library, readingStatuses: [], loans: [], copies: books.map(([each]) => ({ rkey: each, value: { isbn: each, works: [`work:${each}`], createdAt: at } })) },
  editions: new Map(books.map(([each, title, series, volume]) => [each, { ...edition, isbn: each, title, work: { id: `work:${each}`, title }, series: series === null ? null : { id: series, title: series, sameAs: [] }, volume }])),
});

describe('the Profile page content', () => {
  test('a part that is off is absent', () => {
    expect(view()).toEqual({});
  });

  test('Owned books and Loans carry their dates and no borrower', () => {
    const { owned, loans } = view('owned', 'loans');

    expect(owned).toEqual([{ ...onePiece56, acquiredAt: 'Mar 10, 2026' }]);
    expect(loans).toEqual([{ ...onePiece56, lentAt: 'Mar 10, 2026', returnedAt: undefined }]);
    expect(JSON.stringify(view('owned', 'loans'))).not.toContain('Marie');
  });

  test('Reading Statuses show paused as it is, and a status this app does not know as reading', () => {
    const paused = { work: 'wd:Q1', isbn, startedAt: at, updatedAt: at };
    const records: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...paused, status: 'paused' } }, { rkey: 'wd:Q2', value: { ...paused, work: 'wd:Q2', status: 'lent' as 'read' } }] };

    expect(profileView(records, partsOn('statuses'), editions, 'en', new Date()).statuses?.map(({ status }) => status)).toEqual(['paused', 'reading']);
  });

  test('Reading Statuses list their earlier reads with their days, and Statistics count them (ATO-235)', () => {
    const reread: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, earlierReads: [{ finishedAt: '2024-05-02T00:00:00.000Z' }, {}] } }] };
    const shown = profileView(reread, partsOn('statuses', 'statistics'), editions, 'en', new Date('2026-12-01T12:00:00Z'));

    expect(shown.statuses?.[0].earlierReads).toEqual([
      { startedAt: undefined, finishedAt: 'May 2, 2024' },
      { startedAt: undefined, finishedAt: undefined },
    ]);
    expect(shown.statistics?.read).toBe(3);
  });

  test('Reading Statuses show the rating of each Work, none when it has none (ATO-234)', () => {
    const rated: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, rating: 7 } }] };

    expect(profileView(rated, partsOn('statuses'), editions, 'en', new Date()).statuses?.[0].rating).toBe(7);
    expect(view('statuses').statuses?.[0].rating).toBeUndefined();
  });

  test('Statistics count the whole Library, whatever the other parts (ATO-244)', () => {
    const alone = view('statistics');

    expect(alone.statistics).toMatchObject({ read: 1, ownedCopies: 1, lentNow: 1 });
    expect(alone.statistics).toEqual(view('statistics', 'owned', 'statuses', 'loans').statistics);
    expect(Object.keys(alone)).toEqual(['statistics']);
  });

  // ATO-239: the average and the bars of the ratings show only on the reader's own Statistics.
  test('Statistics keep their six numbers: no rating, even with the ratings part on', () => {
    const rated: Library = { ...library, readingStatuses: [{ rkey: 'wd:Q1', value: { ...library.readingStatuses[0].value, rating: 7 } }] };
    const shown = profileView(rated, partsOn('statistics', 'statuses'), editions, 'en', new Date('2026-12-01T12:00:00Z'));

    expect(Object.keys(shown.statistics ?? {}).sort()).toEqual(['added', 'followed', 'lentNow', 'ownedCopies', 'read', 'reading']);
  });

  test('a Hidden Work is in no number', () => {
    const hidden = withoutHidden(library, { works: ['wd:Q1'], series: [], labels: [] }, [], editions);

    expect(profileView(hidden, partsOn('statistics'), editions, 'en', new Date('2026-12-01T12:00:00Z')).statistics).toMatchObject({ read: 0, ownedCopies: 0, lentNow: 0 });
  });

  test('a Loan of a Copy the page does not show has no title', () => {
    expect(view('loans').loans).toMatchObject([{ title: undefined, cover: null }]);
  });

  test('an omnibus gives all its Volumes; a number typed on a Copy shows only with Owned books on (ATO-241)', () => {
    const omnibus: Editions = new Map([[isbn, { ...edition, volumes: [1, 2, 3], volume: 1 }]]);
    const typed: Library = {
      ...library,
      copies: [{ rkey: 'c1', value: { isbn, works: ['wd:Q1'], details: { title: 'Fanzine', volume: '2' }, createdAt: at } }],
    };

    expect(profileView(library, partsOn('owned'), omnibus, 'en', new Date()).owned?.[0].volumes).toEqual([1, 2, 3]);
    expect(profileView(typed, partsOn('owned'), new Map(), 'en', new Date()).owned).toMatchObject([{ title: 'Fanzine', volume: '2', volumes: [] }]);
    expect(profileView(typed, partsOn('statuses'), new Map(), 'en', new Date()).statuses).toMatchObject([{ title: `ISBN ${isbn}`, volume: null, volumes: [] }]);
  });

  test('Followed Series list no Dropped Series, as many as Statistics count (ATO-240)', () => {
    const follow = { series: 'wd:S1', anchorIsbn: isbn, status: 'following' as const, updatedAt: at };
    const records: Library = { ...library, follows: [{ rkey: 'wd:S1', value: follow }, { rkey: 'wd:S2', value: { ...follow, series: 'wd:S2', status: 'dropped' } }] };
    const shown = profileView(records, partsOn('follows', 'statistics'), editions, 'en', new Date());

    expect(shown.follows?.map(({ title }) => title)).toEqual(['One Piece']);
    expect(shown.statistics?.followed).toBe(1);
  });

  test('a list goes by Series, then Volume number, then title', () => {
    const { library: books, editions: known } = shelf(
      ['9780000000010', 'One Piece', 'One Piece', 10],
      ['9780000000002', 'Élise', null, null],
      ['9780000000003', 'One Piece', 'One Piece', 2],
      ['9780000000004', 'Akira', 'Akira', 1],
      ['9780000000005', 'Zadig', null, null],
    );

    expect(profileView(books, partsOn('owned'), known, 'fr', new Date()).owned?.map(({ title, volume }) => [title, volume])).toEqual([
      ['Akira', '1'],
      ['Élise', null],
      ['One Piece', '2'],
      ['One Piece', '10'],
      ['Zadig', null],
    ]);
  });

  test('a cover is the one the Catalog stores, by its path on this server', () => {
    const stored: Editions = new Map([[isbn, { ...edition, cover: 'https://covers.example/56.jpg' }]]);

    expect(profileView(library, partsOn('owned'), stored, 'en', new Date()).owned?.[0].cover).toBe(`/api/catalog/editions/${isbn}/cover`);
  });

  test('the Volumes of a Series are one tile; a Series with one book stays a book', () => {
    const { library: books, editions: known } = shelf(['9780000000001', 'One Piece', 'One Piece', 1], ['9780000000002', 'One Piece', 'One Piece', 2], ['9780000000003', 'Akira', 'Akira', 1]);
    const tiles = seriesTiles(profileView(books, partsOn('owned'), known, 'en', new Date()).owned!);

    expect(tiles.map((tile) => ('count' in tile ? [tile.series, tile.count] : tile.title))).toEqual(['Akira', ['One Piece', 2]]);
  });
});
