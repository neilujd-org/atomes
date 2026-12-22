import { readdir, readFile } from 'node:fs/promises';
import { parseLexiconDoc } from '@atproto/lexicon';
import { expect, test } from 'vitest';
import { copyCollection } from './copy';
import { followCollection } from './follow';
import { goalCollection } from './goal';
import { labelCollection } from './label';
import { loanCollection } from './loan';
import { noteCollection } from './note';
import { lexicons } from './records';
import { profileCollection, profileLexicons, publishedProfile } from './profile-record';
import { allPartsOff } from './visible';
import { readingStatusCollection } from './reading-status';
import { toBuyCollection } from './to-buy';

// The files `bun scripts/publish-lexicons.ts` publishes.
async function lexiconFiles() {
  const dir = new URL('../../../lexicons/app/atomes/', import.meta.url);
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json'));
  return Promise.all(
    names.map(async (name) => ({ name, doc: parseLexiconDoc(JSON.parse(await readFile(new URL(name, dir), 'utf8'))) })),
  );
}

test('every lexicon file is a valid lexicon whose id matches its path', async () => {
  for (const { name, doc } of await lexiconFiles()) {
    expect(doc.id).toBe(`app.atomes.${name.replace(/\.json$/, '')}`);
  }
});

// The server accepts these types only.
const libraryTypes = [copyCollection, followCollection, goalCollection, labelCollection, loanCollection, noteCollection, readingStatusCollection, toBuyCollection].sort();

test('the loaded lexicons are exactly the Library record types', async () => {
  const docs = (await lexiconFiles()).map(({ doc }) => doc).filter((doc) => doc.id !== profileCollection);

  expect(docs.every((doc) => doc.defs.main?.type === 'record')).toBe(true);
  expect(docs.map((doc) => doc.id).sort()).toEqual(libraryTypes);
});

// ADR 0010, amendment 2026-11-09: Loans replace Lent To, so who has a Copy has one source.
test('a Copy no longer says who has it: Loans do', async () => {
  const copy = (await lexiconFiles()).find(({ doc }) => doc.id === copyCollection)?.doc.defs.main;

  expect(copy?.type === 'record' && Object.keys(copy.record.properties ?? {})).not.toContain('lentTo');
});

// ADR 0022, "Hosting": the Profile record is published, never a Library record.
test('app.atomes.profile is a lexicon file but never a Library record type', () => {
  expect([...lexicons].map((doc) => doc.id)).not.toContain(profileCollection);
  expect(lexicons.getDef(profileCollection)).toBeUndefined();
});

test('app.atomes.profile validates the record the server publishes', () => {
  const record = publishedProfile('Julien', { ...allPartsOff, owned: true, loans: true }, new Date('2026-12-18T10:00:00.000Z'));

  expect(() => profileLexicons.assertValidRecord(profileCollection, record)).not.toThrow();
  expect(record.parts).toEqual({ owned: true, statuses: false, toBuy: false, follows: false, statistics: false });
  expect(JSON.stringify(record)).not.toMatch(/loan/i);
});

test('app.atomes.profile refuses a record with no display name or a too long one', () => {
  const record = publishedProfile('x', allPartsOff, new Date());

  expect(() => profileLexicons.assertValidRecord(profileCollection, { ...record, displayName: '' })).toThrow();
  expect(() => profileLexicons.assertValidRecord(profileCollection, { ...record, displayName: 'x'.repeat(41) })).toThrow();
  expect(() => profileLexicons.assertValidRecord(profileCollection, { ...record, parts: undefined })).toThrow();
});

// ATO-235: earlier reads are optional, so a record saved before stays valid; the list has a bound.
test('a Reading Status holds at most 100 earlier reads, each with datetime days only', () => {
  const record = { $type: readingStatusCollection, work: 'isbn:9782723478991', isbn: '9782723478991', status: 'reading', updatedAt: '2026-12-07T12:00:00.000Z' };
  const read = { startedAt: '2026-11-01T00:00:00.000Z', finishedAt: '2026-11-04T00:00:00.000Z' };
  const valid = (value: object) => () => lexicons.assertValidRecord(readingStatusCollection, value);

  expect(valid(record)).not.toThrow();
  expect(valid({ ...record, earlierReads: [read, {}] })).not.toThrow();
  expect(valid({ ...record, earlierReads: Array.from({ length: 101 }, () => read) })).toThrow();
  expect(valid({ ...record, earlierReads: [{ finishedAt: 'last summer' }] })).toThrow();
  expect(valid({ ...record, earlierReads: 'twice' })).toThrow();
});

// ATO-234: the rating is optional, so a record saved before stays valid.
test('a Reading Status rating is a whole number from 1 to 10', () => {
  const record = { $type: readingStatusCollection, work: 'isbn:9782723478991', isbn: '9782723478991', status: 'unread', updatedAt: '2026-12-07T12:00:00.000Z' };
  const valid = (rating: unknown) => () => lexicons.assertValidRecord(readingStatusCollection, { ...record, rating });

  expect(valid(1)).not.toThrow();
  expect(valid(10)).not.toThrow();
  for (const bad of [0, 11, 3.5, '7']) expect(valid(bad)).toThrow();
});
