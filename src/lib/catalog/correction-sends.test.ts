// The Series Corrections of the admin panel and their send state (ATO-202):
// the three rules of question 3, over the real Catalog and recorded answers.
import { afterEach, describe, expect, test } from 'vitest';
import type { Catalog } from './catalog';
import { createCatalog } from './catalog';
import { recordedFetch } from './recorded.fake';

// Recorded: Rappa 1 and 2 (Crunchyroll), Spy x Family 16 (Kurokawa).
const rappa1 = '9782820355751';
const spyFamily16 = '9791042021030';

const open: Catalog[] = [];
afterEach(() => open.splice(0).forEach((each) => each.close()));

async function setup() {
  let clock = new Date('2026-12-01T10:00:00Z');
  const catalog = createCatalog({ file: ':memory:', fetch: recordedFetch().fetch, host: 'sends.test', accounts: { findDid: () => undefined }, now: () => clock });
  open.push(catalog);
  for (const isbn of [rappa1, spyFamily16]) expect(await catalog.lookup(isbn)).toHaveProperty('found');
  return { catalog, at: (time: string) => (clock = new Date(time)) };
}

const row = (catalog: Catalog, isbn: string) => catalog.sends.list().find((each) => each.isbn === isbn);

describe('the Series Corrections of the admin panel', () => {
  test('are listed newest first, with the Series, Edition Line and Volume before and after, and never their author', async () => {
    const { catalog, at } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    at('2026-12-02T10:00:00Z');
    await catalog.correct(spyFamily16, { anchor: spyFamily16, volume: 61 }, 'account-b');

    const rows = catalog.sends.list();
    expect(rows.map(({ isbn }) => isbn)).toEqual([spyFamily16, rappa1]);
    expect(rows[1]).toMatchObject({
      isbn: rappa1,
      at: '2026-12-01T10:00:00.000Z',
      state: 'not-sent',
      before: { volume: 1, line: { publisher: expect.any(String) as string } },
      after: { volume: 7 },
    });
    expect(rows[1].before?.series?.title).toBe(rows[1].after?.series?.title);
    expect(JSON.stringify(rows)).not.toContain('account-');
  });

  test('a sent Correction keeps its state when it is made again with no change', async () => {
    const { catalog } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    catalog.sends.record(rappa1, { state: 'sent', uri: 'inv:work1', written: [] });

    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-b');

    expect(row(catalog, rappa1)).toMatchObject({ state: 'sent', send: { uri: 'inv:work1' } });
  });

  test('a send keeps the spot of its preview: a change made during the send shows as not sent', async () => {
    const { catalog } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    const previewed = catalog.sends.spot(rappa1);
    await catalog.correct(rappa1, { anchor: rappa1, volume: 8 }, 'account-b');

    catalog.sends.record(rappa1, { state: 'sent', uri: 'inv:work1', written: [] }, previewed);

    expect(row(catalog, rappa1)).toMatchObject({ state: 'not-sent', after: { volume: 8 }, earlier: { uri: 'inv:work1' } });
  });

  test('a changed Correction shows again as not sent, with the date and link of the earlier send', async () => {
    const { catalog, at } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    catalog.sends.record(rappa1, { state: 'sent', uri: 'inv:work1', written: [] });
    at('2026-12-05T10:00:00Z');

    await catalog.correct(rappa1, { anchor: rappa1, volume: 8 }, 'account-a');

    expect(row(catalog, rappa1)).toMatchObject({ state: 'not-sent', earlier: { at: '2026-12-01T10:00:00.000Z', uri: 'inv:work1' } });
  });

  test('after "Back to the sources", a sent Correction stays as removed here, still on Inventaire; a dismissed one goes', async () => {
    const { catalog } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    await catalog.correct(spyFamily16, { anchor: spyFamily16, volume: 61 }, 'account-a');
    catalog.sends.record(rappa1, { state: 'sent', uri: 'inv:work1', written: [] });
    catalog.sends.record(spyFamily16, { state: 'dismissed' });

    catalog.uncorrect(rappa1);
    catalog.uncorrect(spyFamily16);

    expect(catalog.sends.list()).toEqual([expect.objectContaining({ isbn: rappa1, state: 'removed', send: expect.objectContaining({ uri: 'inv:work1' }) as unknown })]);
  });

  test('a failed send keeps its reason and what it wrote', async () => {
    const { catalog } = await setup();
    await catalog.correct(rappa1, { anchor: rappa1, volume: 7 }, 'account-a');
    const written = [{ property: 'wdt:P179' as const, old: null, new: 'inv:s1' }];

    catalog.sends.record(rappa1, { state: 'failed', uri: 'inv:work1', reason: 'refused', written });

    expect(row(catalog, rappa1)).toMatchObject({ state: 'failed', send: { reason: 'refused', written } });
  });

  test('remembers the Series made on Inventaire for a Series of this Catalog', async () => {
    const { catalog } = await setup();
    catalog.sends.rememberSeries('atomes:sends.test:01J', 'inv:made1');
    expect(catalog.sends.seriesUri('atomes:sends.test:01J')).toBe('inv:made1');
    expect(catalog.sends.seriesUri('atomes:sends.test:02J')).toBeUndefined();
  });
});
