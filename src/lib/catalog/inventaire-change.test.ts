// The change a Series Correction makes on Inventaire (ATO-202): a pure
// function of the Correction and what Inventaire shows.
import { describe, expect, test } from 'vitest';
import { planChange, planToken, type Seen, type Wanted } from './inventaire-change';

const onePiece: Wanted = { seriesIds: ['bnf:cb1', 'wd:Q673'], title: 'One Piece', volume: 56 };
const work = (claims: { series?: string[]; ordinal?: string[] }, uri = 'inv:work56') => ({ uri, series: claims.series ?? [], ordinal: claims.ordinal ?? [] });
const seen = (over: Partial<Seen> = {}): Seen => ({ edition: { uri: 'inv:ed56', works: ['inv:work56'] }, work: work({}), others: [], ...over });

describe('planChange', () => {
  test('a Work with no Series and no Volume number gets both, on its inv: URI', () => {
    expect(planChange(onePiece, seen())).toEqual({
      kind: 'send',
      work: 'inv:work56',
      edits: [
        { property: 'wdt:P179', old: null, new: 'wd:Q673' },
        { property: 'wdt:P1545', old: null, new: '56' },
      ],
      unknownOthers: 0,
    });
  });

  test('a Work that already says it is nothing to send, even when Inventaire names the Series by another identifier this Catalog knows', () => {
    expect(planChange({ ...onePiece, seriesIds: ['inv:s1', 'wd:Q673'] }, seen({ work: work({ series: ['wd:Q673'], ordinal: ['56'] }) }))).toEqual({
      kind: 'same',
      work: 'inv:work56',
    });
  });

  test('a wrong Volume number is replaced, with its old value', () => {
    const plan = planChange(onePiece, seen({ work: work({ series: ['wd:Q673'], ordinal: ['65'] }) }));
    expect(plan).toMatchObject({ kind: 'send', edits: [{ property: 'wdt:P1545', old: '65', new: '56' }] });
  });

  test('a Correction with no Volume number never deletes the one Inventaire has', () => {
    const plan = planChange({ ...onePiece, volume: null }, seen({ work: work({ ordinal: ['3'] }) }));
    expect(plan).toMatchObject({ kind: 'send', edits: [{ property: 'wdt:P179', old: null, new: 'wd:Q673' }] });
  });

  test('a half Volume number is sent as Inventaire writes it', () => {
    expect(planChange({ ...onePiece, volume: 5.5 }, seen({ work: work({ series: ['wd:Q673'] }) }))).toMatchObject({
      edits: [{ property: 'wdt:P1545', old: null, new: '5.5' }],
    });
  });

  test('an edition Inventaire does not know, or with no single Work, has nothing to send', () => {
    expect(planChange(onePiece, { others: [] })).toEqual({ kind: 'unknown' });
    expect(planChange(onePiece, seen({ edition: { uri: 'inv:ed56', works: [] }, work: undefined }))).toEqual({ kind: 'no-work' });
    expect(planChange(onePiece, seen({ edition: { uri: 'inv:ed56', works: ['inv:a', 'inv:b'] }, work: undefined }))).toEqual({ kind: 'no-work' });
  });

  test('a Work with several Series or Volume numbers is left to a person', () => {
    expect(planChange(onePiece, seen({ work: work({ series: ['wd:Q1', 'wd:Q2'] }) }))).toEqual({ kind: 'several', property: 'wdt:P179' });
    expect(planChange(onePiece, seen({ work: work({ series: ['wd:Q673'], ordinal: ['1', '2'] }) }))).toEqual({ kind: 'several', property: 'wdt:P1545' });
  });

  test('a Work that holds an Edition this Catalog puts in another Volume or Series is not sent: it holds several Volumes', () => {
    const others = [
      { isbn: '9782723488525', seriesIds: ['wd:Q673'], volume: 1 },
      { isbn: '9780000000001', seriesIds: ['wd:Q673'], volume: 56 },
    ];
    expect(planChange(onePiece, seen({ others }))).toEqual({ kind: 'shared', isbns: ['9782723488525'] });
    expect(planChange(onePiece, seen({ others: [{ isbn: '9780000000001', seriesIds: ['wd:Q99'], volume: 56 }] }))).toEqual({
      kind: 'shared',
      isbns: ['9780000000001'],
    });
  });

  test('other Editions this Catalog does not know are counted, not blocking', () => {
    expect(planChange(onePiece, seen({ others: [{ isbn: null }, { isbn: '9780000000003' }] }))).toMatchObject({ kind: 'send', unknownOthers: 2 });
  });

  test('a wd: Work is never sent: its change comes with the Wikidata page', () => {
    expect(planChange(onePiece, seen({ work: work({ series: ['wd:Q673'], ordinal: ['5'] }, 'wd:Q123') }))).toEqual({
      kind: 'wikidata',
      work: 'wd:Q123',
      page: 'https://www.wikidata.org/wiki/Q123',
      edits: [{ property: 'wdt:P1545', old: '5', new: '56' }],
    });
    expect(planChange(onePiece, seen({ work: work({ series: ['wd:Q673'], ordinal: ['56'] }, 'wd:Q123') }))).toEqual({ kind: 'same', work: 'wd:Q123' });
  });

  test('an inv: Work that gets a wd: Series is sent', () => {
    expect(planChange(onePiece, seen())).toMatchObject({ kind: 'send', work: 'inv:work56' });
  });

  test('a Series with no inv: or wd: identifier needs a Series on Inventaire: the same-title ones are offered', () => {
    const made: Wanted = { seriesIds: ['atomes:host:01J'], title: 'Ma série', volume: 2 };
    const candidates = [{ uri: 'inv:s9', label: 'Ma série' }];
    expect(planChange(made, seen({ candidates }))).toEqual({
      kind: 'send',
      work: 'inv:work56',
      edits: [
        { property: 'wdt:P179', old: null, new: null },
        { property: 'wdt:P1545', old: null, new: '2' },
      ],
      newSeries: { title: 'Ma série', candidates },
      unknownOthers: 0,
    });
  });

  test('a Series made on Inventaire before is used again', () => {
    const made: Wanted = { seriesIds: ['atomes:host:01J'], title: 'Ma série', volume: 2, remembered: 'inv:made' };
    expect(planChange(made, seen({ work: work({ series: ['inv:made'], ordinal: ['2'] }) }))).toEqual({ kind: 'same', work: 'inv:work56' });
  });
});

describe('planToken', () => {
  test('the same plan gives the same token; any change gives another', () => {
    const plan = planChange(onePiece, seen());
    expect(planToken(plan)).toBe(planToken(planChange(onePiece, seen())));
    expect(planToken(plan)).not.toBe(planToken(planChange({ ...onePiece, volume: 57 }, seen())));
  });
});
