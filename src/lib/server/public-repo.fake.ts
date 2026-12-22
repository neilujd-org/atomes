// Test fake: the public repo of one account on a PDS, answering the
// com.atproto.repo.* calls the server makes to share (public-repo.ts). The
// tests read `records` to see what anyone could read, and set one directly to
// act as another writer. Each record has a CID made from its content, and
// `swapRecord` is checked as @atproto/pds does (actor-store/repo/transactor.ts):
// a put of the same content is a no-op before the check, a put with null
// needs no record there, a put or delete with a CID needs that one there, and
// a delete of a missing record is a no-op. A refused swap answers 400 InvalidSwap.
import { createHash } from 'node:crypto';
import type { FetchHandler } from '../space/queued-store';

export const fakeCid = (record: unknown) => `bafy${createHash('sha256').update(JSON.stringify(record)).digest('hex').slice(0, 24)}`;

export interface FakePublicRepo {
  handler: FetchHandler;
  // "collection/rkey" -> record, as anyone reads it.
  records: Map<string, unknown>;
  calls: string[];
  // Offline: every call fails as fetch does. `failAfter`: that many writes
  // succeed, then every call answers 500. `refuse`: the next that many writes
  // answer 429 (Infinity: all), with `RateLimit-Reset` `resetIn` seconds from
  // now (default 1). `limit`: each write that succeeds counts against it and
  // answers the `RateLimit-*` headers, as a PDS does (1 point a write here).
  // `lostAnswers`: the next that many writes are applied, then answer 500.
  // `beforeWrite`: runs before each write is answered (another writer at work).
  network: {
    online: boolean;
    failAfter?: number;
    refuse?: number;
    resetIn?: number;
    limit?: { points: number; used: number };
    lostAnswers?: number;
    beforeWrite?: (collection: string, rkey: string) => void;
  };
}

export function fakePublicRepo(did: string): FakePublicRepo {
  const records = new Map<string, unknown>();
  const calls: string[] = [];
  const network: FakePublicRepo['network'] = { online: true };
  let writes = 0;

  const reply = (status: number, body: unknown) => Response.json(body, { status });
  const fail = (status: number, error: string) => reply(status, { error, message: `${error} (fake PDS)` });

  function answer(pathname: string, init?: RequestInit): Response {
    const url = new URL(pathname, 'https://pds.test');
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
    const repo = init?.method === 'POST' ? body.repo : url.searchParams.get('repo');
    if (repo !== did) return fail(403, 'Forbidden');

    switch (url.pathname) {
      case '/xrpc/com.atproto.repo.listRecords': {
        const collection = url.searchParams.get('collection');
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const cursor = url.searchParams.get('cursor');
        const page = [...records.entries()]
          .map(([key, value]) => ({ collection: key.split('/')[0], rkey: key.split('/').slice(1).join('/'), value }))
          .filter((record) => record.collection === collection)
          .sort((a, b) => b.rkey.localeCompare(a.rkey))
          .filter((record) => !cursor || record.rkey < cursor)
          .slice(0, limit);
        return reply(200, {
          records: page.map(({ rkey, value }) => ({ uri: `at://${did}/${collection}/${rkey}`, cid: fakeCid(value), value })),
          cursor: page.length === limit ? page.at(-1)?.rkey : undefined,
        });
      }
      case '/xrpc/com.atproto.repo.getRecord': {
        const collection = url.searchParams.get('collection');
        const rkey = url.searchParams.get('rkey');
        const value = records.get(`${collection}/${rkey}`);
        if (value === undefined) return fail(400, 'RecordNotFound');
        return reply(200, { uri: `at://${did}/${collection}/${rkey}`, cid: fakeCid(value), value });
      }
      case '/xrpc/com.atproto.repo.putRecord': {
        const key = `${String(body.collection)}/${String(body.rkey)}`;
        const current = records.get(key);
        const cid = fakeCid(body.record);
        const uri = `at://${did}/${key}`;
        if (current !== undefined && fakeCid(current) === cid) return reply(200, { uri, cid });
        if ('swapRecord' in body && (body.swapRecord === null ? current !== undefined : current === undefined || fakeCid(current) !== body.swapRecord)) return fail(400, 'InvalidSwap');
        records.set(key, body.record);
        return reply(200, { uri, cid });
      }
      // Succeeds whether or not the record was there.
      case '/xrpc/com.atproto.repo.deleteRecord': {
        const key = `${String(body.collection)}/${String(body.rkey)}`;
        const current = records.get(key);
        if (current === undefined) return reply(200, {});
        if (typeof body.swapRecord === 'string' && fakeCid(current) !== body.swapRecord) return fail(400, 'InvalidSwap');
        records.delete(key);
        return reply(200, {});
      }
      default:
        return fail(501, 'MethodNotImplemented');
    }
  }

  const handler: FetchHandler = (pathname, init) => {
    if (!network.online) return Promise.reject(new TypeError('fetch failed'));
    const write = init?.method === 'POST';
    if (network.failAfter !== undefined && writes >= network.failAfter) {
      calls.push(`failed ${pathname}`);
      return Promise.resolve(fail(500, 'InternalServerError'));
    }
    const reset = String(Math.ceil(Date.now() / 1000 + (network.resetIn ?? 1)));
    if (write && network.refuse) {
      network.refuse -= 1;
      calls.push(`refused ${pathname}`);
      const refused = fail(429, 'RateLimitExceeded');
      refused.headers.set('ratelimit-reset', reset);
      return Promise.resolve(refused);
    }
    if (write) writes += 1;
    if (write && network.beforeWrite) {
      const body = JSON.parse(init?.body as string) as { collection: string; rkey: string };
      network.beforeWrite(body.collection, body.rkey);
    }
    let response = answer(pathname, init);
    if (write && response.ok && network.lostAnswers) {
      network.lostAnswers -= 1;
      calls.push(`lost ${pathname}`);
      response = fail(500, 'InternalServerError');
    }
    if (write && network.limit) {
      network.limit.used += 1;
      response.headers.set('ratelimit-limit', String(network.limit.points));
      response.headers.set('ratelimit-remaining', String(Math.max(0, network.limit.points - network.limit.used)));
      response.headers.set('ratelimit-reset', reset);
    }
    return Promise.resolve(response);
  };
  return { handler, records, calls, network };
}
