import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Copy } from './copy';
import { followCollection, saveFollow, type Follow } from './follow';
import { memorySpace } from './memory-space.fake';
import type { Library } from './model';
import type { ReadingStatus } from './reading-status';
import { lexicons, type Saved } from './records';
import {
  askCollected,
  collectedVolumes,
  countOtherEdition,
  countQuestion,
  dropSeries,
  followSeries,
  latestOwned,
  missingRanges,
  missingVolumes,
  notOwnedVolumes,
  otherEditionChoices,
  otherEditionIsbns,
  otherEditionVolumes,
  seriesCover,
  seriesStanding,
  suggestsDrop,
  switchLine,
  uncountOtherEdition,
  seriesNeighbours,
} from './series';

const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };

// An ISBN-13 from its first 12 digits: the check digit makes the EAN-13 sum a multiple of 10.
const isbn = (twelve: string) => {
  const sum = [...twelve].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return `${twelve}${(10 - (sum % 10)) % 10}`;
};

// Volume n of an Edition Line: line A (Dargaud) or line B (Dark Horse, English).
const volume = (n: number, line: 'A' | 'B' = 'A', change: Partial<Edition> = {}): Edition => ({
  isbn: isbn(`${line === 'A' ? '979109999' : '978150670'}${String(n).padStart(3, '0')}`),
  title: 'Blacksad',
  volumeTitle: null,
  authors: ['Juan Díaz Canales'],
  publisher: line === 'A' ? 'Dargaud' : 'Dark Horse',
  language: line === 'A' ? 'fre' : 'eng',
  format: null,
  cover: null,
  work: { id: `wd:Q${line === 'A' ? 2 : 3}00000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});
const lineA = [1, 2, 3, 4, 5, 6].map((n) => volume(n, 'A'));
const lineB = [1, 2, 3, 4, 5, 6].map((n) => volume(n, 'B'));
// `/volumes` answers with the whole Edition Line for any ISBN in it.
const byIsbn = (...each: Edition[][]) => new Map(each.flatMap((line) => line.map(({ isbn: one }) => [one, line] as const)));
const lines = byIsbn(lineA, lineB);
const editions = new Map([...lineA, ...lineB].map((each) => [each.isbn, each]));
const now = new Date('2026-11-10T12:00:00.000Z');

const copy = (edition: Edition): Saved<Copy> => ({
  rkey: `copy-${edition.isbn}`,
  value: { isbn: edition.isbn, works: [edition.work.id], createdAt: '2026-11-06T11:00:00.000Z' },
});
const owns = (line: Edition[], ...numbers: number[]) => numbers.map((n) => copy(line[n - 1]));
const status = (edition: Edition, chosen: ReadingStatus['status']): Saved<ReadingStatus> => ({
  rkey: edition.work.id,
  value: { work: edition.work.id, isbn: edition.isbn, status: chosen, updatedAt: '2026-11-07T10:00:00.000Z' },
});
const follow = (change: Partial<Follow> = {}): Follow => ({
  series: blacksad.id,
  anchorIsbn: lineA[0].isbn,
  status: 'following',
  updatedAt: '2026-11-06T11:00:00.000Z',
  ...change,
});
const library = (change: Partial<Library> = {}): Library => ({ copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [], ...change });

describe('Where the reader stands in a Series', () => {
  test('counts Volumes owned, read and missing', () => {
    const each = library({
      copies: owns(lineA, 1, 2, 4),
      readingStatuses: [status(lineA[0], 'read'), status(lineA[2], 'read'), status(lineA[3], 'reading')],
    });

    const standing = seriesStanding(lineA, each);

    expect(standing.owned).toBe(3);
    // Volume 3 is read but not owned (borrowed): it counts as read, and it is not missing.
    expect(standing.read).toBe(2);
    expect(standing.missing).toEqual([]);
  });

  test('a Missing Volume is one the reader does not own and has not read', () => {
    const each = library({ copies: owns(lineA, 1, 4), readingStatuses: [status(lineA[2], 'read'), status(lineA[1], 'reading')] });

    expect(missingVolumes(lineA, each).map(({ volume: n }) => n)).toEqual([2]);
  });

  test('spines: filled when owned and read, outlined when owned and not read, outlined with the read mark when read and not owned, dashed grey when not owned', () => {
    const each = library({
      copies: owns(lineA, 1, 2, 4),
      readingStatuses: [status(lineA[0], 'read'), status(lineA[2], 'read'), status(lineA[5], 'read')],
    });

    expect(seriesStanding(lineA, each).spines.map(({ volume: n, state }) => `${n} ${state}`)).toEqual([
      '1 read',
      '2 owned',
      '3 read-not-owned',
      '4 owned',
      '5 not-owned',
      '6 read-not-owned',
    ]);
  });

  test('no Volume owned: nothing is missing', () => {
    const standing = seriesStanding(lineA, library());

    expect(standing).toMatchObject({ owned: 0, read: 0, missing: [] });
  });

  test('one Work per Volume number (ADR 0010, amendment 2026-11-14): a Copy and a Reading Status of Volume 2 change Volume 2 only', () => {
    // The Catalog dropped the Work a source gave Volumes 2 to 6: each has its own `isbn:` Work.
    const dropped = 'inv:91e782c2fc0f67739836a22c452f3623';
    const line = lineA.map((each) => (each.volume === 1 ? each : { ...each, work: { id: `isbn:${each.isbn}`, title: each.title } }));
    // A Copy saved before the repair still names the dropped Work: it owns its own Edition only.
    const oldCopy: Saved<Copy> = { rkey: 'copy-old', value: { isbn: line[1].isbn, works: [dropped], createdAt: '2026-11-06T11:00:00.000Z' } };

    const standing = seriesStanding(line, library({ copies: [oldCopy], readingStatuses: [status(line[1], 'read')] }));

    expect(standing.spines.map(({ volume: n, state }) => `${n} ${state}`)).toEqual([
      '1 not-owned',
      '2 read',
      '3 not-owned',
      '4 not-owned',
      '5 not-owned',
      '6 not-owned',
    ]);
    expect(standing).toMatchObject({ owned: 1, read: 1 });
  });

  test('two printings of a Volume make one spine; a Volume with no number makes none', () => {
    const reprint = volume(2, 'A', { isbn: isbn('979109999099') });
    const special = volume(0, 'A', { isbn: isbn('979109999098'), volumes: [], volume: null });

    const standing = seriesStanding([...lineA, reprint, special], library({ copies: [copy(reprint)] }));

    expect(standing.spines.map(({ volume: n }) => n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(standing.spines[1].state).toBe('owned');
  });

  test('a Missing Volume is one before the latest owned, owned by no printing of it', () => {
    const reprint = volume(2, 'A', { isbn: isbn('979109999099') });

    expect(missingVolumes([...lineA, reprint], library({ copies: [...owns(lineA, 1, 4), copy(reprint)] })).map(({ volume: n }) => n)).toEqual([3]);
  });

  test('a Volume the Catalog lacks before the latest one owned is listed as unknown, apart from the Missing Volumes, and not on To Buy', () => {
    // The Catalog has no Edition of Volume 3 (BnF has no record).
    const gap = lineA.filter(({ volume: n }) => n !== 3);
    const each = library({ copies: owns(lineA, 1, 5) });

    const standing = seriesStanding(gap, each);

    expect(standing.unknown).toEqual([3]);
    expect(standing.missing.map(({ volume: n }) => n)).toEqual([2, 4]);
    expect(notOwnedVolumes(gap, each).map(({ volume: n }) => n)).toEqual([2, 4, 6]);
  });

  test('no Volume is unknown after the latest one owned, nor up to a number that is a year', () => {
    const gap = lineA.filter(({ volume: n }) => n !== 5);
    // Volume "2003": a year read as a Volume number.
    const year = volume(2003, 'A', { isbn: isbn('979109999997') });

    expect(seriesStanding(gap, library({ copies: owns(lineA, 1, 4) })).unknown).toEqual([]);
    expect(seriesStanding([...lineA, year], library({ copies: [...owns(lineA, 1, 2), copy(year)] })).unknown).toEqual([]);
  });
});

describe('The Missing list, as ranges', () => {
  const range = ({ first, last, unknown }: { first: number; last: number; unknown: boolean }) => `${first}-${last}${unknown ? '?' : ''}`;

  test('runs of Missing Volumes make ranges; a Volume the Catalog lacks stands alone and cuts a run', () => {
    // Volume 4 is not in the Catalog; the reader owns Volume 6 only.
    const gap = lineA.filter(({ volume: n }) => n !== 4);

    expect(missingRanges(seriesStanding(gap, library({ copies: owns(lineA, 6) }))).map(range)).toEqual(['1-3', '4-4?', '5-5']);
  });

  test('two Volumes the Catalog lacks side by side stay apart: each opens its own sheet', () => {
    const gaps = lineA.filter(({ volume: n }) => n !== 2 && n !== 3);

    expect(missingRanges(seriesStanding(gaps, library({ copies: owns(lineA, 1, 5) }))).map(range)).toEqual(['2-2?', '3-3?', '4-4']);
  });

  test('nothing missing: no range', () => {
    expect(missingRanges(seriesStanding(lineA, library({ copies: owns(lineA, 1, 2) })))).toEqual([]);
  });
});

describe('An omnibus Edition holds several Volumes', () => {
  // Line A also has an omnibus of Volumes 1 and 2 ("Tomes 1-2").
  const omnibus = volume(1, 'A', { isbn: isbn('979109999097'), volumes: [1, 2], work: { id: 'wd:Q2999999', title: 'Blacksad 1-2' } });
  const withOmnibus = [omnibus, ...lineA];

  test('owning only the omnibus owns both its Volumes: neither is missing', () => {
    const standing = seriesStanding(withOmnibus, library({ copies: [copy(omnibus), ...owns(lineA, 4)] }));

    expect(standing.owned).toBe(3);
    expect(standing.missing.map(({ volume: n }) => n)).toEqual([3]);
    expect(standing.spines.map(({ volume: n, state }) => `${n} ${state}`)).toEqual([
      '1 owned',
      '2 owned',
      '3 not-owned',
      '4 owned',
      '5 not-owned',
      '6 not-owned',
    ]);
  });

  test('reading the omnibus reads both its Volumes', () => {
    const standing = seriesStanding(withOmnibus, library({ copies: [copy(omnibus)], readingStatuses: [status(omnibus, 'read')] }));

    expect(standing.read).toBe(2);
    expect(standing.spines.slice(0, 3).map(({ state }) => state)).toEqual(['read', 'read', 'not-owned']);
  });

  test('a Missing Volume suggests its single printing before the omnibus', () => {
    expect(missingVolumes(withOmnibus, library({ copies: owns(lineA, 3) })).map(({ isbn: one }) => one)).toEqual([lineA[0].isbn, lineA[1].isbn]);
  });

  test('when the omnibus is the only printing of two Missing Volumes, it is suggested once', () => {
    const line = [omnibus, ...lineA.slice(2)];

    expect(missingVolumes(line, library({ copies: owns(lineA, 3) })).map(({ isbn: one }) => one)).toEqual([omnibus.isbn]);
  });
});

describe('The Volumes the reader collects after switching Edition Line', () => {
  const switched = follow({ anchorIsbn: lineB[0].isbn, fromVolume: '4' });

  test('never switched: the followed Edition Line', () => {
    expect(collectedVolumes(follow(), library(), lines, editions)).toBe(lineA);
  });

  test('from Volume N in line B: line A before N, line B from N on', () => {
    const each = library({ copies: owns(lineA, 1, 2) });

    expect(collectedVolumes(switched, each, lines, editions)?.map(({ isbn }) => isbn)).toEqual([
      lineA[0].isbn,
      lineA[1].isbn,
      lineA[2].isbn,
      lineB[3].isbn,
      lineB[4].isbn,
      lineB[5].isbn,
    ]);
  });

  test('line A is the one of the Copy of the highest Volume before N', () => {
    const lineC = [1, 2, 3].map((n) => volume(n, 'A', { isbn: isbn(`979100000${n}00`), publisher: 'Other' }));
    const each = library({ copies: [...owns(lineC, 1), ...owns(lineA, 2)] });

    const collected = collectedVolumes(switched, each, new Map([...lines, ...byIsbn(lineC)]), new Map([...editions, ...lineC.map((each) => [each.isbn, each] as const)]));

    expect(collected?.[0].isbn).toBe(lineA[0].isbn);
  });

  test('no Copy before N: line B for every Volume', () => {
    expect(collectedVolumes(switched, library(), lines, editions)).toBe(lineB);
  });

  test('line A not asked yet (offline): only line B from N on, so no Edition of the wrong line is suggested', () => {
    const each = library({ copies: owns(lineA, 1, 2) });

    expect(collectedVolumes(switched, each, byIsbn(lineB), editions)?.map(({ volume: n }) => n)).toEqual([4, 5, 6]);
  });

  test('a followed Edition Line the Catalog could not give: undefined', () => {
    expect(collectedVolumes(follow(), library(), new Map(), editions)).toBeUndefined();
  });

  test('a fromVolume that is not a number counts as no switch', () => {
    expect(collectedVolumes(follow({ fromVolume: 'IV' }), library({ copies: owns(lineB, 1) }), lines, editions)).toBe(lineA);
  });

  test('the Catalog is asked for the followed line, and after a switch for the Copies and line A, once', async () => {
    const asked: string[] = [];
    const ask = {
      volumes: (isbn: string) => {
        asked.push(`volumes ${isbn}`);
        return Promise.resolve([...lines.values()].find((each) => each.some((v) => v.isbn === isbn)));
      },
      editions: (isbns: string[]) => {
        asked.push(`editions ${isbns.length}`);
        return Promise.resolve(new Map([...editions].filter(([each]) => isbns.includes(each))));
      },
    };
    const each = library({ copies: owns(lineA, 1, 2) });
    const known = { lines: new Map<string, Edition[]>(), editions: new Map<string, Edition>() };

    await askCollected([follow()], each, known.lines, known.editions, ask);
    expect(asked).toEqual([`volumes ${lineA[0].isbn}`]);

    await askCollected([switched], each, known.lines, known.editions, ask);
    await askCollected([switched], each, known.lines, known.editions, ask);
    // Line A is asked through the reader's Copy of Volume 2, the highest one before 4.
    expect(asked).toEqual([`volumes ${lineA[0].isbn}`, `volumes ${lineB[0].isbn}`, 'editions 2', `volumes ${lineA[1].isbn}`]);
    expect(collectedVolumes(switched, each, known.lines, known.editions)?.map(({ volume: n }) => n)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('Missing Volumes after a switch come from line A before N and from line B from N on', () => {
    const each = library({ copies: [...owns(lineA, 1, 2), ...owns(lineB, 6)] });

    const missing = missingVolumes(collectedVolumes(switched, each, lines, editions)!, each);

    expect(missing.map(({ isbn }) => isbn)).toEqual([lineA[2].isbn, lineB[3].isbn, lineB[4].isbn]);
  });
});

describe('Follow, switch Edition Line, drop', () => {
  test('following a Series saves one record in the Edition Line of the Volume', async () => {
    const { space, stored } = memorySpace();

    await saveFollow(space, followSeries(lineA[2], undefined, now)!);

    expect(stored(followCollection).map(({ rkey, value }) => [rkey, value])).toEqual([
      [
        blacksad.id,
        { $type: followCollection, series: blacksad.id, anchorIsbn: lineA[2].isbn, status: 'following', updatedAt: now.toISOString(), since: now.toISOString() },
      ],
    ]);
  });

  test('following a dropped Series again keeps its Edition Line, its switch and its dismissed Volumes, and starts again today', () => {
    const dropped = follow({ anchorIsbn: lineB[0].isbn, fromVolume: '4', status: 'dropped', since: '2025-01-01T00:00:00.000Z', dismissed: ['5'] });

    expect(followSeries(lineA[0], dropped, now)).toEqual({ ...dropped, status: 'following', updatedAt: now.toISOString(), since: now.toISOString() });
  });

  test('an Edition of no Series cannot be followed', () => {
    expect(followSeries(volume(1, 'A', { series: null }), undefined, now)).toBeUndefined();
  });

  test('dropping keeps the Edition Line, so following again needs no new choice', () => {
    expect(dropSeries(follow(), now)).toEqual({ ...follow(), status: 'dropped', updatedAt: now.toISOString() });
  });

  test('switching from Volume N: the anchor is that Edition, fromVolume is N, and the record matches its lexicon', () => {
    const result = switchLine(follow(), lineB[3], lineA, now);

    expect(result).toEqual({ follow: { ...follow(), anchorIsbn: lineB[3].isbn, fromVolume: '4', updatedAt: now.toISOString() } });
    expect(() => lexicons.assertValidRecord(followCollection, { $type: followCollection, ...('follow' in result ? result.follow : {}) })).not.toThrow();
  });

  test('switching keeps the day the reader started to follow and the Volumes they dismissed', () => {
    const result = switchLine(follow({ since: '2026-12-01T09:00:00.000Z', dismissed: ['6'] }), lineB[3], lineA, now);

    expect(result).toMatchObject({ follow: { since: '2026-12-01T09:00:00.000Z', dismissed: ['6'] } });
  });

  test('switching from Volume 1 collects the new line from the start: no fromVolume', () => {
    expect(switchLine(follow({ fromVolume: '4' }), lineB[0], lineA, now)).toEqual({
      follow: { series: blacksad.id, anchorIsbn: lineB[0].isbn, status: 'following', updatedAt: now.toISOString() },
    });
  });

  test('switching refuses an unknown Edition, another Series, the same line and an Edition with no Volume number', () => {
    expect(switchLine(follow(), undefined, lineA, now)).toEqual({ problem: 'unknown' });
    expect(switchLine(follow(), volume(4, 'B', { series: { id: 'wd:Q9', title: 'Other', sameAs: [] } }), lineA, now)).toEqual({ problem: 'other-series' });
    expect(switchLine(follow(), lineA[3], lineA, now)).toEqual({ problem: 'same-line' });
    expect(switchLine(follow(), volume(4, 'B', { volumes: [], volume: null }), lineA, now)).toEqual({ problem: 'no-volume' });
  });

  test('abandoning a Volume of a Followed Series suggests dropping it; nothing else does', () => {
    const followed = library({ follows: [{ rkey: blacksad.id, value: follow() }] });
    const dropped = library({ follows: [{ rkey: blacksad.id, value: follow({ status: 'dropped' }) }] });

    expect(suggestsDrop(lineA[2], 'abandoned', followed)).toBe(true);
    expect(suggestsDrop(lineA[2], 'read', followed)).toBe(false);
    expect(suggestsDrop(lineA[2], 'paused', followed)).toBe(false);
    expect(suggestsDrop(lineA[2], 'abandoned', dropped)).toBe(false);
    expect(suggestsDrop(lineA[2], 'abandoned', library())).toBe(false);
    expect(suggestsDrop(undefined, 'abandoned', followed)).toBe(false);
  });
});

describe('A follow saved under an older identifier of the Series (same_as, ADR 0010)', () => {
  // The Catalog minted this identifier first, then learned Wikidata's: it now
  // answers wd:Q1000001, same as the minted one. The record keeps its key.
  const minted = 'atomes:catalog.test:01M750SM80AX373XJ01DSVNDXC';
  const linked = { ...blacksad, sameAs: [minted] };
  const linkedA = lineA.map((each) => ({ ...each, series: linked }));
  const linkedB = lineB.map((each) => ({ ...each, series: linked }));
  const old = (change: Partial<Follow> = {}) => follow({ series: minted, ...change });

  test('switching Edition Line keeps the identifier the follow was saved with', () => {
    expect(switchLine(old(), linkedB[3], linkedA, now)).toEqual({
      follow: { series: minted, anchorIsbn: linkedB[3].isbn, fromVolume: '4', status: 'following', updatedAt: now.toISOString() },
    });
  });

  test('after a switch, the Volumes before it come from the earlier Edition Line', () => {
    const switched = old({ anchorIsbn: linkedB[3].isbn, fromVolume: '4' });
    const linkedEditions = new Map([...linkedA, ...linkedB].map((each) => [each.isbn, each]));

    const collected = collectedVolumes(switched, library({ copies: owns(linkedA, 1, 3) }), byIsbn(linkedA, linkedB), linkedEditions);

    expect(collected?.map(({ isbn: one }) => one)).toEqual([...linkedA.slice(0, 3), ...linkedB.slice(3)].map(({ isbn: one }) => one));
  });

  test('abandoning a Volume suggests dropping the Series', () => {
    expect(suggestsDrop(linkedA[2], 'abandoned', library({ follows: [{ rkey: minted, value: old() }] }))).toBe(true);
  });
});

describe('Each spine carries its Edition', () => {
  const omnibus = volume(1, 'A', { isbn: isbn('979109999097'), volumes: [1, 2], work: { id: 'wd:Q2999999', title: 'Blacksad 1-2' } });

  test('a Volume of one printing: that Edition', () => {
    expect(seriesStanding(lineA, library()).spines.map(({ edition }) => edition.isbn)).toEqual(lineA.map(({ isbn: one }) => one));
  });

  test('a Volume not owned: its single printing before the omnibus', () => {
    expect(seriesStanding([omnibus, ...lineA], library()).spines[0].edition.isbn).toBe(lineA[0].isbn);
  });

  test('a Volume owned in one printing: that printing; else the one read', () => {
    const reprint = volume(3, 'A', { isbn: isbn('979109999099'), work: { id: 'wd:Q2999998', title: 'Blacksad 3' } });

    const standing = seriesStanding([omnibus, ...lineA, reprint], library({ copies: [copy(omnibus)], readingStatuses: [status(reprint, 'read')] }));

    expect(standing.spines.slice(0, 3).map(({ edition }) => edition.isbn)).toEqual([omnibus.isbn, omnibus.isbn, reprint.isbn]);
  });
});

describe('Series cover rule', () => {
  const covered = (n: number) => volume(n, 'A', { cover: `https://covers.test/${n}.jpg` });

  test('the cover of Volume 1', () => {
    expect(seriesCover([covered(3), covered(1), covered(2)])?.isbn).toBe(lineA[0].isbn);
  });

  test('Volume 1 with no cover: the lowest Volume with a cover', () => {
    expect(seriesCover([lineA[0], lineA[1], covered(4), covered(3)])?.isbn).toBe(lineA[2].isbn);
  });

  test('no Volume with a cover: Volume 1, which shows the default cover', () => {
    const cover = seriesCover([lineA[2], lineA[0], lineA[1]]);

    expect(cover?.isbn).toBe(lineA[0].isbn);
    expect(cover?.cover).toBeNull();
  });

  test('a Series whose Volumes have no number: the first Edition; no Edition: none', () => {
    const special = volume(0, 'A', { volumes: [], volume: null });

    expect(seriesCover([special])?.isbn).toBe(special.isbn);
    expect(seriesCover([])).toBeUndefined();
  });

  test('an omnibus of Volumes 1 and 2 with a cover is the cover of Volume 1', () => {
    const omnibus = volume(1, 'A', { isbn: isbn('979109999097'), volumes: [1, 2], cover: 'https://covers.test/1-2.jpg' });

    expect(seriesCover([lineA[0], omnibus, covered(2)])?.isbn).toBe(omnibus.isbn);
  });
});

describe('The cover of the Series page: the latest Volume the reader owns', () => {
  test('the printing the reader owns of their highest Volume, even with no cover', () => {
    const covered = lineA.map((each) => ({ ...each, cover: `https://covers.test/${each.isbn}.jpg` }));
    const reprint = volume(3, 'A', { isbn: isbn('979109999099'), work: { id: 'wd:Q2999998', title: 'Blacksad 3' } });

    expect(latestOwned([...covered, reprint], library({ copies: [...owns(covered, 1), copy(reprint)] }))?.isbn).toBe(reprint.isbn);
  });

  test('an omnibus owned counts for each of its Volumes', () => {
    const omnibus = volume(5, 'A', { isbn: isbn('979109999097'), volumes: [5, 6], work: { id: 'wd:Q2999999', title: 'Blacksad 5-6' } });

    expect(latestOwned([...lineA, omnibus], library({ copies: [...owns(lineA, 1), copy(omnibus)] }))?.isbn).toBe(omnibus.isbn);
  });

  test('no Volume owned: none (the page shows the Series cover)', () => {
    expect(latestOwned(lineA, library())).toBeUndefined();
  });
});

// Glossary: Volume from another edition (CORE-227). The reader follows line A
// and has Volume 3 in line B only: line B's Volume 3 has its own Work.
describe('A Volume from another edition', () => {
  const counted = follow({ otherEditions: [lineB[2].isbn] });
  const withB3 = library({ copies: [...owns(lineA, 1, 2, 4), ...owns(lineB, 3)] });
  const filled = (each: Library, record = counted) => otherEditionVolumes(lineA, record, each, editions);

  test('counted by the reader, it fills its Volume: owned, not missing, not on To Buy, with its own Edition on the spine', () => {
    const others = filled(withB3);

    expect([...others]).toEqual([[3, lineB[2]]]);
    const standing = seriesStanding(lineA, withB3, others);
    expect(standing).toMatchObject({ owned: 4, missing: [] });
    expect(standing.spines[2]).toEqual({ volume: 3, state: 'owned', edition: lineB[2] });
    expect(notOwnedVolumes(lineA, withB3, others).map(({ volume: n }) => n)).toEqual([5, 6]);
    expect(missingVolumes(lineA, withB3, others)).toEqual([]);
  });

  test('not counted, the same Copy fills nothing: Volume 3 is missing', () => {
    expect(filled(withB3, follow()).size).toBe(0);
    expect(missingVolumes(lineA, withB3).map(({ volume: n }) => n)).toEqual([3]);
  });

  test('its Copy deleted, the Volume is not filled any more, with no clean-up of the follow', () => {
    const deleted = library({ copies: owns(lineA, 1, 2, 4) });

    expect(filled(deleted).size).toBe(0);
    expect(seriesStanding(lineA, deleted, filled(deleted)).missing.map(({ volume: n }) => n)).toEqual([3]);
  });

  test('an omnibus never fills a Volume, nor an Edition of another Series, nor one the Catalog does not give', () => {
    const omnibus = volume(3, 'B', { isbn: isbn('978150670099'), volumes: [3, 4] });
    const otherSeries = volume(3, 'B', { isbn: isbn('978150670098'), series: { id: 'wd:Q999', title: 'Other', sameAs: [] } });
    const unknown = isbn('978150670097');
    const each = library({ copies: [...owns(lineA, 1, 2, 4), copy(omnibus), copy(otherSeries), { ...copy(lineB[2]), value: { ...copy(lineB[2]).value, isbn: unknown } }] });
    const known = new Map([...editions, [omnibus.isbn, omnibus], [otherSeries.isbn, otherSeries]]);

    const others = otherEditionVolumes(lineA, follow({ otherEditions: [omnibus.isbn, otherSeries.isbn, unknown] }), each, known);

    expect(others.size).toBe(0);
  });

  test('a Volume owned in the line itself is never filled: its own printing shows', () => {
    const both = library({ copies: [...withB3.copies, ...owns(lineA, 3)] });

    expect(filled(both).size).toBe(0);
    expect(seriesStanding(lineA, both, filled(both)).spines[2].edition).toEqual(lineA[2]);
  });

  test('a Copy that owns a Volume of the line through a shared Work fills it with no question, and shows its own Edition', () => {
    const shared: Saved<Copy> = { rkey: 'copy-shared', value: { isbn: lineB[2].isbn, works: [lineA[2].work.id], createdAt: '2026-11-06T11:00:00.000Z' } };
    const each = library({ copies: [...owns(lineA, 1, 2, 4), shared] });

    const others = otherEditionVolumes(lineA, follow(), each, editions);

    expect([...others]).toEqual([[3, lineB[2]]]);
    expect(seriesStanding(lineA, each, others).spines[2]).toMatchObject({ state: 'owned', edition: lineB[2] });
    // Not a follow at all (the Series page of a Series not followed): the same.
    expect([...otherEditionVolumes(lineA, undefined, each, editions)]).toEqual([[3, lineB[2]]]);
  });

  test('its read state is the one of its own Work: the two Works keep their own Reading Status', () => {
    const readB = library({ ...withB3, readingStatuses: [status(lineB[2], 'read')] });
    const readA = library({ ...withB3, readingStatuses: [status(lineA[2], 'read')] });

    expect(seriesStanding(lineA, readB, filled(readB)).spines[2].state).toBe('read');
    expect(seriesStanding(lineA, readA, filled(readA)).spines[2].state).toBe('owned');
  });

  test('the cover of the Series page is that Edition when it is the latest Volume owned', () => {
    const each = library({ copies: [...owns(lineA, 1, 2), ...owns(lineB, 3)] });

    expect(latestOwned(lineA, each, filled(each))).toEqual(lineB[2]);
  });

  test('a new choice for the same Volume number replaces the old one; another number stays', () => {
    const reprint = volume(3, 'B', { isbn: isbn('978150670090') });
    const known = new Map([...editions, [reprint.isbn, reprint]]);
    const before = follow({ otherEditions: [lineB[2].isbn, lineB[4].isbn] });

    const after = countOtherEdition(before, reprint, known, now);

    expect(after).toEqual({ ...before, otherEditions: [lineB[4].isbn, reprint.isbn], updatedAt: now.toISOString() });
  });

  test('an ISBN the device does not know stays in the list; of two for one number, the later one fills it', () => {
    const reprint = volume(3, 'B', { isbn: isbn('978150670090') });
    const after = countOtherEdition(counted, reprint, new Map(), now);
    const each = library({ copies: [...withB3.copies, copy(reprint)] });

    expect(after.otherEditions).toEqual([lineB[2].isbn, reprint.isbn]);
    expect(otherEditionVolumes(lineA, after, each, new Map([...editions, [reprint.isbn, reprint]])).get(3)).toEqual(reprint);
  });

  test('"Do not count it" removes the ISBN; with none left, the follow has no list', () => {
    const two = follow({ otherEditions: [lineB[2].isbn, lineB[4].isbn] });

    expect(uncountOtherEdition(two, lineB[2].isbn, now).otherEditions).toEqual([lineB[4].isbn]);
    const none = uncountOtherEdition(counted, lineB[2].isbn, now);
    expect(none).toEqual({ ...follow(), updatedAt: now.toISOString() });
    expect('otherEditions' in none).toBe(false);
  });

  test('switching Edition Line, following again and dropping keep the list: the rule runs on each display', () => {
    const switched = switchLine(counted, lineB[3], lineA, now);

    expect('follow' in switched && switched.follow.otherEditions).toEqual([lineB[2].isbn]);
    expect(dropSeries(counted, now).otherEditions).toEqual([lineB[2].isbn]);
    expect(followSeries(lineA[0], dropSeries(counted, now), now)?.otherEditions).toEqual([lineB[2].isbn]);
  });

  test('a follow with Volumes from another edition matches its lexicon', async () => {
    const { space, stored } = memorySpace();

    await saveFollow(space, counted);

    expect(() => lexicons.assertValidRecord(followCollection, stored(followCollection)[0].value)).not.toThrow();
  });

  test('the Catalog is asked for the Editions the rule needs: the counted Copies and the Copies of a shared Work', async () => {
    const shared: Saved<Copy> = { rkey: 'copy-shared', value: { isbn: lineB[4].isbn, works: [lineA[4].work.id], createdAt: '2026-11-06T11:00:00.000Z' } };
    const each = library({ copies: [...withB3.copies, shared, ...owns(lineB, 6)] });
    const asked: string[][] = [];
    const ask = {
      volumes: (one: string) => Promise.resolve(lines.get(one)),
      editions: (isbns: string[]) => {
        asked.push(isbns);
        return Promise.resolve(new Map([...editions].filter(([one]) => isbns.includes(one))));
      },
    };
    const known = { lines: new Map<string, Edition[]>(), editions: new Map<string, Edition>() };

    expect(otherEditionIsbns(lineA, counted, each)).toEqual([lineB[2].isbn, lineB[4].isbn]);
    await askCollected([counted], each, known.lines, known.editions, ask);
    await askCollected([counted], each, known.lines, known.editions, ask);

    // Line B's Volume 6 is neither counted nor of a shared Work: not asked. Asked once.
    expect(asked).toEqual([[lineB[2].isbn, lineB[4].isbn]]);
    expect([...otherEditionVolumes(lineA, counted, each, known.editions).keys()]).toEqual([5, 3]);
  });
});

describe('Quick Add asks "Count it as Volume n of the line?"', () => {
  const followed = follow();
  const added = (...copies: Saved<Copy>[]) => library({ copies: [...owns(lineA, 1, 2), ...copies], follows: [{ rkey: blacksad.id, value: followed }] });

  test('for a single Volume from another line, of a number the line has and the reader owns in no printing', () => {
    expect(countQuestion(lineB[2], followed, lineA, added(copy(lineB[2])))).toBe(3);
  });

  test('not when the line\'s Volume is owned, by ISBN or through a shared Work', () => {
    const shared: Saved<Copy> = { rkey: 'copy-shared', value: { isbn: lineB[2].isbn, works: [lineA[2].work.id], createdAt: '2026-11-06T11:00:00.000Z' } };

    expect(countQuestion(lineB[2], followed, lineA, added(copy(lineB[2]), ...owns(lineA, 3)))).toBeUndefined();
    expect(countQuestion(lineB[2], followed, lineA, added(shared))).toBeUndefined();
  });

  test('not for an omnibus, an Edition of the line, another Series, a Dropped Series, nor an ISBN counted already', () => {
    const omnibus = volume(3, 'B', { isbn: isbn('978150670099'), volumes: [3, 4] });
    const otherSeries = volume(3, 'B', { series: { id: 'wd:Q999', title: 'Other', sameAs: [] } });

    expect(countQuestion(omnibus, followed, lineA, added(copy(omnibus)))).toBeUndefined();
    expect(countQuestion(lineA[2], followed, lineA, added(copy(lineA[2])))).toBeUndefined();
    expect(countQuestion(otherSeries, followed, lineA, added(copy(otherSeries)))).toBeUndefined();
    expect(countQuestion(lineB[2], dropSeries(followed, now), lineA, added(copy(lineB[2])))).toBeUndefined();
    expect(countQuestion(lineB[2], follow({ otherEditions: [lineB[2].isbn] }), lineA, added(copy(lineB[2])))).toBeUndefined();
  });

  test('not for a number the line does not have', () => {
    expect(countQuestion(lineB[5], followed, lineA.slice(0, 5), added(copy(lineB[5])))).toBeUndefined();
  });
});

describe('"I have it in another edition" in the Volume sheet', () => {
  test('lists the reader\'s single-Volume Copies of that number in the Series, out of the line', () => {
    const omnibus = volume(3, 'B', { isbn: isbn('978150670099'), volumes: [3, 4] });
    const each = library({ copies: [...owns(lineA, 1, 2), ...owns(lineB, 3, 4), copy(lineB[2]), copy(omnibus)] });
    const known = new Map([...editions, [omnibus.isbn, omnibus]]);

    expect(otherEditionChoices(3, lineA, follow(), each, known)).toEqual([lineB[2]]);
    expect(otherEditionChoices(5, lineA, follow(), each, known)).toEqual([]);
  });
});

describe('The Volumes before and after a book, in the Library (Book page)', () => {
  const neighbours = (edition: Edition, chosen: Library, known = editions) => {
    const { previous, next } = seriesNeighbours(edition.work.id, chosen, known);
    return [previous?.volume, next?.volume];
  };

  test('the nearest Volume of the same Series on each side, owned or only read; a gap is skipped', () => {
    const reader = library({ copies: owns(lineA, 1, 3), readingStatuses: [status(lineA[5], 'read')] });
    expect(neighbours(lineA[2], reader)).toEqual([1, 6]);
    expect(seriesNeighbours(lineA[2].work.id, reader, editions).next?.work).toBe(lineA[5].work.id);
  });

  test('none before the first or after the last; none for a book with no Volume number or no Series', () => {
    const reader = library({ copies: owns(lineA, 1, 2) });
    expect(neighbours(lineA[0], reader)).toEqual([undefined, 2]);
    expect(neighbours(lineA[1], reader)).toEqual([1, undefined]);
    const loose = volume(4, 'A', { volume: null, volumes: [] });
    expect(neighbours(loose, library({ copies: [copy(loose), ...owns(lineA, 1)] }), new Map([[loose.isbn, loose], [lineA[0].isbn, lineA[0]]]))).toEqual([undefined, undefined]);
  });

  test('at one Volume number in two Edition Lines, the book of the same publisher comes first', () => {
    const reader = library({ copies: [...owns(lineA, 2), ...owns(lineB, 1, 3), ...owns(lineA, 3)] });
    const { previous, next } = seriesNeighbours(lineA[1].work.id, reader, editions);
    expect([previous?.work, next?.work]).toEqual([lineB[0].work.id, lineA[2].work.id]);
  });

  test('an omnibus stands for all its Volumes: the next book after Volumes 1-3 is Volume 4', () => {
    const omnibus = volume(1, 'A', { isbn: isbn('979109999900'), work: { id: 'wd:Q2999999', title: 'Blacksad 1-3' }, volume: null, volumes: [1, 2, 3] });
    const known = new Map([...editions, [omnibus.isbn, omnibus]]);
    const reader = library({ copies: [copy(omnibus), ...owns(lineA, 4)] });
    expect(neighbours(omnibus, reader, known)).toEqual([undefined, 4]);
    expect(neighbours(lineA[3], reader, known)).toEqual([1, undefined]);
  });
});
