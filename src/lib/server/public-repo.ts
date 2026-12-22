// The reader's public repo on their PDS, where a Public Profile lives (ADR 0003,
// ADR 0013, ADR 0022). The server calls it with the reader's OAuth session
// (`session.fetchHandler`, oauth.ts). It refuses, before any call, every
// collection the caller did not name: Loans stay off the PDS whatever the
// caller asks.
import type { FetchHandler } from '../space/queued-store';

export interface PublicRepo {
  // Every record of the collection, all pages.
  list(collection: string): Promise<{ rkey: string; value: unknown }[]>;
  put(collection: string, rkey: string, record: object): Promise<void>;
  // Deleting a record that is not there succeeds.
  delete(collection: string, rkey: string): Promise<void>;
}

export class PdsError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
  ) {
    super(`PDS answered ${status} ${error}`);
    this.name = 'PdsError';
  }
}

// The PDS refused more writes for now (429), or the sync stopped to leave half
// of the hourly limit to the reader's other apps. Not a failure: the reader
// stays pending and the next run goes on (retry-pending.ts).
export class RateLimitedError extends PdsError {
  constructor() {
    super(429, 'RateLimitExceeded');
    this.name = 'RateLimitedError';
  }
}

export interface Pacing {
  // Waits that many milliseconds. Tests pass one that does not wait.
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

const realPacing: Pacing = { wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now: () => Date.now() };
// Same as the reference client (bookhive-sync): 5 tries, backoff min(30 s, 1 s × 2^n).
const tries = 5;
const longestWaitMs = 30_000;
// At most 4 writes a second, from the start of each.
const writeGapMs = 250;

// When the limit resets, from the answer: `RateLimit-Reset` (the PDS sends a
// Unix time in seconds; a small number is read as seconds from now, as in the
// IETF draft), else `Retry-After` (seconds).
function resetOf(response: Response, now: number): number | undefined {
  const reset = Number(response.headers.get('ratelimit-reset') ?? Number.NaN);
  if (Number.isFinite(reset) && reset > 0) return reset > 1e9 ? reset * 1000 : now + reset * 1000;
  const after = Number(response.headers.get('retry-after') ?? Number.NaN);
  if (Number.isFinite(after) && after >= 0) return now + after * 1000;
  return undefined;
}

// Less than half of the limit left: the rest is the reader's, for their other apps.
function overBudget(response: Response): boolean {
  const limit = Number(response.headers.get('ratelimit-limit') ?? Number.NaN);
  const remaining = Number(response.headers.get('ratelimit-remaining') ?? Number.NaN);
  return Number.isFinite(limit) && Number.isFinite(remaining) && remaining < limit / 2;
}

// `allowed`: the collections the caller may touch. Publishing a Public Profile
// passes the published ones (sharing/published.ts); deleting what sharing by
// category left passes the retired ones (sharing/retired.ts). Never `app.atomes.loan`.
//
// A 429 or 5xx answer is tried again, a few times, after a pause (on 429, until
// the time the PDS gives, when it is at most 30 s); a 429 that stays throws
// RateLimitedError. Writes are paced, and stop with RateLimitedError when less
// than half of the limit the PDS announces is left. The limits come from the
// PDS headers: a self-hosted PDS sets its own.
export function publicRepo(fetchHandler: FetchHandler, did: string, allowed: readonly string[], pacing: Pacing = realPacing): PublicRepo {
  const { wait, now } = pacing;
  let nextWrite = 0;

  function shared(collection: string) {
    if (!allowed.includes(collection)) throw new Error(`${collection} is never published`);
  }

  // Answers carry no record value in errors: only the XRPC error name.
  async function call(pathname: string, init?: RequestInit): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt++) {
      const response = await fetchHandler(pathname, init);
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok) {
        if (init?.method === 'POST' && overBudget(response)) throw new RateLimitedError();
        return payload;
      }
      const backoff = Math.min(longestWaitMs, 1000 * 2 ** attempt);
      const last = attempt === tries - 1;
      if (response.status === 429) {
        const reset = resetOf(response, now());
        const until = reset === undefined ? backoff : reset - now();
        if (last || until > longestWaitMs) throw new RateLimitedError();
        await wait(Math.max(0, until));
      } else if (response.status >= 500 && !last) await wait(backoff);
      else throw new PdsError(response.status, typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`);
    }
  }

  async function post(method: string, body: object) {
    const gap = nextWrite - now();
    if (gap > 0) await wait(gap);
    // From the start of this write: a PDS slower than the gap adds no pause.
    nextWrite = now() + writeGapMs;
    return call(`/xrpc/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  return {
    async list(collection) {
      shared(collection);
      const records: { rkey: string; value: unknown }[] = [];
      let cursor: string | undefined;
      do {
        const query = new URLSearchParams({ repo: did, collection, limit: '100' });
        if (cursor) query.set('cursor', cursor);
        const page = (await call(`/xrpc/com.atproto.repo.listRecords?${query}`)) as {
          records?: { uri: string; value: unknown }[];
          cursor?: string;
        };
        const found = page.records ?? [];
        for (const { uri, value } of found) records.push({ rkey: uri.slice(uri.lastIndexOf('/') + 1), value });
        cursor = found.length > 0 ? page.cursor : undefined;
      } while (cursor);
      return records;
    },
    async put(collection, rkey, record) {
      shared(collection);
      await post('com.atproto.repo.putRecord', { repo: did, collection, rkey, record });
    },
    async delete(collection, rkey) {
      shared(collection);
      try {
        await post('com.atproto.repo.deleteRecord', { repo: did, collection, rkey });
      } catch (error) {
        if (!(error instanceof PdsError && error.error === 'RecordNotFound')) throw error;
      }
    },
  };
}
