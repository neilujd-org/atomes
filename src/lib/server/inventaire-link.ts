// The link of an Admin to their own Inventaire account (ATO-202, ADR 0020
// amendment 2026-12-22): the username, and the session cookie sealed with
// SESSION_ENCRYPTION_KEY. Never the password. One row per Admin, read only
// for that Admin. Unlink, a deleted Account (`accounts.forget`) and a revoked
// Admin role (`roles.revoke`) delete it. Inventaire keeps no session of its
// own: deleting our copy is all Unlink can do.
import type { DatabaseSync } from 'node:sqlite';
import type { InventaireSession } from './inventaire';
import type { SecretBox } from './secret-box';

export interface InventaireLinks {
  get(account: string): InventaireSession | undefined;
  set(account: string, session: InventaireSession, now?: number): void;
  remove(account: string): boolean;
}

// `db` has run `librarySteps`.
export function createInventaireLinks(db: DatabaseSync, box: SecretBox): InventaireLinks {
  return {
    get(account) {
      const row = db.prepare('select username, cookie from inventaire_link where account = ?').get(account) as { username: string; cookie: string } | undefined;
      if (!row) return undefined;
      try {
        return { username: row.username, cookie: box.open(row.cookie) as string };
      } catch {
        // Sealed with another key: SESSION_ENCRYPTION_KEY changed. The Admin links again.
        return undefined;
      }
    },
    set(account, session, now = Date.now()) {
      db.prepare('insert or replace into inventaire_link (account, username, cookie, linked_at) values (?, ?, ?, ?)').run(account, session.username, box.seal(session.cookie), now);
    },
    remove: (account) => db.prepare('delete from inventaire_link where account = ?').run(account).changes > 0,
  };
}
