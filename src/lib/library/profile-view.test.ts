import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Language } from '../i18n/i18n';
import type { Editions, Library } from './model';
import { profileView } from './profile-view';
import { allPartsOff, visibleLibrary, type Part, type Parts } from './visible';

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

    expect(owned).toEqual([{ title: 'One Piece', volume: 'Volume 56', acquiredAt: 'Mar 10, 2026' }]);
    expect(loans).toEqual([{ title: 'One Piece', volume: 'Volume 56', lentAt: 'Mar 10, 2026', returnedAt: undefined }]);
    expect(JSON.stringify(view('owned', 'loans'))).not.toContain('Marie');
  });

  describe('the Volume of a book (ATO-241)', () => {
    const other = '9782723479882';
    const omnibus = '9782344001943';
    const oneShot = '9782070360024';
    const typed = '9791099999078';
    const known: Editions = new Map([
      ...editions,
      [other, { ...edition, isbn: other, work: { id: 'wd:Q2', title: 'One Piece 57' }, volumes: [57], volume: 57 }],
      [omnibus, { ...edition, isbn: omnibus, work: { id: 'wd:Q3', title: 'One Piece 1-3' }, volumes: [1, 2, 3], volume: 1 }],
      [oneShot, { ...edition, isbn: oneShot, title: 'L’Étranger', work: { id: 'wd:Q4', title: 'L’Étranger' }, series: null, volumes: [], volume: null }],
    ]);
    const books = [
      { isbn, work: 'wd:Q1' },
      { isbn: other, work: 'wd:Q2' },
      { isbn: omnibus, work: 'wd:Q3' },
      { isbn: oneShot, work: 'wd:Q4' },
      { isbn: typed, work: `isbn:${typed}`, details: { title: 'Fanzine', volume: '2' } },
    ];
    const records: Library = {
      copies: books.map(({ isbn, work, details }, index) => ({ rkey: `c${index}`, value: { isbn, works: [work], details, createdAt: at } })),
      readingStatuses: books.map(({ isbn, work }) => ({ rkey: work, value: { work, isbn, status: 'read', updatedAt: at } })),
      follows: [],
      loans: books.map((_, index) => ({ rkey: `l${index}`, value: { copy: `c${index}`, borrower: 'Marie Curie', lentAt: at, createdAt: at } })),
      toBuy: books.map(({ isbn }) => ({ rkey: isbn, value: { isbn, createdAt: at } })),
    };
    const shown = (language: Language, ...on: Part[]) => {
      const parts: Parts = { ...allPartsOff, ...Object.fromEntries(on.map((name) => [name, true])) };
      return profileView(visibleLibrary(records, parts), parts, known, language, new Date());
    };
    const rows = (list: { title: string | undefined; volume: string }[] | undefined) => list?.map(({ title, volume }) => [title, volume]);

    test('two Volumes of one Series differ, an omnibus gives all its numbers, a book with no Volume gives its title only', () => {
      const { owned, statuses, loans, toBuy } = shown('en', 'owned', 'statuses', 'loans', 'toBuy');
      const fromCatalog = [
        ['One Piece', 'Volume 56'],
        ['One Piece', 'Volume 57'],
        ['One Piece', 'Volumes 1–3'],
        ['L’Étranger', ''],
      ];

      for (const list of [owned, statuses, loans]) expect(rows(list)).toEqual([...fromCatalog, ['Fanzine', 'Volume 2']]);
      expect(rows(toBuy)).toEqual([...fromCatalog, [typed, '']]);
    });

    test('in the language of the visitor', () => {
      expect(rows(shown('fr', 'toBuy').toBuy)?.slice(0, 3)).toEqual([
        ['One Piece', 'Tome 56'],
        ['One Piece', 'Tome 57'],
        ['One Piece', 'Tomes 1 à 3'],
      ]);
    });

    test('a Loan of a Copy the page does not show gives no title and no Volume', () => {
      expect(rows(shown('en', 'loans').loans)).toEqual(books.map(() => [undefined, '']));
    });

    test('a Volume typed on a Copy stays off when Owned books are off', () => {
      expect(rows(shown('en', 'statuses').statuses)?.at(-1)?.[1]).toBe('');
    });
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

  test('Statistics count only the parts that are on, and leave out the numbers of the others (ATO-242)', () => {
    expect(view('statistics').statistics).toEqual({});
    expect(view('statistics', 'statuses').statistics).toEqual({ read: 1, reading: 0 });
    expect(view('statistics', 'owned').statistics).toEqual({ added: 1, ownedCopies: 1 });
    expect(view('statistics', 'loans').statistics).toEqual({ lentNow: 1 });
    expect(view('statistics', 'owned', 'loans').statistics).toEqual({ added: 1, ownedCopies: 1, lentNow: 1 });
  });

  test('"Lent now" counts a Copy once, and no returned Loan, with Owned books off (ATO-242)', () => {
    const lent = library.loans[0].value;
    const loans = [...library.loans, { rkey: 'l2', value: lent }, { rkey: 'l3', value: { ...lent, copy: 'c2', returnedAt: at } }];
    const parts: Parts = { ...allPartsOff, loans: true, statistics: true };

    expect(profileView(visibleLibrary({ ...library, loans }, parts), parts, editions, 'en', new Date()).statistics).toEqual({ lentNow: 1 });
  });

  test('a part that is on and empty counts 0 in Statistics (ATO-242)', () => {
    const empty: Library = { copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [] };
    const parts: Parts = { owned: true, statuses: true, toBuy: true, loans: true, follows: true, statistics: true };

    expect(profileView(empty, parts, editions, 'en', new Date()).statistics).toEqual({ read: 0, added: 0, ownedCopies: 0, reading: 0, lentNow: 0, followed: 0 });
  });
});
