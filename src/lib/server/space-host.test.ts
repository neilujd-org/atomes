// The real SpaceHost against XRPC answers written from the com.atproto.space
// lexicons (atproto commit ffb1c16, spike 0008). No PDS with Spaces answered
// them live yet: when one does, record its answers here.
import { describe, expect, test, vi } from 'vitest';
import { capabilityOf, jsonMaxBytes, maxWrites, opsPageSize, type RepoOp, spaceCapability, SpaceError, spaceHost, spaceRef } from './space-host';
import { fakeSpaceHosts } from './space-host.fake';

const did = 'did:plc:reader';
const space = 'at:space/did:plc:reader/app.atomes.library/self';
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// One recorded answer per call, and the requests the adapter sent.
function pds(answers: Record<string, () => Response>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetch = (pathname: string, init?: RequestInit) => {
    const url = new URL(pathname, 'https://pds.example');
    calls.push({ method: init?.method ?? 'GET', path: url.pathname + url.search, body: init?.body ? JSON.parse(init.body as string) : undefined });
    const answer = answers[url.pathname.replace('/xrpc/com.atproto.space.', '')];
    if (!answer) throw new Error(`No recorded answer for ${url.pathname}`);
    return Promise.resolve(answer());
  };
  return { host: spaceHost(fetch, did), calls };
}

describe('capability', () => {
  test.each([
    [400, { error: 'InvalidRequest', message: 'Invalid com.atproto.space.listSpaces params: limit must be >= 1' }, 'yes'],
    [401, { error: 'AuthMissing', message: 'Authentication Required' }, 'no'],
    [501, { error: 'MethodNotImplemented', message: 'Method Not Implemented' }, 'no'],
    [400, { error: 'InvalidRequest', message: 'No service configured for com.atproto.space.listSpaces' }, 'no'],
    [400, { error: 'InvalidRequest', message: 'something else' }, 'unknown'],
    [404, undefined, 'unknown'],
    [429, { error: 'RateLimitExceeded' }, 'unknown'],
    [502, undefined, 'unknown'],
  ] as const)('%i %j is %s', (status, body, capability) => {
    expect(capabilityOf(status, body)).toBe(capability);
  });

  test('asks the PDS origin with no session, keeps yes and no a day, asks unknown again', async () => {
    let now = 0;
    const asked: string[] = [];
    const answers = [json(400, { error: 'InvalidRequest', message: 'Invalid com.atproto.space.listSpaces params: limit must be >= 1' })];
    const capability = spaceCapability(
      () => Promise.resolve('https://pds.example/some/path'),
      (url, init) => {
        asked.push(url);
        expect(init.redirect).toBe('error');
        expect(init.headers).not.toHaveProperty('authorization');
        const answer = answers.shift();
        return answer ? Promise.resolve(answer) : Promise.reject(new Error('offline'));
      },
      () => now,
    );

    expect(await capability(did)).toBe('yes');
    expect(await capability('did:plc:other')).toBe('yes');
    expect(asked).toEqual(['https://pds.example/xrpc/com.atproto.space.listSpaces?limit=0']);

    now += 24 * 60 * 60 * 1000 + 1;
    expect(await capability(did)).toBe('unknown');
    answers.push(json(401, { error: 'AuthMissing' }));
    expect(await capability(did)).toBe('no');
    expect(asked).toHaveLength(3);
  });

  test('a DID with no PDS is unknown, with no call', async () => {
    const capability = spaceCapability(() => Promise.resolve(undefined), () => Promise.reject(new Error('no call')));
    expect(await capability(did)).toBe('unknown');
  });
});

describe('the real SpaceHost', () => {
  test('createSpace asks for the personal Space of the reader, and a Space that is there is no error', async () => {
    const { host, calls } = pds({ createSpace: () => json(200, { space }) });
    await host.createSpace();
    expect(calls).toEqual([
      { method: 'POST', path: '/xrpc/com.atproto.space.createSpace', body: { spaceType: 'app.atomes.library', skey: 'self', policy: { $type: 'com.atproto.personalspace.policy' } } },
    ]);
    expect(spaceRef(did)).toBe(space);

    const again = pds({ createSpace: () => json(400, { error: 'SpaceAlreadyExists' }) });
    await expect(again.host.createSpace()).resolves.toBeUndefined();
  });

  test('applyWrites gives a CID per create and update, none per delete', async () => {
    const { host, calls } = pds({
      applyWrites: () => json(200, { results: [{ $type: 'com.atproto.space.applyWrites#createResult', uri: 'x', cid: 'bafy1' }, { $type: 'com.atproto.space.applyWrites#deleteResult' }] }),
    });
    const result = await host.applyWrites([
      { action: 'create', collection: 'app.atomes.copy', rkey: '9782723478991', value: { isbn: '9782723478991' } },
      { action: 'delete', collection: 'app.atomes.note', rkey: 'n1' },
    ]);
    expect(result).toEqual({ ok: true, cids: ['bafy1', undefined] });
    expect(calls[0].body).toEqual({
      space,
      repo: did,
      writes: [
        { $type: 'com.atproto.space.applyWrites#create', collection: 'app.atomes.copy', rkey: '9782723478991', value: { isbn: '9782723478991' } },
        { $type: 'com.atproto.space.applyWrites#delete', collection: 'app.atomes.note', rkey: 'n1' },
      ],
    });
  });

  test.each(['RecordAlreadyExists', 'RecordNotFound'] as const)('applyWrites gives %s as a result: the whole batch failed', async (error) => {
    const { host } = pds({ applyWrites: () => json(400, { error, message: 'whatever the PDS says' }) });
    expect(await host.applyWrites([{ action: 'delete', collection: 'app.atomes.note', rkey: 'n1' }])).toEqual({ ok: false, error });
  });

  test('applyWrites refuses more than 200 writes or 1 MB before any call', async () => {
    const { host, calls } = pds({});
    const write = { action: 'delete', collection: 'app.atomes.note', rkey: 'n1' } as const;
    await expect(host.applyWrites(Array.from({ length: maxWrites + 1 }, () => write))).rejects.toThrow('at most 200 writes');
    await expect(host.applyWrites([{ action: 'create', collection: 'app.atomes.note', rkey: 'n1', value: { text: 'x'.repeat(1024 * 1024) } }])).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test('listRepoOps reads a page after a rev, and InvalidCursor says to read the whole Space', async () => {
    const page = {
      ops: [{ rev: '3lb2', collection: 'app.atomes.copy', rkey: '9782723478991', cid: 'bafy1', prev: null, value: { isbn: '9782723478991' } }],
      commit: { rev: '3lb2', data: 'hash' },
      cursor: '3lb2',
    };
    const { host, calls } = pds({ listRepoOps: () => json(200, page) });
    expect(await host.listRepoOps({ since: '3lb1' })).toEqual(page);
    expect(calls[0].path).toBe(`/xrpc/com.atproto.space.listRepoOps?space=${encodeURIComponent(space)}&repo=${encodeURIComponent(did)}&since=3lb1&limit=100`);

    const lost = pds({ listRepoOps: () => json(400, { error: 'InvalidCursor' }) });
    expect(await lost.host.listRepoOps({ cursor: 'old' })).toEqual({ error: 'InvalidCursor' });
  });

  test('getRepo gives the bytes; deleteSpace has no answer body', async () => {
    const { host, calls } = pds({
      getRepo: () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/vnd.dasl.star' } }),
      deleteSpace: () => new Response(null, { status: 200 }),
    });
    expect(await host.getRepo()).toEqual(new Uint8Array([1, 2, 3]));
    await host.deleteSpace();
    expect(calls[1]).toEqual({ method: 'POST', path: '/xrpc/com.atproto.space.deleteSpace', body: { space } });
  });

  test('registerSync gets a delegation token, then authorizes the sync with it', async () => {
    const { host, calls } = pds({
      getDelegationToken: () => json(200, { token: 'delegation' }),
      authorizeSpaceSync: () => json(200, { credential: 'credential', spaceRev: '3lb2' }),
    });
    const notify = { endpoint: 'https://atomes.example/api/space-notify', token: 'notify-token' };
    expect(await host.registerSync({ credentialKey: 'did:key:zDn', notify })).toEqual({ credential: 'credential', spaceRev: '3lb2' });
    expect(calls[1].body).toEqual({ space, credentialKey: 'did:key:zDn', delegationToken: 'delegation', notify });
  });

  test.each([
    [json(429, { error: 'RateLimitExceeded' }, { 'ratelimit-reset': '1767000000' }), { kind: 'rate-limited', resetAt: 1767000000000 }],
    // A small number is seconds from now (Date.now is 1000 s here), as is Retry-After.
    [json(429, { error: 'RateLimitExceeded' }, { 'ratelimit-reset': '30' }), { kind: 'rate-limited', resetAt: 1_030_000 }],
    [json(429, { error: 'RateLimitExceeded' }, { 'retry-after': '5' }), { kind: 'rate-limited', resetAt: 1_005_000 }],
    [json(401, { error: 'InvalidToken' }), { kind: 'session-lost', error: 'InvalidToken' }],
    [json(502, {}), { kind: 'unreachable' }],
    [json(400, { error: 'SpaceNotFound' }), { kind: 'refused', error: 'SpaceNotFound' }],
  ])('a failed call is a SpaceError: %#', async (answer, expected) => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { host } = pds({ getRepo: () => answer });
    const error = await host.getRepo().catch((caught: unknown) => caught);
    vi.restoreAllMocks();
    expect(error).toBeInstanceOf(SpaceError);
    expect(error).toMatchObject(expected);
  });

  // A body that fails while it is read: the connection is cut after the headers.
  const cut = () =>
    new Response(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode('{"ops":'));
          controller.error(new TypeError('terminated'));
        },
      }),
      { status: 200 },
    );

  test.each([
    ['a JSON answer cut', () => pds({ listRepoOps: cut }).host.listRepoOps({})],
    ['a STAR answer cut', () => pds({ getRepo: cut }).host.getRepo()],
    ['a 200 that is not JSON', () => pds({ listRepoOps: () => new Response('<html>', { status: 200 }) }).host.listRepoOps({})],
    ['a JSON answer over the limit', () => pds({ listRepoOps: () => new Response('x'.repeat(jsonMaxBytes + 1)) }).host.listRepoOps({})],
    ['a fetch stopped by the time limit', () => spaceHost(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), did).getRepo()],
  ])('%s is unreachable', async (_, read) => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    const error = await read().catch((caught: unknown) => caught);
    vi.restoreAllMocks();
    expect(error).toBeInstanceOf(SpaceError);
    expect(error).toMatchObject({ kind: 'unreachable' });
  });

  test('a full listRepoOps page of Private Notes of 10,000 graphemes is read', async () => {
    // 10,000 graphemes (the note lexicon) of 4 bytes each: about 40 KB per record.
    const op = { rev: '3lb2', collection: 'app.atomes.note', rkey: '3lb2abc', cid: 'bafyreib'.padEnd(59, 'a'), prev: null, value: { text: '📚'.repeat(10_000) } };
    const page = { ops: Array.from({ length: opsPageSize }, () => op), commit: { rev: '3lb2', data: 'hash' }, cursor: '3lb2' };
    const { host } = pds({ listRepoOps: () => json(200, page) });
    expect(await host.listRepoOps({})).toEqual(page);
  });
});

describe('the fake SpaceHost', () => {
  const copy = (rkey: string) => ({ action: 'create', collection: 'app.atomes.copy', rkey, value: { isbn: rkey } }) as const;
  const remove = (rkey: string) => ({ action: 'delete', collection: 'app.atomes.copy', rkey }) as const;
  const ops = async (host: ReturnType<ReturnType<typeof fakeSpaceHosts>['of']>, since?: string) => {
    const page = await host.listRepoOps({ since });
    if (!('ops' in page)) throw new Error(page.error);
    return page;
  };

  test('says which PDS has Spaces', async () => {
    const hosts = fakeSpaceHosts();
    expect(await hosts.capability(did)).toBe('yes');
    expect(await hosts.capability('did:plc:nospace')).toBe('no');
  });

  test('applies a batch in order, and one wrong write (a delete of a missing record too) fails it whole', async () => {
    const host = fakeSpaceHosts().of(did);
    await host.createSpace();
    expect(await host.applyWrites([copy('1'), { action: 'update', collection: 'app.atomes.copy', rkey: '1', value: { isbn: 'one' } }, remove('1'), copy('2')])).toMatchObject({
      ok: true,
      cids: [expect.any(String), expect.any(String), undefined, expect.any(String)],
    });
    const before = await ops(host);

    expect(await host.applyWrites([copy('3'), remove('1')])).toEqual({ ok: false, error: 'RecordNotFound' });
    expect(await host.applyWrites([copy('3'), copy('2')])).toEqual({ ok: false, error: 'RecordAlreadyExists' });
    expect(await ops(host)).toEqual(before);
  });

  test('listRepoOps gives the value only on the newest op of a record, and the ops after a rev', async () => {
    const host = fakeSpaceHosts().of(did);
    await host.createSpace();
    await host.applyWrites([copy('1'), copy('2')]);
    await host.applyWrites([remove('1')]);
    const page = await ops(host);
    expect(page.ops.map(({ rkey, cid, value }): Partial<RepoOp> => ({ rkey, cid: cid && 'cid', value }))).toEqual([
      { rkey: '1', cid: 'cid', value: undefined },
      { rkey: '2', cid: 'cid', value: { isbn: '2' } },
      { rkey: '1', cid: null, value: undefined },
    ]);
    expect(page.ops[0]).not.toHaveProperty('value');
    expect((await ops(host, page.ops[1].rev)).ops.map(({ rkey }) => rkey)).toEqual(['1']);
    expect((await ops(host, page.commit.rev)).ops).toEqual([]);
  });

  test('a Space with no write yet and a deleted Space have no repo; an emptied one has', async () => {
    const host = fakeSpaceHosts().of(did);
    const repoNotFound = { kind: 'refused', error: 'RepoNotFound' };
    await expect(host.deleteSpace()).rejects.toMatchObject({ kind: 'refused', error: 'SpaceNotFound' });
    await expect(host.registerSync({ credentialKey: 'k', notify: { endpoint: 'e', token: 't' } })).rejects.toMatchObject({ error: 'SpaceNotFound' });
    await expect(host.applyWrites([copy('1')])).rejects.toMatchObject({ error: 'SpaceNotFound' });

    await host.createSpace();
    await expect(host.listRepoOps({})).rejects.toMatchObject(repoNotFound);
    await expect(host.getRepo()).rejects.toMatchObject(repoNotFound);
    expect(await host.registerSync({ credentialKey: 'k', notify: { endpoint: 'e', token: 't' } })).toMatchObject({ spaceRev: undefined });

    await host.applyWrites([copy('1')]);
    await host.applyWrites([remove('1')]);
    expect((await ops(host)).ops).toHaveLength(2);
    expect(new TextDecoder().decode(await host.getRepo())).toBe('{}');

    await host.deleteSpace();
    await host.deleteSpace();
    await expect(host.listRepoOps({})).rejects.toMatchObject(repoNotFound);
    await expect(host.getRepo()).rejects.toMatchObject(repoNotFound);
    await expect(host.applyWrites([copy('1')])).rejects.toMatchObject({ error: 'SpaceNotFound' });
    await expect(host.registerSync({ credentialKey: 'k', notify: { endpoint: 'e', token: 't' } })).rejects.toMatchObject({ error: 'SpaceDeleted' });

    await host.createSpace();
    await expect(host.getRepo()).rejects.toMatchObject(repoNotFound);
  });
});
