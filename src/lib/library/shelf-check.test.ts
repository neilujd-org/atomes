import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Copy } from './copy';
import type { Follow } from './follow';
import { editionWork } from './ids';
import type { Library } from './model';
import type { ReadingStatus } from './reading-status';
import type { Saved } from './records';
import type { DeviceCatalog } from '../catalog/device';
import { catalogAnswer, deviceShelfCheck, followedLine, keptOnDevice, otherEditionsToAsk, readerLine, seriesBar, shelfCheck } from './shelf-check';

const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: ['bnf:cb000000001'] };

// An ISBN-13 from its first 12 digits: the check digit makes the EAN-13 sum a multiple of 10.
const isbn = (twelve: string) => {
  const sum = [...twelve].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return `${twelve}${(10 - (sum % 10)) % 10}`;
};

const volume = (n: number, change: Partial<Edition> = {}): Edition => ({
  isbn: isbn(`979109999${String(n).padStart(3, '0')}`),
  title: 'Blacksad',
  volumeTitle: null,
  authors: ['Juan Díaz Canales'],
  publisher: 'Dargaud',
  language: 'fre',
  format: null,
  cover: null,
  work: { id: `wd:Q200000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});
const line = [1, 2, 3, 4, 5, 6].map((n) => volume(n));
const standalone = volume(0, { isbn: isbn('978207036002'), work: { id: 'wd:Q3000001', title: 'Le Petit Prince' }, series: null, volumes: [], volume: null });

const copy = (edition: Pick<Edition, 'isbn' | 'work'>): Saved<Copy> => ({
  rkey: `copy-${edition.isbn}`,
  value: { isbn: edition.isbn, works: [edition.work.id], createdAt: '2026-11-06T11:00:00.000Z' },
});
const status = (edition: Pick<Edition, 'isbn' | 'work'>, chosen: ReadingStatus['status']): Saved<ReadingStatus> => ({
  rkey: edition.work.id,
  value: { work: edition.work.id, isbn: edition.isbn, status: chosen, updatedAt: '2026-11-07T10:00:00.000Z' },
});
const follow = (change: Partial<Follow> = {}): Saved<Follow> => ({
  rkey: blacksad.id,
  value: { series: blacksad.id, anchorIsbn: line[0].isbn, status: 'following', updatedAt: '2026-11-06T11:00:00.000Z', ...change },
});
const library = (change: Partial<Library> = {}): Library => ({ copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [], ...change });

describe('shelfCheck', () => {
  test('owned: a Copy of the Edition, with the Reading Status of its Work', () => {
    const answer = shelfCheck(standalone.isbn, standalone, library({ copies: [copy(standalone)], readingStatuses: [status(standalone, 'reading')] }), undefined);

    expect(answer).toEqual({ kind: 'owned', status: 'reading', followed: null });
  });

  test('owned with no Reading Status is unread', () => {
    expect(shelfCheck(standalone.isbn, standalone, library({ copies: [copy(standalone)] }), undefined)).toMatchObject({ kind: 'owned', status: 'unread' });
  });

  test('owned through another Edition of the same Work', () => {
    const other = { ...standalone, isbn: isbn('978207040850') };

    expect(shelfCheck(other.isbn, other, library({ copies: [copy(standalone)] }), undefined).kind).toBe('owned');
  });

  test('owned: an ISBN the Catalog does not know, saved before as an `isbn:` Work', () => {
    const typed = isbn('978299999901');
    const saved = library({ copies: [copy({ isbn: typed, work: { id: editionWork(typed), title: '' } })] });

    expect(shelfCheck(typed, undefined, saved, undefined)).toEqual({ kind: 'owned', status: 'unread', followed: null });
  });

  test('read but not owned: a Reading Status and no Copy', () => {
    const answer = shelfCheck(standalone.isbn, standalone, library({ readingStatuses: [status(standalone, 'read')] }), undefined);

    expect(answer).toEqual({ kind: 'read', status: 'read', followed: null });
  });

  test('a borrowed book being read, paused or abandoned, is not owned either', () => {
    for (const chosen of ['reading', 'paused', 'abandoned'] as const) {
      expect(shelfCheck(standalone.isbn, standalone, library({ readingStatuses: [status(standalone, chosen)] }), undefined)).toMatchObject({ kind: 'read', status: chosen });
    }
  });

  test('an unread Reading Status with no Copy is not in the Library', () => {
    expect(shelfCheck(standalone.isbn, standalone, library({ readingStatuses: [status(standalone, 'unread')] }), undefined).kind).toBe('new');
  });

  test('missing from a Followed Series: a Volume before the latest one owned', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), line);

    expect(answer).toMatchObject({ kind: 'missing', status: 'unread', followed: blacksad });
  });

  test('missing comes with the Series card of the Edition Line: Volumes owned and read', () => {
    const answer = shelfCheck(
      line[2].isbn,
      line[2],
      library({ copies: [copy(line[0]), copy(line[3])], readingStatuses: [status(line[0], 'read'), status(line[4], 'read')], follows: [follow()] }),
      line,
    );

    expect(answer).toMatchObject({ kind: 'missing', series: { owned: 2, read: 2, ownedVolumes: [1, 4], readVolumes: [1, 5], total: 6 } });
  });

  test('a Volume the reader read and does not own (borrowed) is not missing: the answer says it was read', () => {
    const answer = shelfCheck(
      line[2].isbn,
      line[2],
      library({ copies: [copy(line[0]), copy(line[3])], readingStatuses: [status(line[2], 'read')], follows: [follow()] }),
      line,
    );

    expect(answer).toMatchObject({ kind: 'read', status: 'read', followed: blacksad });
  });

  test('missing through another printing of the same Volume number', () => {
    const omnibus = volume(3, { isbn: isbn('979109999903'), work: { id: 'wd:Q9000003', title: 'Blacksad 3-4' }, volumes: [3, 4] });
    const answer = shelfCheck(omnibus.isbn, omnibus, library({ copies: [copy(line[0]), copy(line[4])], follows: [follow()] }), line);

    expect(answer.kind).toBe('missing');
  });

  test('a Volume after the latest one owned is not missing, and names the Followed Series', () => {
    const answer = shelfCheck(line[5].isbn, line[5], library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), line);

    expect(answer).toEqual({ kind: 'new', status: 'unread', followed: blacksad, series: { owned: 2, read: 0, missing: 2, ownedVolumes: [1, 4], readVolumes: [], total: 6, followable: false } });
  });

  test('a Series followed under another identifier (sameAs) is followed', () => {
    const sameAs = { ...follow({ series: 'bnf:cb000000001' }), rkey: 'bnf:cb000000001' };
    const answer = shelfCheck(line[1].isbn, line[1], library({ copies: [copy(line[3])], follows: [sameAs] }), line);

    expect(answer).toMatchObject({ kind: 'missing', followed: blacksad });
  });

  test('a Dropped Series is not followed: no Missing Volume', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[0]), copy(line[3])], follows: [follow({ status: 'dropped' })] }), line);

    expect(answer).toEqual({ kind: 'new', status: 'unread', followed: null, series: { owned: 2, read: 0, missing: 0, ownedVolumes: [1, 4], readVolumes: [], total: 6, followable: false } });
  });

  test('a Followed Series whose Edition Line could not be asked: followed, but not called missing', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), undefined);

    expect(answer).toEqual({ kind: 'new', status: 'unread', followed: blacksad });
  });

  test('not in the Library: no Copy, no Reading Status, no Followed Series', () => {
    expect(shelfCheck(standalone.isbn, standalone, library(), undefined)).toEqual({ kind: 'new', status: 'unread', followed: null });
  });

  test('an ISBN the Catalog does not know and the reader never saved', () => {
    expect(shelfCheck(isbn('978299999901'), undefined, library(), undefined)).toEqual({ kind: 'new', status: 'unread', followed: null });
  });

  test('owned wins over missing: a Copy of the Volume in a Followed Series', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[2]), copy(line[3])], follows: [follow()] }), line);

    expect(answer).toEqual({ kind: 'owned', status: 'unread', followed: blacksad, series: { owned: 2, read: 0, missing: 2, ownedVolumes: [3, 4], readVolumes: [], total: 6, followable: false } });
  });
});

// Glossary: Volume from another edition (CORE-227). Volume 3 of another
// Edition Line of the Series (Glénat), with its own Work.
describe('shelfCheck: a Volume from another edition fills the Volume of the followed line', () => {
  const other = volume(3, { isbn: '9782723446884', publisher: 'Glénat', work: { id: 'isbn:9782723446884', title: 'Blacksad 3' } });
  const editions = new Map([[other.isbn, other]]);
  const reader = (record = follow({ otherEditions: [other.isbn] }), copies = [copy(line[0]), copy(other), copy(line[3])]) => library({ copies, follows: [record] });

  test('counted: "you have it in another edition", not missing, and the Series card counts it owned', () => {
    const each = reader();

    expect(otherEditionsToAsk(line[2], each, line)).toEqual([other.isbn]);
    const answer = shelfCheck(line[2].isbn, line[2], each, line, editions);
    expect(answer).toMatchObject({ kind: 'other-edition', other, series: { owned: 3, missing: 1, ownedVolumes: [1, 3, 4] } });
  });

  test('not counted: missing, as before', () => {
    expect(shelfCheck(line[2].isbn, line[2], reader(follow()), line, editions).kind).toBe('missing');
  });

  test('through a shared Work, with no count: the same answer, not "already in your Library"', () => {
    const shared: Saved<Copy> = { rkey: 'copy-shared', value: { isbn: other.isbn, works: [line[2].work.id], createdAt: '2026-11-06T11:00:00.000Z' } };

    expect(shelfCheck(line[2].isbn, line[2], reader(follow(), [copy(line[0]), shared]), line, editions)).toMatchObject({ kind: 'other-edition', other });
  });

  test('a Copy of exactly this Edition is owned; a Dropped Series has no Volume from another edition', () => {
    expect(shelfCheck(line[2].isbn, line[2], reader(undefined, [copy(line[0]), copy(other), copy(line[2])]), line, editions).kind).toBe('owned');
    expect(shelfCheck(line[2].isbn, line[2], reader(follow({ status: 'dropped', otherEditions: [other.isbn] })), line, editions).kind).toBe('new');
  });

  test('offline: from the Editions this device keeps', async () => {
    const kept = device([other, ...line], { [line[0].isbn]: line });

    expect((await deviceShelfCheck(line[2].isbn, reader(), kept)).check).toMatchObject({ kind: 'other-edition', other });
  });
});

describe('seriesBar: how the Series card draws the Edition Line', () => {
  const none = { ownedVolumes: [], readVolumes: [] };

  test('up to 30 Volumes: one segment each, owned, not owned, or this book (an omnibus marks each of its Volumes)', () => {
    expect(seriesBar({ total: 6, ownedVolumes: [1, 2, 4], readVolumes: [] }, [5])).toEqual({ segments: ['owned', 'owned', 'not-owned', 'owned', 'this', 'not-owned'] });
    expect(seriesBar({ total: 4, ownedVolumes: [1], readVolumes: [] }, [2, 3])).toEqual({ segments: ['owned', 'this', 'this', 'not-owned'] });
    expect(seriesBar({ total: 30, ...none }, [])).toEqual({ segments: Array.from({ length: 30 }, () => 'not-owned') });
  });

  test('a Volume read shows read, as its spine on the Series page: owned and read, or read and not owned', () => {
    expect(seriesBar({ total: 5, ownedVolumes: [1, 2], readVolumes: [1, 3] }, [5])).toEqual({ segments: ['read', 'owned', 'read-not-owned', 'not-owned', 'this'] });
  });

  test('this book owned or read: its segment is still this book', () => {
    expect(seriesBar({ total: 3, ownedVolumes: [1, 2, 3], readVolumes: [3] }, [3])).toEqual({ segments: ['owned', 'owned', 'this'] });
  });

  test('more than 30 Volumes: one bar filled to the share owned, a mark in the middle of this Volume', () => {
    expect(seriesBar({ total: 113, ownedVolumes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], readVolumes: [1] }, [56])).toEqual({ ownedShare: 10 / 113, at: 55.5 / 113 });
  });

  test('more than 30 Volumes, a book with no Volume number in the line: no mark', () => {
    expect(seriesBar({ total: 40, ...none }, [])).toEqual({ ownedShare: 0, at: undefined });
  });
});

describe('shelfCheck: the Series line under the answer', () => {
  // The Catalog lists Volumes 1 to 15 but 13 (a gap, as One Piece 13 at Glénat).
  const gapped = Array.from({ length: 15 }, (_, i) => i + 1)
    .filter((n) => n !== 13)
    .map((n) => volume(n));

  test('a Series not followed: owned and total (the highest Volume, the gap counts), no Missing Volume (glossary), and Follow', () => {
    const answer = shelfCheck(gapped[12].isbn, gapped[12], library({ copies: [copy(gapped[12])] }), gapped);

    expect(gapped[12].volume).toBe(14);
    expect(answer).toEqual({ kind: 'owned', status: 'unread', followed: null, series: { owned: 1, read: 0, missing: 0, ownedVolumes: [14], readVolumes: [], total: 15, followable: true } });
  });

  test('a Volume not owned of a Series not followed: the same counts, from the line of this Edition', () => {
    const answer = shelfCheck(gapped[1].isbn, gapped[1], library({ copies: [copy(gapped[0]), copy(gapped[3])] }), gapped);

    expect(answer).toEqual({ kind: 'new', status: 'unread', followed: null, series: { owned: 2, read: 0, missing: 0, ownedVolumes: [1, 4], readVolumes: [], total: 15, followable: true } });
  });

  test('a Followed Series: the counts, and no Follow', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), line);

    expect(answer).toMatchObject({ kind: 'missing', series: { owned: 2, total: 6, missing: 2, followable: false } });
  });

  test('a Dropped Series: the counts, and no Follow', () => {
    const answer = shelfCheck(line[2].isbn, line[2], library({ copies: [copy(line[0])], follows: [follow({ status: 'dropped' })] }), line);

    expect(answer).toMatchObject({ kind: 'new', series: { owned: 1, total: 6, missing: 0, followable: false } });
  });

  test('no line for a book of no Series, or when the Edition Line could not be asked', () => {
    expect(shelfCheck(standalone.isbn, standalone, library(), [standalone]).series).toBeUndefined();
    expect(shelfCheck(line[2].isbn, line[2], library(), undefined).series).toBeUndefined();
  });
});

describe('readerLine: the Edition Line the Series line counts in', () => {
  test('the followed Edition Line, else the one of this Edition; none for a book of no Series', () => {
    const other = isbn('979109999999');

    expect(readerLine(line[2], library({ follows: [follow({ anchorIsbn: other })] }))).toBe(other);
    expect(readerLine(line[2], library({ follows: [follow({ anchorIsbn: other, status: 'dropped' })] }))).toBe(other);
    expect(readerLine(line[2], library())).toBe(line[2].isbn);
    expect(readerLine(standalone, library())).toBeUndefined();
    expect(readerLine(undefined, library())).toBeUndefined();
  });
});

describe('followedLine', () => {
  test('the anchor of the Followed Series of the Edition, to ask its Edition Line', () => {
    expect(followedLine(line[2], library({ follows: [follow()] }))).toBe(line[0].isbn);
  });

  test('none for a Dropped Series, an Edition of no Series, or an unknown ISBN', () => {
    expect(followedLine(line[2], library({ follows: [follow({ status: 'dropped' })] }))).toBeUndefined();
    expect(followedLine(standalone, library({ follows: [follow()] }))).toBeUndefined();
    expect(followedLine(undefined, library({ follows: [follow()] }))).toBeUndefined();
  });
});

// The Catalog data kept on this device (src/lib/catalog/device.ts), in memory.
function device(editions: Edition[], lines: Record<string, Edition[]> = {}): DeviceCatalog {
  return {
    edition: (isbn) => Promise.resolve(editions.find((each) => each.isbn === isbn)),
    line: (anchor) => Promise.resolve(lines[anchor]),
    hasCover: () => Promise.resolve(false),
  };
}
const kept = device([standalone, line[0], line[3]], { [line[0].isbn]: line });

describe('deviceShelfCheck: the answer with no network, from this device only', () => {
  test('owned, with its Reading Status', async () => {
    const answer = await deviceShelfCheck(standalone.isbn, library({ copies: [copy(standalone)], readingStatuses: [status(standalone, 'reading')] }), kept);

    expect(answer).toEqual({ check: { kind: 'owned', status: 'reading', followed: null }, edition: standalone });
  });

  test('owned through another Edition of the same Work, kept on this device', async () => {
    const other = { ...standalone, isbn: isbn('978207040850') };
    const answer = await deviceShelfCheck(other.isbn, library({ copies: [copy(standalone)] }), device([other]));

    expect(answer.check.kind).toBe('owned');
  });

  test('read but not owned', async () => {
    const answer = await deviceShelfCheck(standalone.isbn, library({ readingStatuses: [status(standalone, 'read')] }), kept);

    expect(answer.check).toEqual({ kind: 'read', status: 'read', followed: null });
  });

  test('missing from a Followed Series, with the Series card, for a Volume known only from its Edition Line', async () => {
    const answer = await deviceShelfCheck(line[2].isbn, library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), kept);

    expect(answer.edition).toEqual(line[2]);
    expect(answer.check).toMatchObject({ kind: 'missing', status: 'unread', followed: blacksad, series: { ownedVolumes: [1, 4], total: 6 } });
  });

  test('the Volume in a kept Edition Line wins over an older kept answer for its ISBN (no Series then)', async () => {
    const older = { ...line[2], series: null };
    const answer = await deviceShelfCheck(line[2].isbn, library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), device([older], { [line[0].isbn]: line }));

    expect(answer.check.kind).toBe('missing');
    expect(answer.edition).toEqual(line[2]);
  });

  test('a Volume after the latest one owned: not in the Library, and names the Followed Series', async () => {
    const answer = await deviceShelfCheck(line[5].isbn, library({ copies: [copy(line[0]), copy(line[3])], follows: [follow()] }), kept);

    expect(answer.check).toEqual({ kind: 'new', status: 'unread', followed: blacksad, series: { owned: 2, read: 0, missing: 2, ownedVolumes: [1, 4], readVolumes: [], total: 6, followable: false } });
  });

  test('a book this device knows, in no Followed Series and not in the Library', async () => {
    const answer = await deviceShelfCheck(standalone.isbn, library(), kept);

    expect(answer.check).toEqual({ kind: 'new', status: 'unread', followed: null });
  });

  test('a book this device does not know: not in your Library, check online later', async () => {
    const answer = await deviceShelfCheck('9791099999993', library({ copies: [copy(standalone)], follows: [follow()] }), kept);

    expect(answer).toEqual({ check: { kind: 'unknown', status: 'unread', followed: null }, edition: undefined });
  });

  test('a Volume of a Followed Series whose Edition Line is not on this device: never called new, check online later', async () => {
    const answer = await deviceShelfCheck(line[3].isbn, library({ copies: [copy(line[0])], follows: [follow()] }), device([line[3]]));

    expect(answer.check.kind).toBe('unknown');
  });

  test('a Copy of exactly this ISBN is owned, even with no Catalog data on this device', async () => {
    const saved = library({ copies: [copy(standalone)], readingStatuses: [status(standalone, 'read')] });

    expect((await deviceShelfCheck(standalone.isbn, saved, device([]))).check).toEqual({ kind: 'owned', status: 'read', followed: null });
  });

  test('a Reading Status of exactly this ISBN is read, even with no Catalog data on this device', async () => {
    const saved = library({ readingStatuses: [status(standalone, 'abandoned')] });

    expect((await deviceShelfCheck(standalone.isbn, saved, device([]))).check).toEqual({ kind: 'read', status: 'abandoned', followed: null });
  });

  test('a Series not followed: the Series line from the Edition Line this device kept for this ISBN', async () => {
    const answer = await deviceShelfCheck(line[2].isbn, library({ copies: [copy(line[0])] }), device([line[2]], { [line[2].isbn]: line }));

    expect(answer.check).toEqual({ kind: 'new', status: 'unread', followed: null, series: { owned: 1, read: 0, missing: 0, ownedVolumes: [1], readVolumes: [], total: 6, followable: true } });
  });

  test('a Series not followed whose Edition Line is not on this device: the answer, with no Series line', async () => {
    const answer = await deviceShelfCheck(line[2].isbn, library({ copies: [copy(line[0])] }), device([line[2]]));

    expect(answer.check).toEqual({ kind: 'new', status: 'unread', followed: null });
  });

  test('a Dropped Series: its Edition Line gives the Series line, never a Missing Volume', async () => {
    const answer = await deviceShelfCheck(
      line[2].isbn,
      library({ copies: [copy(line[0]), copy(line[3])], follows: [follow({ status: 'dropped' })] }),
      device([line[2]], { [line[0].isbn]: line }),
    );

    expect(answer.check).toEqual({ kind: 'new', status: 'unread', followed: null, series: { owned: 2, read: 0, missing: 0, ownedVolumes: [1, 4], readVolumes: [], total: 6, followable: false } });
  });
});

describe('keptOnDevice: what the device keeps for Shelf Check offline', () => {
  test('the Editions of the Copies and Reading Statuses, and the anchors of the Followed Series', () => {
    const dropped = { ...follow({ series: 'wd:Q9', anchorIsbn: standalone.isbn, status: 'dropped' }), rkey: 'wd:Q9' };
    const kept = keptOnDevice(
      library({ copies: [copy(line[0]), copy(line[0])], readingStatuses: [status(standalone, 'read')], follows: [follow(), dropped] }),
    );

    expect(kept).toEqual({ isbns: [line[0].isbn, standalone.isbn], anchors: [line[0].isbn] });
  });
});

describe('catalogAnswer: no ISBN leaves the device while offline', () => {
  const found = { found: standalone };

  test('online: the Catalog answers', async () => {
    const asked: string[] = [];

    expect(await catalogAnswer(standalone.isbn, true, (each) => (asked.push(each), Promise.resolve(found)))).toEqual(found);
    expect(asked).toEqual([standalone.isbn]);
  });

  test('offline: the Catalog is not asked at all', async () => {
    const asked: string[] = [];

    expect(await catalogAnswer(standalone.isbn, false, (each) => (asked.push(each), Promise.resolve(found)))).toEqual({ offline: true });
    expect(asked).toEqual([]);
  });

  test('the network fails on the way: answered on the device, and nothing is kept to send later', async () => {
    let calls = 0;
    const failing = () => (calls++, Promise.reject(new TypeError('Failed to fetch')));

    expect(await catalogAnswer(standalone.isbn, true, failing)).toEqual({ offline: true });
    expect(calls).toBe(1);
  });

  test('any other failure is not hidden as offline', async () => {
    await expect(catalogAnswer(standalone.isbn, true, () => Promise.reject(new Error('Bad JSON')))).rejects.toThrow('Bad JSON');
  });
});
