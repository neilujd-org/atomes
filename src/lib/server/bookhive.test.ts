// Reading the BookHive records of an AT Protocol Account (ATO-196): a fake
// resolver and a fake fetch stand for the network. No real PDS.
import { describe, expect, test } from 'vitest';
import { bookhiveRequest, bookOfRecord, readBookhive, type BookhiveDeps } from './bookhive';

const pds = 'https://pds.example.com';
const did = 'did:plc:bookhivereader';

const record = (value: Record<string, unknown>, rkey = '3l2a') => ({ uri: `at://${did}/buzz.bookhive.book/${rkey}`, cid: 'bafy', value: { $type: 'buzz.bookhive.book', ...value } });
const book = (extra: Record<string, unknown> = {}) => ({ title: 'One Piece 56', authors: 'Eiichiro Oda', hiveId: 'bk_1', createdAt: '2026-01-01T10:00:00.000Z', ...extra });

function fakeDeps(pages: unknown[][], extra: Partial<BookhiveDeps> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const deps: BookhiveDeps = {
    resolve: (identifier) => Promise.resolve(identifier === 'reader.example.com' || identifier === did ? { did, pds } : undefined),
    fetch: (url, init) => {
      calls.push({ url, init });
      const at = Number(new URL(url).searchParams.get('cursor') ?? 0);
      const records = pages[at] ?? [];
      return Promise.resolve(Response.json({ records, ...(at + 1 < pages.length ? { cursor: String(at + 1) } : {}) }));
    },
    ...extra,
  };
  return { deps, calls };
}

describe('bookOfRecord', () => {
  test('maps the status, the days, the rating, earlier reads and owned', () => {
    expect(
      bookOfRecord(
        book({
          status: 'buzz.bookhive.defs#finished',
          startedAt: '2026-02-01T00:00:00.000Z',
          finishedAt: '2026-02-10T00:00:00.000Z',
          stars: 7,
          owned: true,
          review: '  Great\n\nReally.  ',
          identifiers: { isbn10: '2723478998' },
          previousReads: [{ startedAt: '2024-05-01T00:00:00.000Z', finishedAt: '2024-05-03T00:00:00.000Z' }, { finishedAt: '2022-01-02T00:00:00.000Z' }],
        }),
      ),
    ).toEqual({
      title: 'One Piece 56',
      authors: ['Eiichiro Oda'],
      isbn: '9782723478991',
      status: 'read',
      startedAt: '2026-02-01T00:00:00.000Z',
      finishedAt: '2026-02-10T00:00:00.000Z',
      // BookHive lists the latest first; a Reading Status the oldest first.
      earlierReads: [{ finishedAt: '2022-01-02T00:00:00.000Z' }, { startedAt: '2024-05-01T00:00:00.000Z', finishedAt: '2024-05-03T00:00:00.000Z' }],
      rating: 7,
      owned: true,
      review: 'Great\n\nReally.',
    });
  });

  test('wantToRead becomes unread; tab-separated authors; ISBN-13 before ISBN-10', () => {
    const mapped = bookOfRecord(book({ status: 'buzz.bookhive.defs#wantToRead', authors: 'A\tB', identifiers: { isbn13: '978-2-7234-7899-1', isbn10: '0000000000' } }));
    expect(mapped).toMatchObject({ status: 'unread', authors: ['A', 'B'], isbn: '9782723478991', owned: false });
    expect(mapped).not.toHaveProperty('review');
  });

  test('a review over the limit of a Private Note does not travel: only its mark does', () => {
    expect(bookOfRecord(book({ review: 'a'.repeat(10_001) }))).toMatchObject({ reviewTooLong: true });
    expect(bookOfRecord(book({ review: 'a'.repeat(10_001) }))).not.toHaveProperty('review');
    // 10,000 characters as the reader sees them, each of two code units.
    expect(bookOfRecord(book({ review: '👍'.repeat(10_000) }))?.review).toHaveLength(20_000);
    expect(bookOfRecord(book({ review: '   ' }))).not.toHaveProperty('review');
  });

  test('a record with no title, or with fields of the wrong kind, is checked field by field', () => {
    expect(bookOfRecord({ title: 42 })).toBeUndefined();
    expect(bookOfRecord(book({ status: 'other', stars: 11, identifiers: { isbn13: 'abc' }, startedAt: 'yesterday', owned: 'yes' }))).toEqual({
      title: 'One Piece 56',
      authors: ['Eiichiro Oda'],
      isbn: null,
      status: null,
      earlierReads: [],
      owned: false,
    });
    expect(bookOfRecord(book({ title: 'x'.repeat(5000) }))?.title).toHaveLength(300);
  });
});

describe('readBookhive', () => {
  test('reads every page of the collection with GET calls only, and no credentials', async () => {
    const { deps, calls } = fakeDeps([[record(book())], [record(book({ title: 'Two' }), '3l2b')]]);
    const result = await readBookhive('reader.example.com', deps);
    expect(result).toEqual({ books: [expect.objectContaining({ title: 'One Piece 56' }), expect.objectContaining({ title: 'Two' })] });
    expect(calls).toHaveLength(2);
    for (const { url, init } of calls) {
      expect(url.startsWith(`${pds}/xrpc/com.atproto.repo.listRecords?`)).toBe(true);
      expect(new URL(url).searchParams.get('repo')).toBe(did);
      expect(new URL(url).searchParams.get('collection')).toBe('buzz.bookhive.book');
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.redirect).toBe('error');
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).has('authorization')).toBe(false);
    }
  });

  test('a handle that does not resolve, or a PDS that is not https, gives no-account', async () => {
    expect(await readBookhive('nobody.example.com', fakeDeps([]).deps)).toEqual({ error: 'NoAccount' });
    expect(await readBookhive('not a handle', fakeDeps([]).deps)).toEqual({ error: 'NoAccount' });
    const http = fakeDeps([], { resolve: () => Promise.resolve({ did, pds: 'http://10.0.0.1' }) });
    expect(await readBookhive(did, http.deps)).toEqual({ error: 'NoAccount' });
    expect(http.calls).toHaveLength(0);
  });

  test('a cursor that never ends stops at the page limit', async () => {
    const calls: string[] = [];
    const deps: BookhiveDeps = {
      resolve: () => Promise.resolve({ did, pds }),
      fetch: (url) => {
        calls.push(url);
        return Promise.resolve(Response.json({ records: [record(book())], cursor: `c${calls.length}` }));
      },
    };
    expect(await readBookhive(did, deps)).toEqual({ error: 'TooLarge' });
    expect(calls.length).toBe(100);
  });

  test('the same cursor twice stops the loop', async () => {
    let calls = 0;
    const deps: BookhiveDeps = {
      resolve: () => Promise.resolve({ did, pds }),
      fetch: () => {
        calls += 1;
        return Promise.resolve(Response.json({ records: [record(book())], cursor: 'same' }));
      },
    };
    expect(await readBookhive(did, deps)).toEqual({ books: [expect.anything(), expect.anything()] });
    expect(calls).toBe(2);
  });

  test('a page with more records than asked, or pages over 40 MB in all, is too large', async () => {
    const crowded = fakeDeps([Array.from({ length: 101 }, (_, at) => record(book(), `3l${at}`))]);
    expect(await readBookhive(did, crowded.deps)).toEqual({ error: 'TooLarge' });
    let calls = 0;
    const padding = 'x'.repeat(3 * 1024 * 1024);
    const heavy: BookhiveDeps = {
      resolve: () => Promise.resolve({ did, pds }),
      fetch: () => {
        calls += 1;
        return Promise.resolve(Response.json({ records: [record(book({ padding }))], cursor: String(calls) }));
      },
    };
    expect(await readBookhive(did, heavy)).toEqual({ error: 'TooLarge' });
    expect(calls).toBe(14);
  });

  test('a PDS that fails or answers no JSON gives unreachable; records of another shape are skipped', async () => {
    const failing = fakeDeps([], { fetch: () => Promise.reject(new TypeError('fetch failed')) });
    expect(await readBookhive(did, failing.deps)).toEqual({ error: 'Unreachable' });
    const broken = fakeDeps([], { fetch: () => Promise.resolve(new Response('<html>', { status: 200 })) });
    expect(await readBookhive(did, broken.deps)).toEqual({ error: 'Unreachable' });
    const odd = fakeDeps([[{ value: 'x' }, record({ title: '' }), record(book())]]);
    expect(await readBookhive(did, odd.deps)).toEqual({ books: [expect.objectContaining({ title: 'One Piece 56' })] });
  });
});

describe('bookhiveRequest', () => {
  const post = (body: unknown) => new Request('http://127.0.0.1/api/account/bookhive', { method: 'POST', body: JSON.stringify(body) });

  test('reads the linked AT Protocol Account, or a typed handle with its @', async () => {
    const linked = fakeDeps([[record(book())]]);
    const fromLinked = await bookhiveRequest(post({}), { ...linked.deps, linked: did, allow: () => true });
    expect(fromLinked.status).toBe(200);
    expect(new URL(linked.calls[0].url).searchParams.get('repo')).toBe(did);
    const typed = fakeDeps([[record(book())]]);
    expect((await bookhiveRequest(post({ handle: ' @Reader.Example.com ' }), { ...typed.deps, linked: undefined, allow: () => true })).status).toBe(200);
  });

  test('no account to read is 404; over the limit is 429 with no call', async () => {
    const none = fakeDeps([]);
    expect((await bookhiveRequest(post({}), { ...none.deps, linked: undefined, allow: () => true })).status).toBe(404);
    const limited = fakeDeps([[record(book())]]);
    expect((await bookhiveRequest(post({}), { ...limited.deps, linked: did, allow: () => false })).status).toBe(429);
    expect(limited.calls).toHaveLength(0);
  });
});
