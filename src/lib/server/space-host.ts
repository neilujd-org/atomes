// The reader's Space on their PDS (ADR 0024, spike 0008): the only file that
// knows the com.atproto.space.* calls. The server calls them with the reader's
// OAuth session (oauth.ts `spaceHosts`); development and E2E use the fake
// (space-host.fake.ts, SPACE_HOST=fake). Shapes come from the lexicons that
// spike 0008 read; no call was run on a live PDS yet.
import { resetOf, type PdsFetch } from './public-repo';

export const spaceType = 'app.atomes.library';

// The records of the Library that the Space holds: the Private records of ADR
// 0010. A collection added later needs a new sign-in of each reader.
export const spaceCollections = [
  'app.atomes.copy',
  'app.atomes.readingStatus',
  'app.atomes.follow',
  'app.atomes.toBuy',
  'app.atomes.label',
  'app.atomes.loan',
  'app.atomes.goal',
  'app.atomes.note',
] as const;

// The permission the Space sign-in asks for. Named collections: no space-type
// lexicon must be published. Not asked yet, and not in the client metadata.
export const spaceScope = `space:${spaceType}?skey=self&${spaceCollections.map((collection) => `collection=${collection}`).join('&')}&manage=create&manage=delete`;

export const spaceRef = (did: string) => `at:space/${did}/${spaceType}/self`;

// `unknown`: the answer said nothing (a proxy, 404, 429, 5xx, a time-out).
export type Capability = 'yes' | 'no' | 'unknown';

export type SpaceWrite =
  | { action: 'create' | 'update'; collection: string; rkey: string; value: object }
  | { action: 'delete'; collection: string; rkey: string };

// The PDS applies a batch in order, all or nothing: one wrong write fails the
// whole batch (a create of a record that is there, an update or a delete of one
// that is not). A batch may create a record, then update or delete it.
// `cids`: one per write, none for a delete.
export type ApplyWritesResult = { ok: true; cids: (string | undefined)[] } | { ok: false; error: 'RecordAlreadyExists' | 'RecordNotFound' };

// `cid` null: a delete. `value`: left out for a delete, or when the record
// changed again since (the newest op of the record has it).
export interface RepoOp {
  rev: string;
  collection: string;
  rkey: string;
  cid: string | null;
  prev: string | null;
  value?: unknown;
}

// `commit.data`: the hash of every (collection, rkey, cid) of the Space.
export interface RepoOpsPage {
  ops: RepoOp[];
  commit: { rev: string; data: string };
  cursor?: string;
}

export const maxWrites = 200;
export const maxWriteBytes = 1024 * 1024;

// The answers of a PDS the reader may run: each call stops at a time limit and
// a size. A Library of some thousands of records is a few MB; a listRepoOps
// page holds `opsPageSize` records, so 8 MB leaves 80 KB per record on average.
export const opsPageSize = 100;
export const jsonMaxBytes = 8 * 1024 * 1024;
export const repoMaxBytes = 64 * 1024 * 1024;
const jsonTimeoutMs = 30_000;
const repoTimeoutMs = 120_000;

// What a call of the reader's Space can meet, apart from an answer:
// - `session-lost`: the OAuth session ended or was revoked: the reader signs in again;
// - `unreachable`: the network, the PDS (5xx), an answer cut, too slow, too
//   large, or not JSON: try again later;
// - `rate-limited`: 429; `resetAt` (ms) when the PDS gave the time;
// - `refused`: any other XRPC error, by name (SpaceNotFound, NotAuthorized…).
export class SpaceError extends Error {
  readonly kind: 'session-lost' | 'unreachable' | 'rate-limited' | 'refused';
  readonly error?: string;
  readonly resetAt?: number;
  constructor(kind: SpaceError['kind'], { error, resetAt }: { error?: string; resetAt?: number } = {}) {
    super(`Space call failed: ${kind}${error ? ` ${error}` : ''}`);
    this.name = 'SpaceError';
    this.kind = kind;
    this.error = error;
    this.resetAt = resetAt;
  }
}

// The reader's Space, for one DID: the DID always comes from the session.
export interface SpaceHost {
  // Makes the Space, or makes it live again, empty, after deleteSpace. A Space
  // that is there already is no error.
  createSpace(): Promise<void>;
  // At most `maxWrites` writes and `maxWriteBytes`: more throws before any call.
  applyWrites(writes: SpaceWrite[]): Promise<ApplyWritesResult>;
  // Ops after `since`, oldest first, by pages; `InvalidCursor`: read the whole Space.
  // Reads (listRepoOps, getRepo) of a Space with no write yet and of a deleted
  // Space both fail with `refused` RepoNotFound: the error does not tell them
  // apart (registerSync does: SpaceDeleted).
  listRepoOps(page: { since?: string; cursor?: string }): Promise<RepoOpsPage | { error: 'InvalidCursor' }>;
  // The whole Space, as a STAR file.
  getRepo(): Promise<Uint8Array>;
  deleteSpace(): Promise<void>;
  // Registers the server for update notices: a delegation token, then
  // authorizeSpaceSync. `credentialKey`: the P-256 did:key of the caller.
  registerSync(input: { credentialKey: string; notify: { endpoint: string; token: string } }): Promise<{ credential: string; spaceRev?: string }>;
}

// The Space host of each reader of this server.
export interface SpaceHosts {
  // Whether the PDS of the DID has Spaces. Asks no session.
  capability(did: string): Promise<Capability>;
  of(did: string): SpaceHost;
}

// The probe answer: a PDS with Spaces checks the parameters before the
// authentication, so `limit=0` fails there with its own message.
export function capabilityOf(status: number, body: unknown): Capability {
  const { error, message } = (typeof body === 'object' && body !== null ? body : {}) as { error?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : '';
  if (status === 400 && error === 'InvalidRequest' && text.startsWith('Invalid com.atproto.space.listSpaces params')) return 'yes';
  if (status === 401 || (status === 501 && error === 'MethodNotImplemented')) return 'no';
  if (status === 400 && text.startsWith('No service configured for')) return 'no';
  return 'unknown';
}

const dayMs = 24 * 60 * 60 * 1000;

// `pdsOf`: the PDS of a DID, from its DID document. `fetch`: the SSRF-safe
// fetch (https, public addresses only): the address comes from a DID document.
// Yes and no are kept a day per PDS origin; unknown is asked again next time.
export function spaceCapability(
  pdsOf: (did: string) => Promise<string | undefined>,
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  now: () => number = Date.now,
): (did: string) => Promise<Capability> {
  const known = new Map<string, { capability: Capability; until: number }>();
  return async (did) => {
    const pds = await pdsOf(did);
    if (!pds || !URL.canParse(pds)) return 'unknown';
    const origin = new URL(pds).origin;
    const kept = known.get(origin);
    if (kept && kept.until > now()) return kept.capability;
    let capability: Capability;
    try {
      const response = await fetch(`${origin}/xrpc/com.atproto.space.listSpaces?limit=0`, { redirect: 'error', headers: { accept: 'application/json' } });
      capability = capabilityOf(response.status, await response.json().catch(() => undefined));
    } catch {
      capability = 'unknown';
    }
    if (capability !== 'unknown') known.set(origin, { capability, until: now() + dayMs });
    return capability;
  };
}

// `fetch`: the reader's OAuth session; it throws SpaceError `session-lost` or
// `unreachable` itself when the session or the network fails (oauth.ts).
// Errors carry the XRPC error name only, never a record value.
export function spaceHost(fetch: PdsFetch, did: string): SpaceHost {
  const space = spaceRef(did);

  // The answer body of a call that succeeds. A body cut, too slow or over
  // `maxBytes` is `unreachable`: the size counts the bytes read, not the header.
  async function call(pathname: `/${string}`, init: RequestInit = {}, { maxBytes = jsonMaxBytes, timeoutMs = jsonTimeoutMs } = {}): Promise<Uint8Array> {
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(pathname, { ...init, signal });
    } catch (error) {
      if (error instanceof SpaceError || !signal.aborted) throw error;
      throw new SpaceError('unreachable');
    }
    let body: Uint8Array;
    try {
      body = await readAtMost(response, maxBytes);
    } catch {
      throw new SpaceError('unreachable');
    }
    if (response.ok) return body;
    const name = errorName(body);
    if (response.status === 429) throw new SpaceError('rate-limited', { error: name, resetAt: resetOf(response, Date.now()) });
    if (response.status === 401) throw new SpaceError('session-lost', { error: name });
    if (response.status >= 500) throw new SpaceError('unreachable', { error: name });
    throw new SpaceError('refused', { error: name ?? `HTTP ${response.status}` });
  }

  const json = async (pathname: `/${string}`, init?: RequestInit) => {
    const body = await call(pathname, init);
    try {
      return JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
    } catch {
      throw new SpaceError('unreachable');
    }
  };
  const post = (method: string, body: object) =>
    json(`/xrpc/com.atproto.space.${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const query = (method: string, params: Record<string, string | undefined>) => {
    const search = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined));
    return `/xrpc/com.atproto.space.${method}?${search}` as const;
  };

  return {
    async createSpace() {
      try {
        await post('createSpace', { spaceType, skey: 'self', policy: { $type: 'com.atproto.personalspace.policy' } });
      } catch (error) {
        if (!(error instanceof SpaceError && error.error === 'SpaceAlreadyExists')) throw error;
      }
    },
    async applyWrites(writes) {
      const body = JSON.stringify({
        space,
        repo: did,
        writes: writes.map(({ action, ...write }) => ({ $type: `com.atproto.space.applyWrites#${action}`, ...write })),
      });
      if (writes.length > maxWrites || Buffer.byteLength(body) > maxWriteBytes) throw new Error(`applyWrites takes at most ${maxWrites} writes and ${maxWriteBytes} bytes`);
      try {
        const { results } = (await json('/xrpc/com.atproto.space.applyWrites', { method: 'POST', headers: { 'content-type': 'application/json' }, body })) as {
          results?: { cid?: string }[];
        };
        return { ok: true, cids: writes.map((_, index) => results?.[index]?.cid) };
      } catch (error) {
        if (error instanceof SpaceError && (error.error === 'RecordAlreadyExists' || error.error === 'RecordNotFound')) return { ok: false, error: error.error };
        throw error;
      }
    },
    async listRepoOps({ since, cursor }) {
      try {
        return (await json(query('listRepoOps', { space, repo: did, since, cursor, limit: String(opsPageSize) }))) as unknown as RepoOpsPage;
      } catch (error) {
        if (error instanceof SpaceError && error.error === 'InvalidCursor') return { error: 'InvalidCursor' };
        throw error;
      }
    },
    async getRepo() {
      return call(query('getRepo', { space, repo: did }), {}, { maxBytes: repoMaxBytes, timeoutMs: repoTimeoutMs });
    },
    // No answer body.
    async deleteSpace() {
      await call('/xrpc/com.atproto.space.deleteSpace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ space }) });
    },
    async registerSync({ credentialKey, notify }) {
      const { token } = (await json(query('getDelegationToken', { space }))) as { token: string };
      const { credential, spaceRev } = (await post('authorizeSpaceSync', { space, credentialKey, delegationToken: token, notify })) as {
        credential: string;
        spaceRev?: string;
      };
      return { credential, spaceRev };
    },
  };
}

async function readAtMost(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    // The throw ends the loop, which cancels the stream.
    if (size > maxBytes) throw new Error('Answer too large');
    chunks.push(chunk);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

function errorName(body: Uint8Array): string | undefined {
  try {
    const { error } = JSON.parse(new TextDecoder().decode(body)) as { error?: unknown };
    return typeof error === 'string' ? error : undefined;
  } catch {
    return undefined;
  }
}
