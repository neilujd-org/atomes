// Guests of a Private Profile (ADR 0022, "Guests"): a reader of the instance
// asks, the owner decides. `library.sqlite`, tables `guest_request`, `guest`
// and `guest_block`, each a pair (owner, visitor) of Account ids. Not reader
// records: they stay out of the export; an Account delete forgets every row
// where the Account is the owner or the visitor.
// An ignored or a blocked request never shows as a refusal: `asked` stays true.
import type { DatabaseSync } from 'node:sqlite';
import { parseLanguage, type Language } from '../i18n/i18n';
import type { AccountId } from './accounts';

export interface Guests {
  isGuest(owner: AccountId, visitor: AccountId): boolean;
  // True once the visitor asked, whatever the owner did with it (even a Block).
  asked(owner: AccountId, visitor: AccountId): boolean;
  // A request of the visitor, with the language of their app (for the mail of the accept). Nothing for a Guest, a blocked reader or a reader who already asked.
  ask(owner: AccountId, visitor: AccountId, language?: Language): void;
  // The owner blocked the visitor: no request, no Gift Check.
  blocked(owner: AccountId, visitor: AccountId): boolean;
  // The visitors whose request waits for the owner, oldest first.
  requests(owner: AccountId): AccountId[];
  guests(owner: AccountId): AccountId[];
  // Make a Guest of a reader who asked: the language they asked in (null when not kept). Undefined when nothing was accepted.
  accept(owner: AccountId, visitor: AccountId): { language: Language | null } | undefined;
  // Take the request off the list; the visitor still sees Asked.
  ignore(owner: AccountId, visitor: AccountId): void;
  // No new request from the visitor; a Guest or a request of theirs goes.
  block(owner: AccountId, visitor: AccountId): void;
  remove(owner: AccountId, visitor: AccountId): void;
  // Account delete: both sides.
  forget(account: AccountId): void;
}

// `db` has run `librarySteps` (migrations.ts).
export function createGuests(db: DatabaseSync): Guests {
  const has = (table: string, owner: AccountId, visitor: AccountId) => db.prepare(`select 1 from ${table} where owner = ? and visitor = ?`).get(owner, visitor) !== undefined;
  const drop = (table: string, owner: AccountId, visitor: AccountId) => void db.prepare(`delete from ${table} where owner = ? and visitor = ?`).run(owner, visitor);
  const visitors = (sql: string, owner: AccountId) => (db.prepare(sql).all(owner) as { visitor: AccountId }[]).map(({ visitor }) => visitor);
  return {
    isGuest: (owner, visitor) => has('guest', owner, visitor),
    asked: (owner, visitor) => has('guest_request', owner, visitor) || has('guest_block', owner, visitor),
    ask(owner, visitor, language) {
      if (has('guest', owner, visitor) || has('guest_block', owner, visitor)) return;
      db.prepare('insert or ignore into guest_request (owner, visitor, ignored, language) values (?, ?, 0, ?)').run(owner, visitor, language ?? null);
    },
    blocked: (owner, visitor) => has('guest_block', owner, visitor),
    requests: (owner) => visitors('select visitor from guest_request where owner = ? and ignored = 0 order by rowid', owner),
    guests: (owner) => visitors('select visitor from guest where owner = ? order by rowid', owner),
    accept(owner, visitor) {
      const row = db.prepare('select language from guest_request where owner = ? and visitor = ?').get(owner, visitor) as { language: string | null } | undefined;
      if (!row || has('guest_block', owner, visitor)) return undefined;
      drop('guest_request', owner, visitor);
      db.prepare('insert or ignore into guest (owner, visitor) values (?, ?)').run(owner, visitor);
      return { language: parseLanguage(row.language) ?? null };
    },
    ignore(owner, visitor) {
      db.prepare('update guest_request set ignored = 1 where owner = ? and visitor = ?').run(owner, visitor);
    },
    block(owner, visitor) {
      drop('guest', owner, visitor);
      drop('guest_request', owner, visitor);
      db.prepare('insert or ignore into guest_block (owner, visitor) values (?, ?)').run(owner, visitor);
    },
    remove: (owner, visitor) => drop('guest', owner, visitor),
    forget(account) {
      for (const table of ['guest_request', 'guest', 'guest_block']) db.prepare(`delete from ${table} where owner = ? or visitor = ?`).run(account, account);
    },
  };
}
