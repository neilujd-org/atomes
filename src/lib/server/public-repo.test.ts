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

  await repo.put(collection, 'wd:Q1', status('wd:Q1'), null);
  await repo.put(collection, 'wd:Q2', status('wd:Q2'), null);
  expect((await repo.list(collection)).map(({ rkey, value }) => ({ rkey, value }))).toEqual([
    { rkey: 'wd:Q2', value: status('wd:Q2') },
    { rkey: 'wd:Q1', value: status('wd:Q1') },
  ]);

  await repo.delete(collection, 'wd:Q1');
  await repo.delete(collection, 'wd:Q1');
  expect([...pds.records.keys()]).toEqual([`${collection}/wd:Q2`]);
});

describe('a write names the version it replaces (swapRecord)', () => {
  test('a put gives the CID of the record, the list gives the same, and a get reads one record', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);

    const cid = await repo.put(collection, 'wd:Q1', status('wd:Q1'), null);

    expect(await repo.list(collection)).toEqual([{ rkey: 'wd:Q1', value: status('wd:Q1'), cid }]);
    expect(await repo.get(collection, 'wd:Q1')).toEqual({ value: status('wd:Q1'), cid });
    expect(await repo.get(collection, 'wd:Q2')).toBeUndefined();
  });

  test('a new record (swap null) is refused with InvalidSwap when one is already there', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);
    pds.records.set(`${collection}/wd:Q1`, { ...status('wd:Q1'), status: 'reading' });

    await expect(repo.put(collection, 'wd:Q1', status('wd:Q1'), null)).rejects.toMatchObject({ error: 'InvalidSwap' });
    expect(pds.records.get(`${collection}/wd:Q1`)).toMatchObject({ status: 'reading' });
  });

  test('a put and a delete with an old CID are refused, and the record another writer changed stays', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);
    const old = await repo.put(collection, 'wd:Q1', status('wd:Q1'), null);
    pds.records.set(`${collection}/wd:Q1`, { ...status('wd:Q1'), status: 'reading' });

    await expect(repo.put(collection, 'wd:Q1', { ...status('wd:Q1'), status: 'abandoned' }, old)).rejects.toMatchObject({ error: 'InvalidSwap' });
    await expect(repo.delete(collection, 'wd:Q1', old)).rejects.toMatchObject({ error: 'InvalidSwap' });
    expect(pds.records.get(`${collection}/wd:Q1`)).toMatchObject({ status: 'reading' });
  });

  test('a put with the current CID writes, and gives a new CID', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);
    const old = await repo.put(collection, 'wd:Q1', status('wd:Q1'), null);

    const changed = await repo.put(collection, 'wd:Q1', { ...status('wd:Q1'), status: 'reading' }, old);

    expect(changed).not.toBe(old);
    await repo.delete(collection, 'wd:Q1', changed);
    expect(pds.records.size).toBe(0);
  });

  test('a write whose answer was lost is tried again, and the PDS takes the same record as done', async () => {
    const pds = fakePublicRepo(did);
    pds.network.lostAnswers = 1;
    const repo = publicRepo(pds.handler, did, allowed, { wait: () => Promise.resolve(), now: () => Date.now() });

    const cid = await repo.put(collection, 'wd:Q1', status('wd:Q1'), null);

    expect(await repo.get(collection, 'wd:Q1')).toEqual({ value: status('wd:Q1'), cid });
    expect(pds.calls.filter((call) => call === 'POST /xrpc/com.atproto.repo.putRecord')).toHaveLength(2);
  });
});

test('lists every page', async () => {
  const pds = fakePublicRepo(did);
  const repo = publicRepo(pds.handler, did, allowed);
  for (let i = 0; i < 230; i++) pds.records.set(`${collection}/isbn:${String(i).padStart(3, '0')}`, {});

  expect(await repo.list(collection)).toHaveLength(230);
  expect(pds.calls.filter((call) => call.endsWith('listRecords'))).toHaveLength(3);
});

test.each(['app.atomes.copy', 'app.atomes.goal', 'app.atomes.loan', 'app.atomes.note', 'app.atomes.toBuy', 'app.bsky.feed.post'])(
  'never writes %s, which is outside what the caller allows, and calls no PDS',
  async (other) => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed);

    await expect(repo.put(other, 'x', { $type: other }, null)).rejects.toThrow();
    await expect(repo.delete(other, 'x')).rejects.toThrow();
    await expect(repo.list(other)).rejects.toThrow();
    expect(pds.calls).toEqual([]);
  },
);

test('a PDS error is thrown with its XRPC error name', async () => {
  const pds = fakePublicRepo(did);
  pds.network.failAfter = 0;

  await expect(publicRepo(pds.handler, did, allowed, { wait: () => Promise.resolve(), now: () => Date.now() }).put(collection, 'wd:Q1', status('wd:Q1'), null)).rejects.toThrow('InternalServerError');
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

    await publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'), null);

    expect(pds.records.get(`${collection}/wd:Q1`)).toEqual(status('wd:Q1'));
    expect(pauses).toHaveLength(2);
    for (const pause of pauses) expect(pause).toBeGreaterThan(500);
    for (const pause of pauses) expect(pause).toBeLessThanOrEqual(3000);
  });

  test('a 5xx answer is tried again with a growing pause, and a lasting one is thrown', async () => {
    const pds = fakePublicRepo(did);
    pds.network.failAfter = 0;

    await expect(publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'), null)).rejects.toThrow('InternalServerError');
    expect(pauses).toEqual([1000, 2000, 4000, 8000]);
  });

  test('a 429 that lasts throws RateLimitedError, at once when the reset is far', async () => {
    const pds = fakePublicRepo(did);
    pds.network.refuse = Infinity;
    pds.network.resetIn = 3600;

    await expect(publicRepo(pds.handler, did, allowed, pacing).put(collection, 'wd:Q1', status('wd:Q1'), null)).rejects.toBeInstanceOf(RateLimitedError);
    expect(pauses).toEqual([]);
  });

  test('writes are paced, and stop when less than half of the limit the PDS gives is left', async () => {
    const pds = fakePublicRepo(did);
    pds.network.limit = { points: 10, used: 0 };
    const repo = publicRepo(pds.handler, did, allowed, pacing);

    // The 6th write leaves less than half: it succeeds and gives its CID, and the next one is not sent.
    for (let i = 1; i <= 6; i++) expect(await repo.put(collection, `wd:Q${i}`, status(`wd:Q${i}`), null)).toMatch(/^bafy/);
    await expect(repo.put(collection, 'wd:Q7', status('wd:Q7'), null)).rejects.toBeInstanceOf(RateLimitedError);

    expect(pds.records.size).toBe(6);
    expect(pds.network.limit.used).toBe(6);
    expect(pauses).toHaveLength(5);
    for (const pause of pauses) expect(pause).toBeGreaterThan(200);
  });

  test('a PDS without rate-limit headers is never stopped', async () => {
    const pds = fakePublicRepo(did);
    const repo = publicRepo(pds.handler, did, allowed, pacing);

    for (let i = 1; i <= 20; i++) await repo.put(collection, `wd:Q${i}`, status(`wd:Q${i}`), null);
    expect(pds.records.size).toBe(20);
  });
});
