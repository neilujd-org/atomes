import { beforeEach, describe, expect, test } from 'vitest';
import { publicRepo, RateLimitedError } from './public-repo';
import { fakePublicRepo } from './public-repo.fake';

const did = 'did:plc:owner';
const collection = 'app.atomes.readingStatus';
const allowed = ['app.atomes.readingStatus', 'app.atomes.follow', 'app.atomes.label'];
const status = (work: string) => ({ $type: collection, work, isbn: '9782723478991', status: 'read', updatedAt: '2026-11-13T10:00:00.000Z' });

test('puts, lists and deletes records in the public repo of the DID', async () => {
  const pds = fakePublicRepo(did);
  const repo = publicRepo(pds.handler, did, allowed);

  await repo.put(collection, 'wd:Q1', status('wd:Q1'));
  await repo.put(collection, 'wd:Q2', status('wd:Q2'));
  expect(await repo.list(collection)).toEqual([
    { rkey: 'wd:Q2', value: status('wd:Q2') },
    { rkey: 'wd:Q1', value: status('wd:Q1') },
  ]);

  await repo.delete(collection, 'wd:Q1');
  await repo.delete(collection, 'wd:Q1');
  expect([...pds.records.keys()]).toEqual([`${collection}/wd:Q2`]);
});

test('lists every page', async () => {
  const pds = fakePublicRepo(did);
  const repo = publicRepo(pds.handler, did, allowed);
  for (let i = 0; i < 230; i++) pds.records.set(`${collection}/isbn:${String(i).padStart(3, '0')}`, {});

  expect(await repo.list(collection)).toHaveLength(230);
  expect(pds.calls.filter((call) => call.endsWith('listRecords'))).toHaveLength(3);
});

test.each(['app.atomes.copy', 'app.atomes.loan', 'app.atomes.toBuy', 'app.bsky.feed.post'])(
  'never writes %s, which is outside what the caller allows, and calls no PDS',
  async (other) => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);

    await expect(repo.put(other, 'x', { $type: other })).rejects.toThrow();
    await expect(repo.delete(other, 'x')).rejects.toThrow();
    await expect(repo.list(other)).rejects.toThrow();
    expect(pds.calls).toEqual([]);
  },
);

test('a PDS error is thrown with its XRPC error name', async () => {
  const pds = fakePublicRepo(did);
  pds.network.failAfter = 0;

  await expect(publicRepo(pds.handler, did, allowed, { wait: () => Promise.resolve(), now: () => Date.now() }).put(collection, 'wd:Q1', status('wd:Q1'))).rejects.toThrow('InternalServerError');
});

describe('when the PDS limits the writes', () => {
  // Records each pause instead of waiting.
  const pauses: number[] = [];
  const pacing = { wait: (ms: number) => (pauses.push(ms), Promise.resolve()), now: () => Date.now() };
  beforeEach(() => (pauses.length = 0));

  test('a write the PDS refuses twice with 429 is tried again after the time it gives, and written', async () => {
    const pds = fakePublicRepo(did);
    pds.network.refuse = 2;
    pds.network.resetIn = 2;

    await publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'));

    expect(pds.records.get(`${collection}/wd:Q1`)).toEqual(status('wd:Q1'));
    expect(pauses).toHaveLength(2);
    for (const pause of pauses) expect(pause).toBeGreaterThan(500);
    for (const pause of pauses) expect(pause).toBeLessThanOrEqual(3000);
  });

  test('a 5xx answer is tried again with a growing pause, and a lasting one is thrown', async () => {
    const pds = fakePublicRepo(did);
    pds.network.failAfter = 0;

    await expect(publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'))).rejects.toThrow('InternalServerError');
    expect(pauses).toEqual([1000, 2000, 4000, 8000]);
  });

  test('a 429 that lasts throws RateLimitedError, at once when the reset is far', async () => {
    const pds = fakePublicRepo(did);
    pds.network.refuse = Infinity;
    pds.network.resetIn = 3600;

    await expect(publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'))).rejects.toBeInstanceOf(RateLimitedError);
    expect(pauses).toEqual([]);
  });

  test('writes are paced, and stop when less than half of the limit the PDS gives is left', async () => {
    const pds = fakePublicRepo(did);
    pds.network.limit = { points: 10, used: 0 };
    const repo = publicRepo(pds.handler, did, allowed, pacing);

    for (let i = 1; i <= 5; i++) await repo.put(collection, `wd:Q${i}`, status(`wd:Q${i}`));
    await expect(repo.put(collection, 'wd:Q6', status('wd:Q6'))).rejects.toBeInstanceOf(RateLimitedError);

    expect(pds.records.size).toBe(6);
    expect(pauses).toHaveLength(5);
    for (const pause of pauses) expect(pause).toBeGreaterThan(200);
  });

  test('a PDS without rate-limit headers is never stopped', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed, pacing);

    for (let i = 1; i <= 20; i++) await repo.put(collection, `wd:Q${i}`, status(`wd:Q${i}`));
    expect(pds.records.size).toBe(20);
  });
});
