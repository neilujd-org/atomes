// Hidden marks (ADR 0022, glossary: Hidden): the Works, Series and Labels that a
// reader keeps off their Profile, whatever its Audience. `library.sqlite`, table
// `hidden`. Not a record on the PDS: it never leaves this server, but the export
// holds it. An Account delete forgets it.
//   GET /api/hidden   { works, series, labels, items }: the marks of the reader, and
//                     each with the name the reader saw (`items`, for their list)
//   PUT /api/hidden   { kind: 'work' | 'series' | 'label', id, hidden: boolean, name?: string }; 200 the same
// Always for the Account of the browser session: no request names an Account.
import type { DatabaseSync } from 'node:sqlite';
import { hiddenKinds, type HiddenKind, type HiddenMarks } from '../library/hidden';
import { isSeriesId, isWorkId } from '../library/ids';
import type { AccountId } from './accounts';

export const hiddenPath = '/api/hidden';
const longestLabelKey = 64;
const longestName = 200;

export interface HiddenItem {
  kind: HiddenKind;
  id: string;
  name: string;
}

export interface Hidden {
  marks(account: AccountId): HiddenMarks;
  items(account: AccountId): HiddenItem[];
  set(account: AccountId, kind: HiddenKind, id: string, hidden: boolean, name?: string): void;
  // Account delete.
  forget(account: AccountId): void;
}

const lists = { work: 'works', series: 'series', label: 'labels' } as const;

// `db` has run `librarySteps` (migrations.ts).
export function createHidden(db: DatabaseSync): Hidden {
  return {
    marks(account) {
      const marks: HiddenMarks = { works: [], series: [], labels: [] };
      for (const { kind, id } of this.items(account)) marks[lists[kind]].push(id);
      return marks;
    },
    items(account) {
      return db.prepare('select kind, id, name from hidden where account = ? order by id').all(account) as unknown as HiddenItem[];
    },
    set(account, kind, id, hidden, name = '') {
      if (hidden) {
        db.prepare('insert into hidden (account, kind, id, name) values (?, ?, ?, ?) on conflict (account, kind, id) do update set name = excluded.name').run(account, kind, id, name);
      }
      else db.prepare('delete from hidden where account = ? and kind = ? and id = ?').run(account, kind, id);
    },
    forget(account) {
      db.prepare('delete from hidden where account = ?').run(account);
    },
  };
}

export interface HiddenDeps {
  account: AccountId;
  hidden: Hidden;
  // A mark was saved (the Public Profile follows).
  onChanged?: (account: AccountId) => void;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const invalid = (message: string) => reply(400, { error: 'InvalidHidden', message });

const named = {
  work: isWorkId,
  series: isSeriesId,
  label: (id: string) => id.length > 0 && id.length <= longestLabelKey && /^[\w.~-]+$/.test(id),
};

export async function handleHiddenRequest(request: Request, { account, hidden, onChanged }: HiddenDeps): Promise<Response> {
  if (new URL(request.url).pathname !== hiddenPath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method === 'PUT') {
    const { kind, id, hidden: hide, name } = ((await request.json().catch(() => undefined)) ?? {}) as Record<string, unknown>;
    if (!hiddenKinds.includes(kind as HiddenKind) || typeof id !== 'string' || typeof hide !== 'boolean') return invalid('Send a kind, an identifier and hidden as true or false.');
    if (!named[kind as HiddenKind](id)) return invalid(`Not a ${kind as string} identifier.`);
    if (name !== undefined && typeof name !== 'string') return invalid('The name is text.');
    hidden.set(account, kind as HiddenKind, id, hide, name?.trim().slice(0, longestName));
    onChanged?.(account);
  } else if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or PUT' });
  return reply(200, { ...hidden.marks(account), items: hidden.items(account) });
}
