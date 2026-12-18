import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { createHidden, handleHiddenRequest, type Hidden } from './hidden';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
let hidden: Hidden;

beforeEach(() => {
  hidden = createHidden(openDatabase(':memory:', librarySteps));
});

const put = (account: AccountId, body: unknown) =>
  handleHiddenRequest(new Request('https://atomes.test/api/hidden', { method: 'PUT', body: JSON.stringify(body) }), { account, hidden });

describe('the Hidden marks of an Account', () => {
  test('a mark is kept for its Account only, and shows again when removed', async () => {
    expect((await put(julie, { kind: 'work', id: 'wd:Q1', hidden: true })).status).toBe(200);
    await put(julie, { kind: 'series', id: 'wd:Q2', hidden: true });
    await put(julie, { kind: 'label', id: 'rkey1', hidden: true });

    expect(hidden.marks(julie)).toEqual({ works: ['wd:Q1'], series: ['wd:Q2'], labels: ['rkey1'] });
    expect(hidden.marks(paul)).toEqual({ works: [], series: [], labels: [] });

    await put(julie, { kind: 'work', id: 'wd:Q1', hidden: false });
    expect(hidden.marks(julie).works).toEqual([]);
  });

  test('a mark keeps the name the reader saw, for their list', async () => {
    await put(julie, { kind: 'series', id: 'wd:Q2', hidden: true, name: ' One Piece ' });

    expect(hidden.items(julie)).toEqual([{ kind: 'series', id: 'wd:Q2', name: 'One Piece' }]);
  });

  test('the same mark twice is one mark', async () => {
    await put(julie, { kind: 'work', id: 'wd:Q1', hidden: true });
    await put(julie, { kind: 'work', id: 'wd:Q1', hidden: true });

    expect(hidden.marks(julie).works).toEqual(['wd:Q1']);
  });

  test('a mark that names no Work, Series or Label is refused', async () => {
    expect((await put(julie, { kind: 'work', id: 'nonsense', hidden: true })).status).toBe(400);
    expect((await put(julie, { kind: 'person', id: 'wd:Q1', hidden: true })).status).toBe(400);
    expect((await put(julie, { kind: 'label', id: '', hidden: true })).status).toBe(400);
    expect((await put(julie, { kind: 'work', id: 'wd:Q1' })).status).toBe(400);
  });

  test('GET answers the marks of the Account of the session', async () => {
    hidden.set(julie, 'work', 'wd:Q1', true);
    const response = await handleHiddenRequest(new Request('https://atomes.test/api/hidden'), { account: paul, hidden });

    expect(await response.json()).toEqual({ works: [], series: [], labels: [], items: [] });
  });

  test('an Account delete forgets its marks only', () => {
    hidden.set(julie, 'work', 'wd:Q1', true);
    hidden.set(paul, 'work', 'wd:Q1', true);
    hidden.forget(julie);

    expect(hidden.marks(julie).works).toEqual([]);
    expect(hidden.marks(paul).works).toEqual(['wd:Q1']);
  });
});
