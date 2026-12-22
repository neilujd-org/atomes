// A fake Inventaire (ATO-202): tests and the dev server with
// CATALOG_SOURCES=recorded never call the real one, whose edits are public.
// It knows one account, answers the reads the client makes from its entities
// (and from `fallback`, the recorded answers, for those it does not hold), and
// applies the writes to its own copy, in memory.
import type { SourceFetch } from '../catalog/sources';

type Entity = { uri: string; type: string; labels: Record<string, string>; claims: Record<string, string[]> };

export const fakeAccount = { username: 'atomes-admin', password: 'fake-password-for-tests' };

export function fakeInventaire(entities: Entity[] = [], fallback?: SourceFetch) {
  const held = new Map(entities.map((entity) => [entity.uri, entity]));
  const sessions = new Set<string>();
  const writes: { action: string; body: Record<string, unknown> }[] = [];
  let made = 0;
  // `refuse`: the next writes answer 403, as for an account without the right access.
  const state = { refuse: false };

  const json = (body: unknown, status = 200, headers = new Headers()) => {
    headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(body), { status, headers });
  };
  const isbnOf = (entity: Entity) => entity.claims['wdt:P212']?.[0]?.replaceAll('-', '');

  async function hold(uris: string[]) {
    const missing = uris.filter((uri) => !find(uri));
    if (!fallback) return;
    for (const uri of missing) {
      const response = await fallback(`https://inventaire.io/api/entities?action=by-uris&uris=${encodeURIComponent(uri)}`);
      if (!response.ok) continue;
      const answer = (await response.json()) as { entities: Record<string, Entity> };
      for (const entity of Object.values(answer.entities)) held.set(entity.uri, structuredClone(entity));
    }
  }
  const find = (uri: string) =>
    uri.startsWith('isbn:') ? [...held.values()].find((entity) => isbnOf(entity) === uri.slice(5)) : held.get(uri);

  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const { host, pathname, searchParams } = new URL(url);
    if (host !== 'inventaire.io') throw new Error(`The fake Inventaire got a call to ${host}`);
    const action = searchParams.get('action');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    if (pathname === '/api/auth' && action === 'login' && method === 'POST') {
      if (body.username !== fakeAccount.username || body.password !== fakeAccount.password) return json({ status_verbose: 'unauthorized' }, 401);
      const session = `s${sessions.size + 1}`;
      sessions.add(session);
      const headers = new Headers();
      headers.append('set-cookie', `inventaire:session=${session}; path=/; httponly`);
      headers.append('set-cookie', `inventaire:session.sig=sig-${session}; path=/; httponly`);
      return json({ ok: true, user: { username: fakeAccount.username } }, 200, headers);
    }
    if (pathname === '/api/entities' && action === 'by-uris') {
      const uris = (searchParams.get('uris') ?? '').split('|');
      await hold(uris);
      const found: Record<string, Entity> = {};
      const redirects: Record<string, string> = {};
      for (const uri of uris) {
        const entity = find(uri);
        if (!entity) continue;
        found[entity.uri] = entity;
        if (entity.uri !== uri) redirects[uri] = entity.uri;
      }
      return json({ entities: found, redirects });
    }
    if (pathname === '/api/entities/reverse-claims') {
      const [property, value] = [searchParams.get('property') ?? '', searchParams.get('value') ?? ''];
      return json({ uris: [...held.values()].filter((entity) => entity.claims[property]?.includes(value)).map(({ uri }) => uri) });
    }
    if (pathname === '/api/search') {
      const words = (searchParams.get('search') ?? '').toLowerCase();
      const results = [...held.values()].filter((entity) => entity.type === 'serie' && Object.values(entity.labels).some((label) => label.toLowerCase() === words));
      return json({ results: results.map((entity) => ({ type: 'series', uri: entity.uri, label: Object.values(entity.labels)[0] })) });
    }

    // Writes: a session, then the right access.
    const cookie = new Headers(init?.headers).get('cookie') ?? '';
    const session = /inventaire:session=([^;]+)/.exec(cookie)?.[1];
    if (!session || !sessions.has(session) || !cookie.includes(`inventaire:session.sig=sig-${session}`)) return json({ status_verbose: 'unauthorized api access' }, 401);
    if (state.refuse) return json({ status_verbose: 'forbidden', context: { secret: 'raw error text' } }, 403);
    if (pathname === '/api/entities' && action === 'update-claim' && method === 'PUT') {
      const entity = held.get(String(body.uri));
      if (!entity) return json({ status_verbose: 'entity not found' }, 400);
      const property = String(body.property);
      const values = entity.claims[property] ?? [];
      const old = typeof body['old-value'] === 'string' ? body['old-value'] : null;
      if (old !== null && !values.includes(old)) return json({ status_verbose: 'claim not found' }, 400);
      if (old === null && values.length && property === 'wdt:P1545') return json({ status_verbose: 'max claims' }, 400);
      entity.claims[property] = [...values.filter((value) => value !== old), String(body['new-value'])];
      writes.push({ action: 'update-claim', body });
      return json({ ok: true });
    }
    if (pathname === '/api/entities' && action === 'create' && method === 'POST') {
      const uri = `inv:made${++made}`;
      const entity = { uri, type: 'serie', labels: body.labels as Record<string, string>, claims: body.claims as Record<string, string[]> };
      held.set(uri, entity);
      writes.push({ action: 'create', body });
      return json({ ...entity, _id: uri.slice(4) });
    }
    return json({ status_verbose: 'not found' }, 404);
  };

  return {
    fetch,
    writes,
    state,
    entity: (uri: string) => held.get(uri),
    // As a session that reached its end (180 days) on Inventaire.
    endSessions: () => sessions.clear(),
  };
}
