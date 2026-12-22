// Statistics (ADR 0019): every number of the screen, of the Home card and of
// the share picture, from the Library, the Editions the device knows and the
// Labels. "Today" is an input: no test reads the clock.
import { describe, expect, test } from 'vitest';
import type { Edition, Series } from '../catalog/catalog';
import type { Copy } from './copy';
import type { Label } from './label';
import type { Loan } from './loan';
import type { Library } from './model';
import type { ReadingStatus, Status } from './reading-status';
import type { Saved } from './records';
import { allBooks, browse, libraryBooks } from './browse';
import { goalProgress, periodYear, statistics, type StatsInput } from './stats';

// 18 November 2026 on the reader's device.
const today = new Date(2026, 10, 18, 9, 30);
const day = (date: string) => `${date}T00:00:00.000Z`;

let next = 0;
const edition = (title: string, more: Partial<Edition> = {}): Edition => {
  next += 1;
  const isbn = `978000000${String(next).padStart(4, '0')}`;
  return {
    isbn,
    title,
    volumeTitle: null,
    authors: [],
    publisher: null,
    language: null,
    format: null,
    cover: null,
    work: { id: `wd:Q${next}`, title },
    series: null,
    volumes: [],
    volume: null,
    sources: ['BnF'],
    fetchedAt: '2026-01-01T00:00:00.000Z',
    ...more,
  };
};

const series = (id: string, title: string): Series => ({ id, title, sameAs: [] });
const copy = (books: Edition[], more: Partial<Copy> = {}): Saved<Copy> => ({
  rkey: `copy-${books.map(({ isbn }) => isbn).join('-')}`,
  value: { isbn: books[0].isbn, works: books.map(({ work }) => work.id), createdAt: '2026-11-01T10:00:00.000Z', ...more },
});
const status = (book: Edition, chosen: Status, days: Partial<ReadingStatus> = {}): Saved<ReadingStatus> => ({
  rkey: book.work.id,
  value: { work: book.work.id, isbn: book.isbn, status: chosen, updatedAt: '2026-11-01T10:00:00.000Z', ...days },
});
const read = (book: Edition, finishedAt?: string) => status(book, 'read', finishedAt ? { finishedAt: day(finishedAt) } : {});
const label = (rkey: string, name: string, works: Edition[], series?: string[]): Saved<Label> => ({
  rkey,
  value: { name, works: works.map(({ work }) => work.id), ...(series && { series }), createdAt: '2026-01-01T00:00:00.000Z' },
});

function stats(parts: Partial<Library>, books: Edition[] = [], more: Partial<Omit<StatsInput, 'library' | 'editions'>> = {}) {
  const library: Library = { copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [], ...parts };
  return statistics({
    library,
    editions: new Map(books.map((each) => [each.isbn, each])),
    labels: [],
    query: { period: 2026, label: null, ownedOnly: false },
    language: 'fr',
    today,
    ...more,
  });
}

describe('an empty Library', () => {
  test('every number is zero, no year is offered, and the default period is All time', () => {
    const found = stats({});

    expect(found).toMatchObject({ read: 0, added: 0, reading: 0, ownedUnread: 0, years: [], defaultPeriod: 'all', undated: { reads: 0, copies: 0 } });
    expect(found.loans).toEqual({ lentNow: 0, started: 0, averageDays: null });
    expect(found.columns.groups.every((group) => group.read === 0 && group.added === 0)).toBe(true);
    expect(found.mostRead.series).toEqual({ rows: [], outside: 0 });
  });
});

describe('read: a read counts in the year and the month of its finish day', () => {
  const lastDay = edition('Dune');
  const firstDay = edition('Fondation');
  const library = { readingStatuses: [read(lastDay, '2025-12-31'), read(firstDay, '2026-01-01')] };

  test('a read finished on 31 December counts in that year, one finished on 1 January in the next', () => {
    expect(stats(library, [lastDay, firstDay], { query: { period: 2025, label: null, ownedOnly: false } }).read).toBe(1);
    expect(stats(library, [lastDay, firstDay], { query: { period: 2026, label: null, ownedOnly: false } }).read).toBe(1);
    expect(stats(library, [lastDay, firstDay], { query: { period: 'all', label: null, ownedOnly: false } }).read).toBe(2);
  });

  test('the columns of a year are its twelve months, and each read sits in the month of its finish day', () => {
    const in2025 = stats(library, [lastDay, firstDay], { query: { period: 2025, label: null, ownedOnly: false } }).columns;
    const in2026 = stats(library, [lastDay, firstDay], { query: { period: 2026, label: null, ownedOnly: false } }).columns;

    expect(in2025.scale).toBe('month');
    expect(in2025.groups.map(({ at }) => at)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
    expect(in2025.groups.map(({ read }) => read)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(in2026.groups.map(({ read }) => read)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('reads with no date', () => {
  const dated = edition('Dune');
  const bulk = edition('One Piece 1');
  const markedBack = edition('Fondation');
  const library = {
    readingStatuses: [
      read(dated, '2026-03-14'),
      read(bulk),
      // A bulk mark back to unread keeps the days: only a Work read now counts.
      status(markedBack, 'unread', { startedAt: day('2025-02-01'), finishedAt: day('2025-02-10') }),
    ],
  };
  const books = [dated, bulk, markedBack];

  test('a read with no finish day counts in All time and in "with no date", never in a year or a column', () => {
    const year = stats(library, books);
    const allTime = stats(library, books, { query: { period: 'all', label: null, ownedOnly: false } });

    expect([year.read, allTime.read]).toEqual([1, 2]);
    expect([year.undated.reads, allTime.undated.reads]).toEqual([1, 1]);
    expect(year.columns.groups.reduce((sum, group) => sum + group.read, 0)).toBe(1);
    expect(allTime.columns.groups.reduce((sum, group) => sum + group.read, 0)).toBe(1);
  });

  test('a finish day on a Work that is not read now counts nowhere, and offers no year', () => {
    const found = stats(library, books, { query: { period: 2025, label: null, ownedOnly: false } });

    expect([found.read, found.years]).toEqual([0, [2026]]);
  });
});

describe('with no date: books, as the "No date" filter of the Library counts them (ATO-144)', () => {
  const both = edition('One Piece 1');
  const tome1 = edition('Lanfeust 1');
  const tome2 = edition('Lanfeust 2');
  const twice = edition('Dune');
  const fine = edition('Fondation');
  const books = [both, tome1, tome2, twice, fine];
  const library = {
    copies: [
      // Read with no finish day and a Copy with no day: one book, counted with the reads.
      copy([both]),
      // An omnibus with no day: two books.
      copy([tome1, tome2]),
      // Two Copies with no day of one Work: one book.
      copy([twice]),
      { ...copy([twice]), rkey: 'second' },
      copy([fine], { acquiredAt: day('2026-02-01') }),
    ],
    readingStatuses: [read(both), read(fine, '2026-03-01')],
  };

  test('a book counts once: with the reads when its read has no day, else with the Copies', () => {
    expect(stats(library, books).undated).toEqual({ reads: 1, copies: 3 });
  });

  test('the foot line adds up to the count of the "No date" filter, under the same Label and "owned only"', () => {
    const labels = [label('3lbsf', 'SF', [both, tome1])];
    const editions = new Map(books.map((each) => [each.isbn, each]));
    const full = { follows: [], loans: [], toBuy: [], ...library };
    for (const query of [{ label: null, ownedOnly: false }, { label: '3lbsf', ownedOnly: true }]) {
      const { undated } = stats(library, books, { labels, query: { period: 'all', ...query } });
      const filter = browse(libraryBooks(full, editions, labels), labels, { ...allBooks, label: query.label, owned: query.ownedOnly || null }, 'fr').undated;
      expect(undated.reads + undated.copies).toBe(filter);
    }
  });
});

describe('added: a Copy counts by the day the reader got it', () => {
  const tome1 = edition('Lanfeust 1', { volumes: [1, 2] });
  const tome2 = edition('Lanfeust 2');
  const dune = edition('Dune');
  const fondation = edition('Fondation');
  const books = [tome1, tome2, dune, fondation];
  const library = {
    copies: [
      // An omnibus: one Copy, two Works.
      copy([tome1, tome2], { acquiredAt: day('2026-01-01') }),
      copy([dune], { acquiredAt: day('2025-12-31') }),
      // Series Onboarding: got before, no day.
      copy([fondation]),
    ],
  };

  test('an omnibus Copy counts once in "added", and each of its Works once in the Library', () => {
    const found = stats(library, books);

    expect(found.added).toBe(1);
    expect(found.columns.groups.map(({ added }) => added)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(found.libraryToday).toEqual([
      { status: 'unread', count: 4 },
      { status: 'reading', count: 0 },
      { status: 'paused', count: 0 },
      { status: 'read', count: 0 },
      { status: 'abandoned', count: 0 },
    ]);
  });

  test('a Copy got on 31 December counts in that year, and a Copy with no day in All time and in "with no date"', () => {
    const in2025 = stats(library, books, { query: { period: 2025, label: null, ownedOnly: false } });
    const allTime = stats(library, books, { query: { period: 'all', label: null, ownedOnly: false } });

    expect([in2025.added, allTime.added]).toEqual([1, 3]);
    expect([in2025.undated.copies, allTime.undated.copies]).toEqual([1, 1]);
    expect(allTime.columns.groups).toEqual([
      { at: '2025', read: 0, added: 1 },
      { at: '2026', read: 0, added: 1 },
    ]);
  });

  test('the Copies added list each dated Copy of the period once, the latest day first; a Copy with no day is not listed', () => {
    const allTime = stats(library, books, { query: { period: 'all', label: null, ownedOnly: false } });
    const in2025 = stats(library, books, { query: { period: 2025, label: null, ownedOnly: false } });

    expect(allTime.addedCopies.map(({ title, day }) => `${title} ${day.slice(0, 10)}`)).toEqual(['Lanfeust 1 2026-01-01', 'Dune 2025-12-31']);
    expect(in2025.addedCopies.map(({ work }) => work)).toEqual([dune.work.id]);
  });
});

describe('the state of today and the filters', () => {
  const onePieceSeries = series('wd:Q673', 'One Piece');
  const op1 = edition('One Piece 1', { series: onePieceSeries, volume: 1, volumes: [1] });
  const op2 = edition('One Piece 2', { series: onePieceSeries, volume: 2, volumes: [2] });
  const dune = edition('Dune');
  const borrowed = edition('Fondation');
  const books = [op1, op2, dune, borrowed];
  const library = {
    copies: [copy([op1], { acquiredAt: day('2026-04-01') }), copy([op2], { acquiredAt: day('2024-04-01') }), copy([dune], { acquiredAt: day('2026-05-01') })],
    readingStatuses: [
      status(op1, 'reading', { startedAt: day('2026-04-02') }),
      read(dune, '2026-06-01'),
      // Read and not owned: a book borrowed from a friend.
      read(borrowed, '2026-07-01'),
    ],
  };
  // A Label on a Series: every Work of the Series carries it.
  const manga = label('3lbma', 'Manga', [], [onePieceSeries.id]);
  const sciFi = label('3lbsf', 'SF', [dune, borrowed]);
  const query = (more: Partial<StatsInput['query']>) => ({ query: { period: 2026 as const, label: null, ownedOnly: false, ...more }, labels: [manga, sciFi] });

  test('Reading and Owned-Unread are the state of today, whatever the period', () => {
    const in2026 = stats(library, books, query({}));
    const in2020 = stats(library, books, query({ period: 2020 }));

    expect([in2026.reading, in2026.ownedUnread]).toEqual([1, 1]);
    expect([in2020.reading, in2020.ownedUnread, in2020.libraryToday]).toEqual([in2026.reading, in2026.ownedUnread, in2026.libraryToday]);
  });

  test('a Label on a Series keeps every Volume of the Series, and its Copies only', () => {
    const found = stats(library, books, query({ label: '3lbma' }));

    expect(found).toMatchObject({ read: 0, added: 1, reading: 1, ownedUnread: 1 });
    expect(found.libraryToday.map(({ count }) => count)).toEqual([1, 1, 0, 0, 0]);
  });

  test('a paused book is not read and not being read, and counts in no month', () => {
    const paused = { ...library, readingStatuses: [status(op1, 'paused', { startedAt: day('2026-04-02') })] };
    const found = stats(paused, books, query({}));

    expect([found.read, found.reading, found.columns.groups.reduce((sum, { read }) => sum + read, 0)]).toEqual([0, 0, 0]);
    expect(found.libraryToday.find(({ status }) => status === 'paused')?.count).toBe(1);
  });

  test('a Label on Works keeps those Works', () => {
    expect(stats(library, books, query({ label: '3lbsf' }))).toMatchObject({ read: 2, added: 1, reading: 0, ownedUnread: 0 });
  });

  test('"owned only" leaves out a Work read and not owned', () => {
    expect(stats(library, books, query({})).read).toBe(2);
    expect(stats(library, books, query({ ownedOnly: true })).read).toBe(1);
    expect(stats(library, books, query({ ownedOnly: true })).libraryToday.map(({ count }) => count)).toEqual([1, 1, 0, 1, 0]);
  });

  test('a Label deleted since (on another device) filters nothing', () => {
    expect(stats(library, books, query({ label: '3lbgone' })).read).toBe(2);
  });

  test('the line under "Your Library today": the Copies owned, their Series, and the Works read and not owned, whatever the period', () => {
    expect(stats(library, books, query({ period: 2020 })).owned).toEqual({ copies: 3, series: 1, readNotOwned: 1 });
    expect(stats(library, books, query({ label: '3lbsf' })).owned).toEqual({ copies: 1, series: 0, readNotOwned: 1 });
    expect(stats(library, books, query({ ownedOnly: true })).owned.readNotOwned).toBe(0);
  });
});

describe('Most read', () => {
  const inSeries = (title: string) => edition(`${title} 1`, { series: series(`wd:Q9${next}`, title) });

  test('six Series, the most read first, ties in the text order of the language, and the reads in no Series', () => {
    const asterixSeries = series('wd:Q1', 'Astérix');
    const asterix = [1, 2, 3].map((volume) => edition(`Astérix ${volume}`, { series: asterixSeries }));
    // In French, "Élan" comes after "Blake"; in code points it would come after "Zorro" and cut Zorro off.
    const ties = ['Zorro', 'Élan', 'Blake', 'Akira', 'Monster', 'Naruto'].map((title) => inSeries(title));
    const alone = edition('Dune');
    const books = [...asterix, ...ties, alone];
    const found = stats({ readingStatuses: books.map((book) => read(book, '2026-03-01')) }, books);

    expect(found.mostRead.series).toEqual({
      rows: [
        { name: 'Astérix', value: 3 },
        { name: 'Akira', value: 1 },
        { name: 'Blake', value: 1 },
        { name: 'Élan', value: 1 },
        { name: 'Monster', value: 1 },
        { name: 'Naruto', value: 1 },
      ],
      outside: 1,
    });
  });

  test('a year ranks the reads finished in it; All time ranks every read, those with no date too', () => {
    const before = inSeries('Akira');
    const now = inSeries('Blake');
    const bulk = inSeries('Monster');
    const library = { readingStatuses: [read(before, '2025-12-31'), read(now, '2026-01-01'), read(bulk)] };

    expect(stats(library, [before, now, bulk]).mostRead.series.rows.map(({ name }) => name)).toEqual(['Blake']);
    expect(stats(library, [before, now, bulk], { query: { period: 'all', label: null, ownedOnly: false } }).mostRead.series.rows.map(({ name }) => name)).toEqual([
      'Akira',
      'Blake',
      'Monster',
    ]);
  });

  test('a Work by two authors counts for each; a Work with no author counts outside', () => {
    const goodOmens = edition('Good Omens', { authors: ['Terry Pratchett', 'Neil Gaiman'] });
    const discworld = edition('Mort', { authors: ['Terry Pratchett'] });
    const anonymous = edition('Beowulf');
    const books = [goodOmens, discworld, anonymous];

    expect(stats({ readingStatuses: books.map((book) => read(book, '2026-03-01')) }, books).mostRead.authors).toEqual({
      rows: [
        { name: 'Terry Pratchett', value: 2 },
        { name: 'Neil Gaiman', value: 1 },
      ],
      outside: 1,
    });
  });

  test('Labels count by name, a Label on a Series too; a read with no Label counts outside', () => {
    const seriesOf = series('wd:Q673', 'One Piece');
    const op1 = edition('One Piece 1', { series: seriesOf });
    const dune = edition('Dune');
    const plain = edition('Mort');
    const labels = [label('3lbma', 'Manga', [], [seriesOf.id]), label('3lbfa', 'Favoris', [op1, dune])];
    const books = [op1, dune, plain];

    expect(stats({ readingStatuses: books.map((book) => read(book, '2026-03-01')) }, books, { labels }).mostRead.labels).toEqual({
      rows: [
        { name: 'Favoris', value: 2 },
        { name: 'Manga', value: 1 },
      ],
      outside: 1,
    });
  });

  test('publishers come from the Catalog; a Work the Catalog does not know counts outside, and its typed details give its Series and authors', () => {
    const known = edition('Dune', { publisher: 'Pocket', authors: ['Frank Herbert'] });
    const unknown = edition('Le Petit Prince');
    const typed = copy([unknown], { details: { title: 'Le Petit Prince', authors: ['Antoine de Saint-Exupéry'], series: 'Folio Junior' } });
    // The device knows the Edition of "Dune" only.
    const found = stats({ copies: [typed], readingStatuses: [read(known, '2026-03-01'), read(unknown, '2026-04-01')] }, [known]);

    expect(found.mostRead.publishers).toEqual({ rows: [{ name: 'Pocket', value: 1 }], outside: 1 });
    expect(found.mostRead.series).toEqual({ rows: [{ name: 'Folio Junior', value: 1 }], outside: 1 });
    expect(found.mostRead.authors.rows).toEqual([
      { name: 'Antoine de Saint-Exupéry', value: 1 },
      { name: 'Frank Herbert', value: 1 },
    ]);
  });
});

describe('Loans', () => {
  const dune = edition('Dune');
  const fondation = edition('Fondation');
  const mort = edition('Mort');
  const books = [dune, fondation, mort];
  // A Loan holds the moment of the tap (lend, model.ts): its day is the day on the device.
  const at = (...parts: [number, number, number, number]) => new Date(...parts).toISOString();
  const loan = (rkey: string, of: Edition, lentAt: string, returnedAt?: string): Saved<Loan> => ({
    rkey,
    value: { copy: `copy-${of.isbn}`, borrower: 'Léa', lentAt, ...(returnedAt && { returnedAt }), createdAt: lentAt },
  });
  const library = {
    copies: [copy([dune]), copy([fondation]), copy([mort])],
    loans: [
      // 11 days.
      loan('l1', dune, at(2026, 2, 1, 10), at(2026, 2, 12, 18)),
      // Lent late on 31 December, back on 5 January: 5 days, returned in 2026.
      loan('l2', fondation, at(2025, 11, 31, 23), at(2026, 0, 5, 9)),
      // Open: lent now.
      loan('l3', mort, at(2026, 10, 1, 10)),
      // A Loan of a Copy removed since counts nowhere.
      { rkey: 'l4', value: { copy: 'copy-gone', borrower: 'Léa', lentAt: at(2026, 5, 1, 10), createdAt: at(2026, 5, 1, 10) } },
    ],
  };

  test('lent now, the Loans that started in the period, and the average days of the Loans returned in it', () => {
    expect(stats(library, books).loans).toEqual({ lentNow: 1, started: 2, averageDays: 8 });
    expect(stats(library, books, { query: { period: 2025, label: null, ownedOnly: false } }).loans).toEqual({ lentNow: 1, started: 1, averageDays: null });
    expect(stats(library, books, { query: { period: 'all', label: null, ownedOnly: false } }).loans).toEqual({ lentNow: 1, started: 3, averageDays: 8 });
  });

  test('a Copy with two open Loans (one from each device) is lent once', () => {
    const twice = { ...library, loans: [...library.loans, loan('l5', mort, at(2026, 10, 2, 10))] };

    expect(stats(twice, books).loans.lentNow).toBe(1);
  });

  test('a Label keeps the Loans of its Copies only', () => {
    const labels = [label('3lbsf', 'SF', [fondation, mort])];

    expect(stats(library, books, { labels, query: { period: 2026, label: '3lbsf', ownedOnly: false } }).loans).toEqual({ lentNow: 1, started: 1, averageDays: 5 });
  });
});

describe('the years offered and the default period', () => {
  const dune = edition('Dune');
  const fondation = edition('Fondation');

  test('the years with a finish day or an acquisition day, the latest first; the current year is the default when it has one', () => {
    const found = stats({ readingStatuses: [read(dune, '2024-05-01')], copies: [copy([fondation], { acquiredAt: day('2026-02-02') })] }, [dune, fondation]);

    expect([found.years, found.defaultPeriod]).toEqual([[2026, 2024], 2026]);
  });

  test('with no day in the current year, the default period is All time', () => {
    const found = stats({ readingStatuses: [read(dune, '2024-05-01')] }, [dune]);

    expect([found.years, found.defaultPeriod]).toEqual([[2024], 'all']);
  });

  test('the years offered are those of the whole Library: a Label does not take a year away from the picker', () => {
    const sciFi = label('3lbsf', 'SF', [dune]);
    const found = stats({ readingStatuses: [read(dune, '2024-05-01'), read(fondation, '2026-02-02')] }, [dune, fondation], {
      labels: [sciFi],
      query: { period: 2024, label: '3lbsf', ownedOnly: false },
    });

    expect([found.read, found.years, found.defaultPeriod]).toEqual([1, [2026, 2024], 2026]);
  });

  test('"today" is the day on the device: 1 January in the morning is the new year', () => {
    const found = stats({ readingStatuses: [read(dune, '2027-01-01')] }, [dune], { today: new Date(2027, 0, 1, 0, 15) });

    expect(found.defaultPeriod).toBe(2027);
  });
});

describe('earlier reads: each read counts in the period of its finish day (ATO-235)', () => {
  const dune = edition('Dune', { pages: 600, authors: ['Frank Herbert'] });
  const twice = (chosen: Status, finishedAt?: string) =>
    status(dune, chosen, { ...(finishedAt && { finishedAt: day(finishedAt) }), earlierReads: [{ finishedAt: day('2025-06-01') }, { finishedAt: day('2026-02-01') }] });

  test('a Work read three times counts three reads, each in its own year and month, with its pages each time', () => {
    const found = stats({ readingStatuses: [twice('read', '2026-11-02')] }, [dune]);

    expect(found.read).toBe(2);
    expect(found.columns.groups.filter((group) => group.read > 0)).toEqual([
      { at: '2026-02', read: 1, added: 0 },
      { at: '2026-11', read: 1, added: 0 },
    ]);
    expect(found.pagesRead).toEqual({ pages: 1200, atLeast: false });
    expect(found.mostRead.authors.rows).toEqual([{ name: 'Frank Herbert', value: 2 }]);
    expect(found.years).toEqual([2026, 2025]);
    expect(stats({ readingStatuses: [twice('read', '2026-11-02')] }, [dune], { query: { period: 'all', label: null, ownedOnly: false } }).read).toBe(3);
  });

  test('the earlier reads keep their place while the reader reads the Work again', () => {
    const found = stats({ readingStatuses: [twice('reading')] }, [dune]);

    expect([found.read, found.reading]).toEqual([1, 1]);
  });

  test('an earlier read with no day counts in All time and in no year, and its pages do not count', () => {
    const library = { readingStatuses: [status(dune, 'read', { finishedAt: day('2026-03-01'), earlierReads: [{}] })] };
    const allTime = stats(library, [dune], { query: { period: 'all', label: null, ownedOnly: false } });

    expect([stats(library, [dune]).read, allTime.read]).toEqual([1, 2]);
    expect(allTime.pagesRead).toEqual({ pages: 600, atLeast: false });
  });

  test('a book whose earlier read has no finish day is with no date, once, as the "No date" filter counts it', () => {
    const library = { readingStatuses: [status(dune, 'reading', { earlierReads: [{ startedAt: day('2025-01-01') }, {}] })] };
    const editions = new Map([[dune.isbn, dune]]);

    expect(stats(library, [dune]).undated).toEqual({ reads: 1, copies: 0 });
    expect(browse(libraryBooks({ copies: [], follows: [], loans: [], toBuy: [], ...library }, editions, []), [], { ...allBooks, undated: true }, 'fr').books).toHaveLength(1);
  });
});

describe('Pages read (CORE-152)', () => {
  const dune = edition('Dune', { pages: 600 });
  const fondation = edition('Fondation', { pages: 250 });
  const noCount = edition('One Piece 1', { pages: null });
  const in2026 = { period: 2026, label: null, ownedOnly: false } as const;
  const allTime = { period: 'all', label: null, ownedOnly: false } as const;

  test('every dated read of the period has a page count: the pages read', () => {
    const library = { readingStatuses: [read(dune, '2026-03-14'), read(fondation, '2026-11-02')] };

    expect(stats(library, [dune, fondation], { query: in2026 }).pagesRead).toEqual({ pages: 850, atLeast: false });
  });

  test('a dated read of the period has no page count: at least the pages of the others', () => {
    const library = { readingStatuses: [read(dune, '2026-03-14'), read(noCount, '2026-05-01')] };

    expect(stats(library, [dune, noCount], { query: in2026 }).pagesRead).toEqual({ pages: 600, atLeast: true });
  });

  test('an Edition the Catalog does not know, or one kept on the device from before page counts, has no page count', () => {
    const unknown = edition('Lanfeust 1');
    const kept: Edition = { ...fondation, pages: undefined };
    const library = { readingStatuses: [read(dune, '2026-03-14'), read(unknown, '2026-05-01'), read(kept, '2026-06-01')] };

    expect(stats(library, [dune, kept], { query: in2026 }).pagesRead).toEqual({ pages: 600, atLeast: true });
  });

  test('reads of another year and reads with no day count in no period, All time included', () => {
    const library = { readingStatuses: [read(dune, '2025-12-31'), read(fondation, '2026-01-01'), read(noCount)] };

    expect(stats(library, [dune, fondation, noCount], { query: in2026 }).pagesRead).toEqual({ pages: 250, atLeast: false });
    expect(stats(library, [dune, fondation, noCount], { query: allTime }).pagesRead).toEqual({ pages: 850, atLeast: false });
  });

  test('no dated read of the period has a page count, but some have none: no tile', () => {
    const library = { readingStatuses: [read(dune, '2025-03-14'), read(noCount, '2026-05-01')] };

    expect(stats(library, [dune, noCount], { query: in2026 }).pagesRead).toBeNull();
  });

  test('no dated read in the period: no tile', () => {
    expect(stats({ readingStatuses: [read(dune)] }, [dune], { query: in2026 }).pagesRead).toBeNull();
    expect(stats({ readingStatuses: [read(dune)] }, [dune], { query: allTime }).pagesRead).toBeNull();
  });

  test('each Work of an omnibus counts its share of the pages', () => {
    const omnibus = edition('Lanfeust Tomes 1-2', { volumes: [1, 2], pages: 400 });
    const tome1 = edition('Lanfeust 1');
    const tome2 = edition('Lanfeust 2');
    const library = {
      copies: [copy([tome1, tome2], { isbn: omnibus.isbn })],
      readingStatuses: [read(tome1, '2026-02-01'), status(tome2, 'read', { isbn: omnibus.isbn, finishedAt: day('2026-02-03') })],
    };

    expect(stats(library, [omnibus], { query: in2026 }).pagesRead).toEqual({ pages: 400, atLeast: false });
  });

  test('a filter keeps the pages of the reads it keeps', () => {
    const library = { readingStatuses: [read(dune, '2026-03-14'), read(noCount, '2026-05-01')] };
    const labels = [label('scifi', 'SF', [dune])];

    expect(stats(library, [dune, noCount], { labels, query: { ...in2026, label: 'scifi' } }).pagesRead).toEqual({ pages: 600, atLeast: false });
  });
});

describe('periodYear', () => {
  test('a year as text, and none for All time', () => {
    expect([periodYear(2026), periodYear('all')]).toEqual(['2026', undefined]);
  });
});

describe('All time', () => {
  test('the columns are the years from the first dated read or Copy to the last, empty years included', () => {
    const old = edition('Dune');
    const recent = edition('Fondation');
    const library = { readingStatuses: [read(old, '2023-06-01'), read(recent, '2026-02-01')], copies: [copy([recent], { acquiredAt: day('2022-12-31') })] };
    const found = stats(library, [old, recent], { query: { period: 'all', label: null, ownedOnly: false } }).columns;

    expect(found.scale).toBe('year');
    expect(found.groups).toEqual([
      { at: '2022', read: 0, added: 1 },
      { at: '2023', read: 1, added: 0 },
      { at: '2024', read: 0, added: 0 },
      { at: '2025', read: 0, added: 0 },
      { at: '2026', read: 1, added: 0 },
    ]);
  });
});

describe('Series followed (the share picture)', () => {
  test('the Followed Series of today, whatever the period and the filters; a Dropped Series does not count', () => {
    const follow = (series: string, status: 'following' | 'dropped') => ({
      rkey: series,
      value: { series, anchorIsbn: '9782723478991', status, updatedAt: '2020-01-01T00:00:00.000Z' },
    });
    const follows = [follow('wd:Q1', 'following'), follow('wd:Q2', 'following'), follow('wd:Q3', 'dropped')];

    expect(stats({ follows }).followed).toBe(2);
    expect(stats({ follows }, [], { query: { period: 2019, label: 'lbnone', ownedOnly: true } }).followed).toBe(2);
  });
});

describe('Reading Goal (ATO-200)', () => {
  // 18 November is day 322 of 365: a goal of 365 books is due 322 by today.
  test('the plan line is the whole books due by today: on it, one ahead, one behind', () => {
    expect(goalProgress(365, 322, 2026, today)).toEqual({ books: 365, read: 322, reached: false, ahead: 0 });
    expect(goalProgress(365, 323, 2026, today).ahead).toBe(1);
    expect(goalProgress(365, 321, 2026, today).ahead).toBe(-1);
  });

  test('the books due are rounded down, so a fraction never puts the reader behind', () => {
    // 24 × 322 ÷ 365 = 21.2: 21 books are due.
    expect(goalProgress(24, 21, 2026, today).ahead).toBe(0);
    expect(goalProgress(24, 22, 2026, today).ahead).toBe(1);
    expect(goalProgress(24, 20, 2026, today).ahead).toBe(-1);
  });

  test('on 1 January nothing is due; on 31 December the whole goal is', () => {
    expect(goalProgress(24, 0, 2027, new Date(2027, 0, 1, 8)).ahead).toBe(0);
    expect(goalProgress(24, 23, 2026, new Date(2026, 11, 31, 23)).ahead).toBe(-1);
  });

  test('a leap year has 366 days', () => {
    // 29 February is day 60 of 366; 1 March is day 60 of 365.
    expect(goalProgress(366, 60, 2028, new Date(2028, 1, 29, 12)).ahead).toBe(0);
    expect(goalProgress(365, 60, 2026, new Date(2026, 2, 1, 12)).ahead).toBe(0);
    expect(goalProgress(366, 365, 2028, new Date(2028, 11, 31, 12)).ahead).toBe(-1);
  });

  test('a goal reached has no plan line, read past it included', () => {
    expect(goalProgress(24, 24, 2026, today)).toEqual({ books: 24, read: 24, reached: true, ahead: null });
    expect(goalProgress(24, 30, 2026, today)).toMatchObject({ reached: true, ahead: null });
  });

  test('a past year has no plan line: reached, or the count of the goal', () => {
    expect(goalProgress(24, 12, 2025, today)).toEqual({ books: 24, read: 12, reached: false, ahead: null });
    expect(goalProgress(12, 12, 2025, today).reached).toBe(true);
  });

  const dune = edition('Dune');
  const horde = edition('La Horde du Contrevent');
  const fondation = edition('Fondation');
  const books = [dune, horde, fondation];
  const reads = { readingStatuses: [read(dune, '2026-03-02'), read(horde, '2026-11-17'), read(fondation)], copies: [copy([dune])] };

  test('the goal counts the reads with a finish day in its year, the lead number of the year', () => {
    const found = stats(reads, books, { goal: 24 });

    expect(found.goal).toMatchObject({ books: 24, read: 2 });
    expect(found.goal?.read).toBe(found.read);
  });

  test('a Label and "owned only" change the count, not the goal', () => {
    const labels = [label('lb1', 'Sci-fi', [dune])];

    expect(stats(reads, books, { goal: 24, labels, query: { period: 2026, label: 'lb1', ownedOnly: false } }).goal).toMatchObject({ books: 24, read: 1 });
    expect(stats(reads, books, { goal: 24, query: { period: 2026, label: null, ownedOnly: true } }).goal).toMatchObject({ books: 24, read: 1 });
  });

  test('a book read again in the year counts again against the goal (ATO-235)', () => {
    const again = status(dune, 'read', { finishedAt: day('2026-11-02'), earlierReads: [{ finishedAt: day('2026-02-01') }, { finishedAt: day('2025-06-01') }] });

    expect(stats({ readingStatuses: [again] }, [dune], { goal: 24 }).goal).toMatchObject({ books: 24, read: 2 });
  });

  test('All time shows no goal, nor does a year with none', () => {
    expect(stats(reads, books, { goal: 24, query: { period: 'all', label: null, ownedOnly: false } }).goal).toBeNull();
    expect(stats(reads, books).goal).toBeNull();
  });
});

// ATO-239: a Work counts once in each period where the reader finished it, with its one rating.
describe('ratings', () => {
  const akira = edition('Akira');
  const berserk = edition('Berserk');
  const chobits = edition('Chobits');
  const dragonBall = edition('Dragon Ball');
  const eden = edition('Eden');
  const fruitsBasket = edition('Fruits Basket');
  const books = [akira, berserk, chobits, dragonBall, eden, fruitsBasket];
  const rated = (each: Edition, rating: number, days: Partial<ReadingStatus> = {}) => status(each, 'read', { rating, ...days });
  const shelves = {
    copies: [copy([akira])],
    readingStatuses: [
      // 4.5 stars, read in 2026.
      rated(akira, 9, { finishedAt: day('2026-03-01') }),
      // 4 stars, read in 2025 and again in 2026.
      rated(berserk, 8, { finishedAt: day('2026-04-01'), earlierReads: [{ finishedAt: day('2025-06-01') }] }),
      // Half a star, read twice in 2026.
      rated(chobits, 1, { finishedAt: day('2026-05-01'), earlierReads: [{ finishedAt: day('2026-02-01') }] }),
      // Read in 2026, no rating.
      read(dragonBall, '2026-07-01'),
      // 5 stars, read with no finish day: All time only.
      rated(eden, 10),
      // Rated, never read: no read, so not here.
      status(fruitsBasket, 'unread', { rating: 6 }),
    ],
  };
  const bars = (five: number, four: number, three: number, two: number, one: number) =>
    [five, four, three, two, one].map((count, at) => ({ stars: 5 - at, count }));
  const ratingsIn = (period: 'all' | number, ownedOnly = false) => stats(shelves, books, { query: { period, label: null, ownedOnly } }).ratings;

  test('a year: each Work finished in it once, the average in stars, one bar per whole star (4.5 is 4, a half star is 1)', () => {
    expect(ratingsIn(2026)).toEqual({ average: 3, stars: bars(0, 2, 0, 0, 1), unrated: 1 });
  });

  test('a Work read in two years counts in each', () => {
    expect(ratingsIn(2025)).toEqual({ average: 4, stars: bars(0, 1, 0, 0, 0), unrated: 0 });
  });

  test('All time: each Work read once, with the reads that have no finish day', () => {
    expect(ratingsIn('all')).toEqual({ average: 3.5, stars: bars(1, 2, 0, 0, 1), unrated: 1 });
  });

  test('"owned only" applies, as to the other numbers', () => {
    expect(ratingsIn(2026, true)).toEqual({ average: 4.5, stars: bars(0, 1, 0, 0, 0), unrated: 0 });
  });

  test('the average has one decimal', () => {
    const three = { readingStatuses: [rated(akira, 9, { finishedAt: day('2026-03-01') }), rated(berserk, 8, { finishedAt: day('2026-03-01') }), rated(chobits, 8, { finishedAt: day('2026-03-01') })] };
    // (4.5 + 4 + 4) / 3 = 4.1666…
    expect(stats(three, books).ratings.average).toBe(4.2);
  });

  test('a period with no rated Work has no average', () => {
    expect(ratingsIn(2024)).toEqual({ average: null, stars: bars(0, 0, 0, 0, 0), unrated: 0 });
  });
});
