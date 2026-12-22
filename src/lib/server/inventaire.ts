// The Inventaire client of the admin panel (ATO-202, ADR 0017 amendment
// 2026-12-22): the reads of a preview, the sign-in of an Admin and the edits
// sent with their session. The host is fixed here. A call that carries a
// password or a session cookie never follows a redirect. No text Inventaire
// gives in an error leaves this file: only a status.
import type { Edit } from '../catalog/inventaire-change';
import type { SourceFetch } from '../catalog/sources';

export type InventaireFetch = SourceFetch;

const origin = 'https://inventaire.io';
const api = (path: string) => `${origin}/api/${path}`;

export interface InventaireSession {
  username: string;
  // The two session cookies, as a Cookie header: Inventaire signs them, and
  // keeps no session of its own (up to 180 days).
  cookie: string;
}

export type WriteResult = { ok: true } | { sessionEnded: true } | { refused: number } | { unavailable: true };

type Entity = { uri: string; claims?: Record<string, string[]> };

async function call(fetch: InventaireFetch, url: string, init: RequestInit): Promise<Response | undefined> {
  try {
    return await fetch(url, { ...init, redirect: 'manual' });
  } catch {
    return undefined;
  }
}

const sent = (method: string, body: unknown, cookie?: string): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

function result(response: Response | undefined): WriteResult {
  if (!response || response.status >= 500 || (response.status >= 300 && response.status < 400)) return { unavailable: true };
  if (response.status === 401) return { sessionEnded: true };
  if (!response.ok) return { refused: response.status };
  return { ok: true };
}

export async function inventaireLogin(
  fetch: InventaireFetch,
  username: string,
  password: string,
): Promise<{ session: InventaireSession } | { refused: true } | { unavailable: true }> {
  const response = await call(fetch, api('auth?action=login'), sent('POST', { username, password, 'include-user-data': true }));
  const status = result(response);
  if ('sessionEnded' in status || ('refused' in status && status.refused < 500)) return { refused: true };
  if (!('ok' in status) || !response) return { unavailable: true };
  const cookies = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .filter((pair) => /^inventaire:session(\.sig)?=/.test(pair));
  const user = ((await response.json().catch(() => ({}))) as { user?: { username?: unknown } }).user;
  if (cookies.length !== 2 || typeof user?.username !== 'string') return { unavailable: true };
  return { session: { username: user.username, cookie: cookies.join('; ') } };
}

async function entities(fetch: InventaireFetch, uris: string[]): Promise<{ found: Record<string, Entity>; redirects: Record<string, string> }> {
  const response = await call(fetch, api(`entities?action=by-uris&uris=${encodeURIComponent(uris.join('|'))}`), {});
  if (!response?.ok) throw new Error(`inventaire.io answered HTTP ${response?.status ?? 'none'}`);
  const answer = (await response.json()) as { entities?: Record<string, Entity>; redirects?: Record<string, string> };
  return { found: answer.entities ?? {}, redirects: answer.redirects ?? {} };
}

const isbnOf = (entity: Entity) => entity.claims?.['wdt:P212']?.[0]?.replaceAll('-', '');

// What a preview needs to know: the edition of the ISBN, its Work, and the
// ISBNs of the other Editions of the Work (at most 50). Throws when
// Inventaire cannot answer.
export async function readInventaire(fetch: InventaireFetch, isbn: string) {
  const asked = `isbn:${isbn}`;
  const first = await entities(fetch, [asked]);
  const edition = first.found[first.redirects[asked] ?? asked];
  if (!edition) return { otherIsbns: [] as string[] };
  const works = edition.claims?.['wdt:P629'] ?? [];
  const seen = { edition: { uri: edition.uri, works }, otherIsbns: [] as string[] };
  if (works.length !== 1) return seen;
  const second = await entities(fetch, works);
  const work = second.found[second.redirects[works[0]] ?? works[0]];
  if (!work) return seen;
  // An inv: entity that is a layer over a Wikidata one: its claims are on Wikidata.
  const uri = work.claims?.['invp:P1']?.[0] ?? work.uri;
  const reverse = await call(fetch, api(`entities/reverse-claims?property=wdt:P629&value=${encodeURIComponent(work.uri)}`), {});
  if (!reverse?.ok) throw new Error(`inventaire.io answered HTTP ${reverse?.status ?? 'none'}`);
  const others = ((await reverse.json()) as { uris?: string[] }).uris?.filter((each) => each !== edition.uri).slice(0, 50) ?? [];
  const found = others.length ? Object.values((await entities(fetch, others)).found) : [];
  return {
    ...seen,
    work: { uri, series: work.claims?.['wdt:P179'] ?? [], ordinal: work.claims?.['wdt:P1545'] ?? [] },
    otherIsbns: found.map(isbnOf).filter((each): each is string => !!each && each !== isbn),
  };
}

// The Series of Inventaire with this title (case ignored), for a Series it does not know yet.
export async function searchSeries(fetch: InventaireFetch, title: string): Promise<{ uri: string; label: string }[]> {
  const response = await call(fetch, api(`search?types=series&search=${encodeURIComponent(title)}&lang=fr&limit=5`), {});
  if (!response?.ok) throw new Error(`inventaire.io answered HTTP ${response?.status ?? 'none'}`);
  const { results = [] } = (await response.json()) as { results?: { type?: string; uri?: string; label?: string }[] };
  return results.flatMap(({ type, uri, label }) =>
    type === 'series' && uri && /^(inv|wd):/.test(uri) && label?.toLowerCase() === title.toLowerCase() ? [{ uri, label }] : [],
  );
}

// Only inv: entities: an isbn: URI can resolve to a Wikidata one (ATO-202 Q2).
export async function updateClaim(fetch: InventaireFetch, cookie: string, uri: string, edit: Edit): Promise<WriteResult> {
  if (!uri.startsWith('inv:') || !edit.new) throw new Error('Only an inv: entity gets a value');
  return result(await call(fetch, api('entities?action=update-claim'), sent('PUT', { uri, property: edit.property, 'old-value': edit.old ?? undefined, 'new-value': edit.new }, cookie)));
}

const languages: Record<string, string> = { fre: 'fr', fra: 'fr', eng: 'en', ger: 'de', deu: 'de', spa: 'es', ita: 'it', jpn: 'ja', dut: 'nl', nld: 'nl', por: 'pt' };

// A book series (wd:Q277759) labelled with its title, in the language of the Edition (French when unknown).
export async function createSeries(fetch: InventaireFetch, cookie: string, title: string, language: string | null): Promise<{ uri: string } | Exclude<WriteResult, { ok: true }>> {
  const label = { [languages[language ?? ''] ?? 'fr']: title };
  const response = await call(fetch, api('entities?action=create'), sent('POST', { prefix: 'inv', labels: label, claims: { 'wdt:P31': ['wd:Q277759'] } }, cookie));
  const status = result(response);
  if (!('ok' in status)) return status;
  const uri = ((await response!.json().catch(() => ({}))) as { uri?: unknown }).uri;
  return typeof uri === 'string' && uri.startsWith('inv:') ? { uri } : { unavailable: true };
}
