import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import { noMarks } from '../library/hidden';
import type { AccountId } from './accounts';
import { answerGiftCheck, type GiftAnswerDeps } from './gift-check-answer';

const account = 'account-julie' as AccountId;
const at = '2026-11-01T00:00:00.000Z';
const volume = (isbn: string, n: number): Edition =>
  ({ isbn, title: `Vol ${n}`, work: { id: `wd:Q${n}`, title: `Vol ${n}` }, series: { id: 'wd:S1', title: 'S', sameAs: [] }, volumes: [n], volume: n, publisher: null, language: 'fr', authors: [] }) as unknown as Edition;
const line = [volume('9782723478991', 1), volume('9782723479004', 2), volume('9782723479011', 3)];

const deps = (records: Record<string, unknown[]>): GiftAnswerDeps => ({
  records: (_, collection) => (records[collection] ?? []).map((value, index) => ({ rkey: `${collection}${index}`, value })),
  marks: () => noMarks,
  stored: (isbn) => line.find((each) => each.isbn === isbn),
  volumes: () => Promise.resolve(line),
});
const records = {
  'app.atomes.copy': [{ isbn: '9782723478991', works: ['wd:Q1'], createdAt: at }],
  'app.atomes.follow': [{ series: 'wd:S1', anchorIsbn: '9782723478991', status: 'following', updatedAt: at }],
};

describe('the answer from a stored Library', () => {
  test('a Volume of a Followed Series the reader does not own is wanted', async () => {
    expect(await answerGiftCheck(deps(records), account, '9782723479004')).toBe('wants-it');
  });

  test('an owned Edition is had; a Volume of no Followed Series is not', async () => {
    expect(await answerGiftCheck(deps(records), account, '9782723478991')).toBe('has-it');
    expect(await answerGiftCheck(deps({ 'app.atomes.copy': records['app.atomes.copy'] }), account, '9782723479004')).toBe('does-not-have');
  });
});
