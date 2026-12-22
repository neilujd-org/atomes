import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Copy } from './copy';
import type { Loan } from './loan';
import {
  addedOn,
  bookHref,
  bookIsbns,
  bookPage,
  coverOf,
  dayCorrection,
  earlierReadChange,
  isOwned,
  languageName,
  lend,
  lineLabel,
  ownsWork,
  ratingChange,
  readAgain,
  returnLoans,
  statusChange,
  type Library,
} from './model';
import type { ReadingStatus, Status } from './reading-status';
import { ratingOf } from './reads';
import type { Saved } from './records';
import { libraryBooks } from './browse';

const onePiece56: Edition = {
  isbn: '9782723478991',
  title: 'One Piece',
  volumeTitle: 'Merci pour tout',
  authors: ['Eiichirō Oda'],
  publisher: 'Glénat',
  language: 'fre',
  format: '18 x 12 cm',
  cover: 'https://inventaire.io/img/entities/65883d822ab1b56d8f46aeb26c35d1feb9098a9b',
  work: { id: 'inv:ce9131dff9916ae2e619de81800be29a', title: 'Merci pour tout' },
  series: { id: 'wd:Q673', title: 'One Piece', sameAs: [] },
  volumes: [56],
  volume: 56,
  sources: ['BnF', 'Inventaire'],
  fetchedAt: '2026-11-05T10:00:00.000Z',
};
const work = onePiece56.work.id;

const copy = (rkey: string, change: Partial<Copy> = {}): Saved<Copy> => ({
  rkey,
  value: { isbn: onePiece56.isbn, works: [work], createdAt: '2026-11-05T10:00:00.000Z', ...change },
});

const library = (change: Partial<Library> = {}): Library => ({ copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [], ...change });
const catalog = new Map([[onePiece56.isbn, onePiece56]]);

describe('Book page', () => {
  test('a Work with a Copy and no Reading Status: Catalog details, unread, the Copy with its Edition', () => {
    expect(bookPage(work, library({ copies: [copy('3m2a')] }), catalog)).toEqual({
      work,
      isbn: onePiece56.isbn,
      title: 'One Piece',
      volumeTitle: 'Merci pour tout',
      authors: ['Eiichirō Oda'],
      series: 'One Piece',
      volume: '56',
      volumes: [56],
      // From the Atomes server, never from the source: the source would learn who looks at this book.
      cover: '/api/catalog/editions/9782723478991/cover',
      status: 'unread',
      startedAt: undefined,
      finishedAt: undefined,
      earlierReads: [],
      copies: [{ rkey: '3m2a', isbn: onePiece56.isbn, edition: 'Glénat · French · 18 x 12 cm', loan: undefined, pastLoans: [] }],
    });
  });

  test('a Volume not in the Library (a New Volume) shows from the Catalog Edition its link names: unread, no Copy', () => {
    const href = bookHref(work, onePiece56.isbn);

    expect(href).toBe(`/book?work=${encodeURIComponent(work)}&isbn=${onePiece56.isbn}`);
    expect(bookPage(work, library(), catalog, 'en', onePiece56.isbn)).toMatchObject({ work, isbn: onePiece56.isbn, title: 'One Piece', volume: '56', status: 'unread', copies: [] });
    // An ISBN of another Work, or none: not in the Library, nothing to show.
    expect(bookPage('wd:Q1', library(), catalog, 'en', onePiece56.isbn)).toBeUndefined();
    expect(bookPage(work, library(), catalog, 'en')).toBeUndefined();
  });

  test('the Reading Status and its days come from the record keyed by the Work', () => {
    const page = bookPage(
      work,
      library({ copies: [copy('3m2a')], readingStatuses: [status('read', '2026-11-20T00:00:00.000Z', '2026-11-02T00:00:00.000Z')] }),
      catalog,
    );

    expect([page?.status, page?.startedAt, page?.finishedAt]).toEqual(['read', '2026-11-02T00:00:00.000Z', '2026-11-20T00:00:00.000Z']);
  });

  test('a record saved before the start day existed still shows, with no start day', () => {
    const page = bookPage(work, library({ readingStatuses: [status('reading')] }), catalog);

    expect([page?.status, page?.startedAt]).toEqual(['reading', undefined]);
  });

  test('each Copy shows the day the reader got it, or none', () => {
    const page = bookPage(work, library({ copies: [copy('3m2a', { acquiredAt: '2026-11-18T00:00:00.000Z' }), copy('3m2b')] }), catalog);

    expect(page?.copies.map(({ acquiredAt }) => acquiredAt)).toEqual(['2026-11-18T00:00:00.000Z', undefined]);
  });

  test('a Copy that lists its Work twice is one Copy', () => {
    const page = bookPage(work, library({ copies: [copy('3m2a', { works: [work, work] })] }), catalog);

    expect(page?.copies.map(({ rkey }) => rkey)).toEqual(['3m2a']);
  });

  test('a status this app does not know (a newer app wrote it) shows as reading, with its days', () => {
    const page = bookPage(work, library({ copies: [copy('3m2a')], readingStatuses: [status('lent' as Status, undefined, '2026-11-01T00:00:00.000Z')] }), catalog);

    expect([page?.status, page?.startedAt]).toEqual(['reading', '2026-11-01T00:00:00.000Z']);
  });

  test('a Reading Status with no Copy is still in the Library, with no Copies', () => {
    const page = bookPage(work, library({ readingStatuses: [status('reading')] }), catalog);

    expect([page?.title, page?.status, page?.copies]).toEqual(['One Piece', 'reading', []]);
  });

  test('every Copy of the Work, oldest first, with who has it', () => {
    const page = bookPage(
      work,
      library({
        copies: [
          copy('3m2c', { createdAt: '2026-11-06T10:00:00.000Z' }),
          copy('3m2a'),
          copy('3m2b', { works: ['wd:Q190192'], isbn: '9782266320542' }),
        ],
        loans: [loan('l1', '3m2c', 'Camille', '2026-11-07T10:00:00.000Z')],
      }),
      catalog,
    );

    expect(page?.copies.map(({ rkey, loan }) => [rkey, loan?.borrower])).toEqual([
      ['3m2a', undefined],
      ['3m2c', 'Camille'],
    ]);
  });

  test('an omnibus Copy shows on the page of each Work it contains', () => {
    const omnibus = copy('3m2a', { works: ['wd:Q1', work] });

    expect(bookPage(work, library({ copies: [omnibus] }), catalog)?.copies).toHaveLength(1);
    expect(bookPage('wd:Q1', library({ copies: [omnibus] }), catalog)?.copies).toHaveLength(1);
  });

  test('with no Catalog answer (offline, unknown ISBN) the page uses what the reader typed, else the ISBN', () => {
    const typed = copy('3m2a', { details: { title: 'Jujutsu Kaisen Modulo', authors: ['Gege Akutami'], volume: '1' } });

    expect(bookPage(work, library({ copies: [typed] }), new Map())).toMatchObject({
      title: 'Jujutsu Kaisen Modulo',
      authors: ['Gege Akutami'],
      series: null,
      volume: '1',
      copies: [{ edition: '' }],
    });
    expect(bookPage(work, library({ copies: [copy('3m2a')] }), new Map())?.title).toBe('ISBN 9782723478991');
  });

  test('in French, the Edition of each Copy and the fallback title are in French', () => {
    const page = bookPage(work, library({ copies: [copy('3m2a'), copy('3m2b', { isbn: '9782344025437' })] }), catalog, 'fr');

    expect([page?.title, page?.copies.map(({ edition }) => edition)]).toEqual(['One Piece', ['Glénat · français · 18 x 12 cm', '']]);
    expect(bookPage(work, library({ copies: [copy('3m2a')] }), new Map(), 'fr')?.title).toBe('ISBN 9782723478991');
  });

  test('a book typed by hand shows like a Catalog book: its details, its Reading Status, its Copies', () => {
    const isbn = '9791032722077';
    const typedWork = `isbn:${isbn}`;
    const typed = library({
      copies: [
        {
          rkey: '3m2a',
          value: {
            isbn,
            works: [typedWork],
            details: { title: 'Jujutsu Kaisen Modulo', authors: ['Gege Akutami', 'Yuji Iwasaki'], series: 'Jujutsu Kaisen Modulo', volume: '1' },
            createdAt: '2026-11-05T10:00:00.000Z',
          },
        },
      ],
      readingStatuses: [
        { rkey: typedWork, value: { work: typedWork, isbn, status: 'read', finishedAt: '2026-11-06T00:00:00.000Z', updatedAt: '2026-11-06T00:00:00.000Z' } },
      ],
    });

    expect(bookPage(typedWork, typed, new Map())).toEqual({
      work: typedWork,
      isbn,
      title: 'Jujutsu Kaisen Modulo',
      volumeTitle: null,
      authors: ['Gege Akutami', 'Yuji Iwasaki'],
      series: 'Jujutsu Kaisen Modulo',
      volume: '1',
      volumes: [],
      cover: null,
      status: 'read',
      finishedAt: '2026-11-06T00:00:00.000Z',
      earlierReads: [],
      copies: [{ rkey: '3m2a', isbn, edition: '', loan: undefined, pastLoans: [] }],
    });
  });

  // Regression (CORE-59): the Catalog gives an `isbn:` Work to a Volume it knows
  // only from BnF, and the Book page used to never ask for it.
  test('an `isbn:` Work the Catalog knows: the page asks for its ISBN and shows its title, Edition and Series', () => {
    const dragonBall3: Edition = {
      ...onePiece56,
      isbn: '9782723467759',
      title: 'Dragonball',
      volumeTitle: null,
      authors: ['Akira Toriyama'],
      cover: null,
      work: { id: 'isbn:9782723467759', title: 'Dragonball' },
      series: { id: 'bnf:dragonball', title: 'Dragonball', sameAs: [] },
      volumes: [3],
      volume: 3,
      sources: ['BnF'],
    };
    const isbnWork = dragonBall3.work.id;
    const saved = library({ copies: [copy('3m2a', { isbn: dragonBall3.isbn, works: [isbnWork] })] });

    expect(bookIsbns(isbnWork, saved)).toEqual([dragonBall3.isbn]);
    expect(bookPage(isbnWork, saved, new Map([[dragonBall3.isbn, dragonBall3]]))).toMatchObject({
      title: 'Dragonball',
      series: 'Dragonball',
      volume: '3',
      copies: [{ edition: 'Glénat · French · 18 x 12 cm' }],
    });
  });

  // ATO-35: the typed title wins while the book is on its `isbn:` Work; once
  // it is on the Catalog Work, the Catalog title wins and the typed one is the fallback.
  test('typed details keep the title of a book the Catalog learns later, until the book moves to the Catalog Work', () => {
    const typedWork = `isbn:${onePiece56.isbn}`;
    const details = { title: 'One Piece, mon tome préféré', authors: [] };

    expect(bookPage(typedWork, library({ copies: [copy('3m2a', { works: [typedWork], details })] }), catalog)).toMatchObject({ title: 'One Piece, mon tome préféré', series: 'One Piece' });
    expect(bookPage(work, library({ copies: [copy('3m2a', { details })] }), catalog)).toMatchObject({ title: 'One Piece', series: 'One Piece' });
    expect(bookPage(work, library({ copies: [copy('3m2a', { details })] }), new Map())?.title).toBe('One Piece, mon tome préféré');
  });

  test('the ISBNs to ask the Catalog: those of the Copies and the Reading Status of the Work, once each', () => {
    const saved = library({
      copies: [copy('3m2a'), copy('3m2b'), copy('3m2c', { isbn: '9782266320542', works: ['wd:Q1', work] }), copy('3m2d', { works: ['wd:Q1'], isbn: '9782344025437' })],
      readingStatuses: [{ rkey: work, value: { work, isbn: '9782723488525', status: 'read', updatedAt: '2026-11-06T00:00:00.000Z' } }],
    });

    expect(bookIsbns(work, saved)).toEqual([onePiece56.isbn, '9782266320542', '9782723488525']);
  });

  test('a Work with no Copy and no Reading Status is not in the Library', () => {
    expect(bookPage(work, library({ copies: [copy('3m2b', { works: ['wd:Q190192'] })] }), catalog)).toBeUndefined();
  });
});

describe('Loans', () => {
  const now = new Date('2026-11-12T09:00:00.000Z');
  const copies = (page: ReturnType<typeof bookPage>) => page?.copies.map(({ rkey, loan, pastLoans }) => ({ rkey, loan, pastLoans }));

  test('an open Loan shows the Copy as lent, to whom and since when', () => {
    const lent = library({ copies: [copy('3m2a')], loans: [loan('l1', '3m2a', 'Camille', '2026-11-03T10:00:00.000Z')] });

    expect(copies(bookPage(work, lent, catalog))).toEqual([
      { rkey: '3m2a', loan: { rkey: 'l1', borrower: 'Camille', lentAt: '2026-11-03T10:00:00.000Z' }, pastLoans: [] },
    ]);
  });

  test('returned Loans stay as the Copy history, latest first; the Copy is back', () => {
    const back = library({
      copies: [copy('3m2a')],
      loans: [
        loan('l1', '3m2a', 'Camille', '2026-09-01T10:00:00.000Z', '2026-09-20T10:00:00.000Z'),
        loan('l2', '3m2a', 'Sam', '2026-10-01T10:00:00.000Z', '2026-10-15T10:00:00.000Z'),
      ],
    });

    expect(copies(bookPage(work, back, catalog))).toEqual([
      {
        rkey: '3m2a',
        loan: undefined,
        pastLoans: [
          { borrower: 'Sam', lentAt: '2026-10-01T10:00:00.000Z', returnedAt: '2026-10-15T10:00:00.000Z' },
          { borrower: 'Camille', lentAt: '2026-09-01T10:00:00.000Z', returnedAt: '2026-09-20T10:00:00.000Z' },
        ],
      },
    ]);
  });

  test('Loans of another Copy are not shown on this one', () => {
    const other = library({ copies: [copy('3m2a')], loans: [loan('l1', '3m2z', 'Camille', '2026-11-03T10:00:00.000Z')] });

    expect(copies(bookPage(work, other, catalog))).toEqual([{ rkey: '3m2a', loan: undefined, pastLoans: [] }]);
  });

  test('lending a Copy opens a Loan from now, with the name trimmed', () => {
    expect(lend('3m2a', '  Camille ', now)).toEqual({
      copy: '3m2a',
      borrower: 'Camille',
      lentAt: '2026-11-12T09:00:00.000Z',
      createdAt: '2026-11-12T09:00:00.000Z',
    });
  });

  test('marking a Copy returned closes its open Loans (two devices may each have opened one), not the past ones', () => {
    const past = loan('l1', '3m2a', 'Sam', '2026-10-01T10:00:00.000Z', '2026-10-15T10:00:00.000Z');
    const open = [loan('l2', '3m2a', 'Camille', '2026-11-03T10:00:00.000Z'), loan('l3', '3m2a', 'Camille', '2026-11-03T10:05:00.000Z')];
    const lent = library({ copies: [copy('3m2a')], loans: [past, ...open, loan('l4', '3m2z', 'Lou', '2026-11-01T10:00:00.000Z')] });

    expect(returnLoans('3m2a', lent, now)).toEqual(open.map(({ rkey, value }) => ({ rkey, value: { ...value, returnedAt: '2026-11-12T09:00:00.000Z' } })));
  });
});

describe('Is owned', () => {
  test('a Work is owned when the reader has a Copy that contains it', () => {
    expect(isOwned(onePiece56, library({ copies: [copy('3m2a')] }))).toBe(true);
    expect(isOwned(onePiece56, library({ copies: [copy('3m2a', { works: ['wd:Q1', work], isbn: '9782344068922' })] }))).toBe(true);
  });

  test('a lent Copy is still owned', () => {
    const lent = library({ copies: [copy('3m2a')], loans: [loan('l1', '3m2a', 'Camille', '2026-11-03T10:00:00.000Z')] });

    expect(isOwned(onePiece56, lent)).toBe(true);
  });

  test('a Copy of this Edition saved before the Catalog knew its Work makes the Work owned', () => {
    const typed = copy('3m2a', { works: [`isbn:${onePiece56.isbn}`] });

    expect(isOwned(onePiece56, library({ copies: [typed] }))).toBe(true);
  });

  test('read with no Copy (borrowed), or a Copy of another Work, is not owned', () => {
    expect(isOwned(onePiece56, library({ readingStatuses: [status('read')] }))).toBe(false);
    expect(isOwned(onePiece56, library({ copies: [copy('3m2b', { works: ['wd:Q190192'], isbn: '9782266320542' })] }))).toBe(false);
  });
});

describe('Added on', () => {
  test('the date of the first Copy of the Edition or of its Work; none with no Copy', () => {
    const copies = [
      copy('3m2b', { createdAt: '2026-11-09T10:00:00.000Z' }),
      copy('3m2a', { works: ['wd:Q1', work], isbn: '9782344068922', createdAt: '2026-11-02T10:00:00.000Z' }),
      copy('3m2c', { works: ['wd:Q190192'], isbn: '9782266320542', createdAt: '2026-10-01T10:00:00.000Z' }),
    ];

    expect(addedOn(onePiece56, library({ copies }))).toBe('2026-11-02T10:00:00.000Z');
    expect(addedOn(onePiece56, library({ readingStatuses: [status('read')] }))).toBeUndefined();
  });
});

describe('Language name', () => {
  test('a code the sources give, in the words of the UI; an unknown code as it is; none', () => {
    expect(languageName(onePiece56, 'en')).toBe('French');
    expect(languageName(onePiece56, 'fr')).toBe('français');
    expect(languageName({ language: 'xyz' }, 'en')).toBe('xyz');
    expect(languageName({ language: null }, 'en')).toBeNull();
  });
});

describe('Owns a Work', () => {
  test('a Copy, an omnibus Copy, or a Copy of the Edition read before the Catalog knew its Work: owned', () => {
    expect(ownsWork(work, library({ copies: [copy('3m2a')] }))).toBe(true);
    expect(ownsWork(work, library({ copies: [copy('3m2a', { works: ['wd:Q1', work], isbn: '9782344068922' })] }))).toBe(true);
    expect(ownsWork(work, library({ copies: [copy('3m2a', { works: [`isbn:${onePiece56.isbn}`] })], readingStatuses: [status('read')] }))).toBe(true);
  });

  test('read with no Copy, or a Copy of another Work: not owned', () => {
    expect(ownsWork(work, library({ readingStatuses: [status('read')] }))).toBe(false);
    expect(ownsWork(work, library({ copies: [copy('3m2b', { works: ['wd:Q190192'], isbn: '9782266320542' })] }))).toBe(false);
  });
});

function loan(rkey: string, copyKey: string, borrower: string, lentAt: string, returnedAt?: string): Saved<Loan> {
  return { rkey, value: { copy: copyKey, borrower, lentAt, ...(returnedAt ? { returnedAt } : {}), createdAt: lentAt } };
}

describe('Reading Status change', () => {
  // Noon UTC: the same day in the time zone of any test machine.
  const now = new Date('2026-11-07T12:00:00.000Z');
  const today = '2026-11-07T00:00:00.000Z';
  const dated = { dated: true };
  const notDated = { dated: false };

  test('a new status is saved for the Edition given', () => {
    expect(statusChange(work, onePiece56.isbn, 'abandoned', library(), now, dated)).toEqual({
      work,
      isbn: onePiece56.isbn,
      status: 'abandoned',
      updatedAt: '2026-11-07T12:00:00.000Z',
    });
  });

  test('the current status is not saved again, so its days stay', () => {
    const read = library({ readingStatuses: [status('read', '2026-11-20T00:00:00.000Z')] });

    expect(statusChange(work, onePiece56.isbn, 'read', read, now, dated)).toBeUndefined();
  });

  test('"not yet" with no record is already true: nothing to save', () => {
    expect(statusChange(work, onePiece56.isbn, 'unread', library(), now, dated)).toBeUndefined();
  });

  test('a status this app does not know is not saved over when the reader picks reading', () => {
    const unknown = library({ readingStatuses: [status('lent' as Status)] });

    expect(statusChange(work, onePiece56.isbn, 'reading', unknown, now, dated)).toBeUndefined();
  });

  test('a change keeps the Edition already read', () => {
    const reading = library({ readingStatuses: [status('reading')] });

    expect(statusChange(work, '9782344068922', 'abandoned', reading, now, dated)?.isbn).toBe(onePiece56.isbn);
  });

  describe('dated: one Work, today (ADR 0019)', () => {
    test('reading, then read on another day: the record holds both days', () => {
      const reading = statusChange(work, onePiece56.isbn, 'reading', library(), new Date('2026-11-02T12:00:00.000Z'), dated)!;
      const read = statusChange(work, onePiece56.isbn, 'read', library({ readingStatuses: [{ rkey: work, value: reading }] }), now, dated);

      expect([read?.status, read?.startedAt, read?.finishedAt]).toEqual(['read', '2026-11-02T00:00:00.000Z', today]);
    });

    test('reading keeps a start day that exists, and has no finish day', () => {
      const read = library({ readingStatuses: [status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z')] });

      const change = statusChange(work, onePiece56.isbn, 'reading', read, now, dated);

      expect([change?.startedAt, change && 'finishedAt' in change]).toEqual(['2026-11-01T00:00:00.000Z', false]);
    });

    test('read with no start day: finished today, still no start day', () => {
      const change = statusChange(work, onePiece56.isbn, 'read', library(), now, dated);

      expect([change && 'startedAt' in change, change?.finishedAt]).toEqual([false, today]);
    });

    test('abandoned keeps the start day and has no finish day', () => {
      const read = library({ readingStatuses: [status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z')] });

      const change = statusChange(work, onePiece56.isbn, 'abandoned', read, now, dated);

      expect([change?.startedAt, change && 'finishedAt' in change]).toEqual(['2026-11-01T00:00:00.000Z', false]);
    });

    test('paused keeps the start day and has no finish day; reading again keeps it too', () => {
      const reading = library({ readingStatuses: [status('reading', undefined, '2026-11-01T00:00:00.000Z')] });

      const paused = statusChange(work, onePiece56.isbn, 'paused', reading, now, dated)!;
      const resumed = statusChange(work, onePiece56.isbn, 'reading', library({ readingStatuses: [{ rkey: work, value: paused }] }), new Date('2026-12-01T12:00:00.000Z'), dated);

      expect([paused.status, paused.startedAt, 'finishedAt' in paused]).toEqual(['paused', '2026-11-01T00:00:00.000Z', false]);
      expect([resumed?.status, resumed?.startedAt]).toEqual(['reading', '2026-11-01T00:00:00.000Z']);
    });

    test('back to "not yet" removes both days', () => {
      const read = library({ readingStatuses: [status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z')] });

      expect(statusChange(work, onePiece56.isbn, 'unread', read, now, dated)).toEqual({
        work,
        isbn: onePiece56.isbn,
        status: 'unread',
        updatedAt: '2026-11-07T12:00:00.000Z',
      });
    });
  });

  describe('not dated: a bulk mark or Series Onboarding, "read before"', () => {
    test('sets no day', () => {
      const change = statusChange(work, onePiece56.isbn, 'read', library(), now, notDated);

      expect(change).toEqual({ work, isbn: onePiece56.isbn, status: 'read', updatedAt: '2026-11-07T12:00:00.000Z' });
    });

    test.each<Status>(['unread', 'reading', 'paused', 'abandoned'])('to %s keeps both days that exist', (chosen) => {
      const read = library({ readingStatuses: [status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z')] });

      const change = statusChange(work, onePiece56.isbn, chosen, read, now, notDated);

      expect([change?.status, change?.startedAt, change?.finishedAt]).toEqual([chosen, '2026-11-01T00:00:00.000Z', '2026-11-04T00:00:00.000Z']);
    });

    test('to read keeps the start day and sets no finish day', () => {
      const reading = library({ readingStatuses: [status('reading', undefined, '2026-11-01T00:00:00.000Z')] });

      const change = statusChange(work, onePiece56.isbn, 'read', reading, now, notDated);

      expect([change?.startedAt, change && 'finishedAt' in change]).toEqual(['2026-11-01T00:00:00.000Z', false]);
    });
  });
});

describe('The reader corrects a day on the Book page', () => {
  const now = new Date('2026-11-07T12:00:00.000Z');
  const read = { ...status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z').value };

  test('a day typed is saved as that day at midnight UTC, the other day kept', () => {
    expect(dayCorrection(read, 'startedAt', '2026-10-30', now)).toEqual({
      ...read,
      startedAt: '2026-10-30T00:00:00.000Z',
      updatedAt: '2026-11-07T12:00:00.000Z',
    });
  });

  test('an emptied field removes its day', () => {
    expect(dayCorrection(read, 'finishedAt', '', now)).toStrictEqual({
      work,
      isbn: onePiece56.isbn,
      status: 'read',
      startedAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-07T12:00:00.000Z',
    });
  });

  test('finished on the day it started: saved', () => {
    expect(dayCorrection(read, 'finishedAt', '2026-11-01', now)).toMatchObject({ finishedAt: '2026-11-01T00:00:00.000Z' });
  });

  test('finished before started is refused, from either field', () => {
    expect(dayCorrection(read, 'finishedAt', '2026-10-31', now)).toEqual({ problem: 'finished-before-started' });
    expect(dayCorrection(read, 'startedAt', '2026-11-05', now)).toEqual({ problem: 'finished-before-started' });
  });
});

describe('Read again (ATO-235)', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const read = status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z').value;

  test('a new read starts today and the read before goes into the earlier reads', () => {
    expect(readAgain(read, now)).toStrictEqual({
      work,
      isbn: onePiece56.isbn,
      status: 'reading',
      startedAt: '2026-12-07T00:00:00.000Z',
      earlierReads: [{ startedAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-04T00:00:00.000Z' }],
      updatedAt: '2026-12-07T12:00:00.000Z',
    });
  });

  test('a read with no day is kept as a read with no day, after the earlier reads there are', () => {
    const twice = { ...status('read').value, earlierReads: [{ finishedAt: '2020-05-01T00:00:00.000Z' }] };

    expect(readAgain(twice, now).earlierReads).toStrictEqual([{ finishedAt: '2020-05-01T00:00:00.000Z' }, {}]);
  });

  test('a change of the status control keeps the earlier reads, "not yet" included', () => {
    const reread = library({ readingStatuses: [{ rkey: work, value: readAgain(read, now) }] });

    for (const chosen of ['read', 'paused', 'abandoned', 'unread'] as const) {
      expect(statusChange(work, onePiece56.isbn, chosen, reread, now, { dated: true })?.earlierReads).toHaveLength(1);
      expect(statusChange(work, onePiece56.isbn, chosen, reread, now, { dated: false })?.earlierReads).toHaveLength(1);
    }
  });

  test('the Book page lists the earlier reads, the latest first, each with its place in the record', () => {
    const value = { ...status('reading').value, earlierReads: [{ finishedAt: '2024-01-01T00:00:00.000Z' }, {}, { finishedAt: '2025-01-01T00:00:00.000Z' }] };

    expect(bookPage(work, library({ readingStatuses: [{ rkey: work, value }] }), catalog)?.earlierReads).toEqual([
      { at: 2, startedAt: undefined, finishedAt: '2025-01-01T00:00:00.000Z' },
      { at: 0, startedAt: undefined, finishedAt: '2024-01-01T00:00:00.000Z' },
      { at: 1, startedAt: undefined, finishedAt: undefined },
    ]);
  });
});

describe('The reader corrects or removes an earlier read', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const reading = { ...status('reading').value, earlierReads: [{ startedAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-04T00:00:00.000Z' }, {}] };

  test('a day typed is saved on that read only', () => {
    expect(earlierReadChange(reading, 1, { field: 'finishedAt', typed: '2025-03-02' }, now)).toMatchObject({
      earlierReads: [reading.earlierReads[0], { finishedAt: '2025-03-02T00:00:00.000Z' }],
      updatedAt: '2026-12-07T12:00:00.000Z',
    });
  });

  test('finished before started is refused, as on the current read', () => {
    expect(earlierReadChange(reading, 0, { field: 'finishedAt', typed: '2026-10-31' }, now)).toEqual({ problem: 'finished-before-started' });
  });

  test('remove takes that read out; the last one removed leaves no list', () => {
    const once = earlierReadChange(reading, 0, 'remove', now) as ReadingStatus;
    expect(once.earlierReads).toStrictEqual([{}]);
    expect('earlierReads' in (earlierReadChange(once, 0, 'remove', now) as ReadingStatus)).toBe(false);
  });
});

describe('Rating (ATO-234)', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const rated = { ...status('read', '2026-11-04T00:00:00.000Z', '2026-11-01T00:00:00.000Z').value, rating: 7 };
  const ratedLibrary = library({ readingStatuses: [{ rkey: work, value: rated }] });

  test('a rating of a Work with no Reading Status makes an unread record', () => {
    expect(ratingChange(work, onePiece56.isbn, 8, library(), now)).toStrictEqual({
      work,
      isbn: onePiece56.isbn,
      status: 'unread',
      rating: 8,
      updatedAt: '2026-12-07T12:00:00.000Z',
    });
  });

  test('a new rating replaces the old one and changes nothing else', () => {
    expect(ratingChange(work, onePiece56.isbn, 3, ratedLibrary, now)).toStrictEqual({ ...rated, rating: 3, updatedAt: '2026-12-07T12:00:00.000Z' });
  });

  test('remove takes the rating out and keeps the record, unread included; with no rating there is nothing to save', () => {
    const removed = ratingChange(work, onePiece56.isbn, undefined, ratedLibrary, now);
    expect(removed).toEqual({ ...rated, updatedAt: '2026-12-07T12:00:00.000Z', rating: undefined });
    expect(removed && 'rating' in removed).toBe(false);
    expect(ratingChange(work, onePiece56.isbn, undefined, library(), now)).toBeUndefined();
    expect(ratingChange(work, onePiece56.isbn, 7, ratedLibrary, now)).toBeUndefined();
  });

  test('a value that is not a whole number from 1 to 10 is refused', () => {
    for (const bad of [0, 11, 3.5, Number.NaN]) expect(() => ratingChange(work, onePiece56.isbn, bad, library(), now)).toThrow();
  });

  test('the rating stays through each status change, dated or not, "not yet" included', () => {
    for (const chosen of ['reading', 'paused', 'abandoned', 'unread'] as const) {
      expect(statusChange(work, onePiece56.isbn, chosen, ratedLibrary, now, { dated: true })?.rating).toBe(7);
      expect(statusChange(work, onePiece56.isbn, chosen, ratedLibrary, now, { dated: false })?.rating).toBe(7);
    }
  });

  test('the rating stays through Read again, a day corrected and each edit of an earlier read', () => {
    const again = readAgain(rated, now);
    expect(again.rating).toBe(7);
    expect((dayCorrection(rated, 'startedAt', '2026-10-01', now) as ReadingStatus).rating).toBe(7);
    expect((earlierReadChange(again, 0, { field: 'finishedAt', typed: '2026-11-05' }, now) as ReadingStatus).rating).toBe(7);
    expect((earlierReadChange(again, 0, 'remove', now) as ReadingStatus).rating).toBe(7);
  });

  test('the rating of a record: a whole number from 1 to 10, else none', () => {
    expect(ratingOf({ rating: 10 })).toBe(10);
    for (const bad of [0, 11, 2.5, '7', null]) expect(ratingOf({ rating: bad })).toBeUndefined();
    expect(ratingOf({})).toBeUndefined();
    expect(bookPage(work, ratedLibrary, catalog)?.rating).toBe(7);
  });
});

function status(value: Status, finishedAt?: string, startedAt?: string): Saved<ReadingStatus> {
  return {
    rkey: work,
    value: { work, isbn: onePiece56.isbn, status: value, ...(startedAt && { startedAt }), ...(finishedAt && { finishedAt }), updatedAt: '2026-11-05T10:00:00.000Z' },
  };
}

describe('Edition Line name (glossary: Edition Line)', () => {
  test('publisher and the years of its Editions, in the UI language', () => {
    expect(lineLabel({ publisher: 'Glénat', first: 1993, last: 2000 }, 'en')).toBe('Glénat · 1993–2000');
    expect(lineLabel({ publisher: 'Glénat', first: 1993, last: 2000 }, 'fr')).toBe('Glénat · 1993–2000');
  });

  test('one year once; no year known: the publisher only; no publisher: the years only', () => {
    expect(lineLabel({ publisher: 'Kana', first: 2002, last: 2002 }, 'en')).toBe('Kana · 2002');
    expect(lineLabel({ publisher: 'Kana', first: null, last: null }, 'en')).toBe('Kana');
    expect(lineLabel({ publisher: null, first: 2002, last: 2010 }, 'en')).toBe('2002–2010');
  });
});

// ATO-34: the reader's Cover Photo, for an ISBN of one of their Copies.
describe('Cover Photo', () => {
  const typed = '9791099999993';
  const typedWork = `isbn:${typed}`;
  const typedCopy = copy('3m2b', { isbn: typed, works: [typedWork] });

  test('a book with a photo: the Book page names the photo, and the Library cover is the photo', () => {
    const saved = library({ copies: [typedCopy], photos: new Map([[typed, 'a1b2']]) });

    expect(bookPage(typedWork, saved, catalog)).toMatchObject({ cover: null, photo: { isbn: typed, url: `/api/photos/${typed}?v=a1b2` } });
    expect(libraryBooks(saved, catalog, [])[0]?.cover).toBe(`/api/photos/${typed}?v=a1b2`);
  });

  test('a photo stays in front of a Catalog cover that came later; the Catalog cover shows with no photo', () => {
    const withPhoto = library({ copies: [copy('3m2a')], photos: new Map([[onePiece56.isbn, 'c3']]) });

    expect(coverOf(onePiece56, withPhoto)).toBe(`/api/photos/${onePiece56.isbn}?v=c3`);
    expect(bookPage(work, withPhoto, catalog)).toMatchObject({ cover: '/api/catalog/editions/9782723478991/cover', photo: { isbn: onePiece56.isbn } });
    expect(coverOf(onePiece56, library({ copies: [copy('3m2a')] }))).toBe('/api/catalog/editions/9782723478991/cover');
  });

  // ATO-248: the BnF credit names the picture on the page, so a photo in front hides it.
  test('a BnF cover behind a photo shows no BnF credit; with no photo the credit shows', () => {
    const fromBnf: Edition = { ...onePiece56, coverSource: { source: 'BnF', day: '2026-12-22' } };
    const bnfCatalog = new Map([[fromBnf.isbn, fromBnf]]);
    const withPhoto = library({ copies: [copy('3m2a')], photos: new Map([[onePiece56.isbn, 'c3']]) });

    expect(bookPage(work, withPhoto, bnfCatalog)).toMatchObject({ photo: { isbn: onePiece56.isbn }, coverSource: undefined });
    expect(bookPage(work, library({ copies: [copy('3m2a')] }), bnfCatalog)).toMatchObject({ photo: undefined, coverSource: { source: 'BnF', day: '2026-12-22' } });
  });

  test('a Library with no photo list (a Profile, the Gift Check) shows no photo', () => {
    expect(bookPage(typedWork, library({ copies: [typedCopy] }), catalog)?.photo).toBeUndefined();
  });
});
