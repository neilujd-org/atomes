// The real SpaceHost against XRPC answers written from the com.atproto.space
// lexicons (atproto commit ffb1c16, spike 0008). No PDS with Spaces answered
// them live yet: when one does, record its answers here.
import { describe, expect, test } from 'vitest';
import { capabilityOf, maxWrites, spaceCapability, SpaceError, spaceHost, spaceRef } from './space-host';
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
    expect(calls[0].path).toBe(`/xrpc/com.atproto.space.listRepoOps?space=${encodeURIComponent(space)}&repo=${encodeURIComponent(did)}&since=3lb1&limit=1000`);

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
    [json(401, { error: 'InvalidToken' }), { kind: 'session-lost', error: 'InvalidToken' }],
    [json(502, {}), { kind: 'unreachable' }],
    [json(400, { error: 'SpaceNotFound' }), { kind: 'refused', error: 'SpaceNotFound' }],
  ])('a failed call is a SpaceError: %#', async (answer, expected) => {
    const { host } = pds({ getRepo: () => answer });
    const error = await host.getRepo().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SpaceError);
    expect(error).toMatchObject(expected);
  });
});

describe('the fake SpaceHost', () => {
  test('behaves like the PDS: batch failure, ops after a rev, delete and make again', async () => {
    const hosts = fakeSpaceHosts();
    expect(await hosts.capability(did)).toBe('yes');
    expect(await hosts.capability('did:plc:nospace')).toBe('no');

    const host = hosts.of(did);
    await expect(host.getRepo()).rejects.toMatchObject({ kind: 'refused', error: 'SpaceNotFound' });
    await host.createSpace();
    const write = { action: 'create', collection: 'app.atomes.copy', rkey: '1', value: { isbn: '1' } } as const;
    const first = await host.applyWrites([write]);
    expect(first).toMatchObject({ ok: true, cids: [expect.any(String)] });
    expect(await host.applyWrites([write])).toEqual({ ok: false, error: 'RecordAlreadyExists' });

    const page = await host.listRepoOps({});
    expect('ops' in page && page.ops.map(({ rkey }) => rkey)).toEqual(['1']);
    expect('commit' in page && (await host.listRepoOps({ since: page.commit.rev }))).toMatchObject({ ops: [] });

    await host.deleteSpace();
    await host.createSpace();
    expect(await host.listRepoOps({})).toMatchObject({ ops: [] });
  });
});
