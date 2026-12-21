// The limits and the count of Gift Check (ADR 0022). `library.sqlite`, tables
// `gift_check_use` and `gift_check_day`, so a restart keeps them, as the
// sign-in limits are kept (sign-in-codes.ts). Not reader records: out of the
// export; an Account delete forgets the rows of its Profile.
//   10 checks a day for each visitor (an IP address signed out, an Account
//   signed in) on each Profile, 100 a day in all on each Profile. A day is a
//   UTC day; a refused check says how long until the next one.
// The visitor is kept only as a hash and only until its day ends. The count
// of the last 30 days is a number for each day: no ISBN, no visitor.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AccountId } from './accounts';

export const dailyVisitor = 10;
export const dailyTotal = 100;
export const countDays = 30;

const dayMs = 24 * 60 * 60 * 1000;

export type Taken = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface GiftChecks {
  // Counts one check of `visitor` (`ip:<address>` or `account:<id>`) on the Profile of `owner`, if the limits allow it.
  take(owner: AccountId, visitor: string): Taken;
  // The checks answered on the Profile in the last 30 days (today included).
  count(owner: AccountId): number;
  // Account delete.
  forget(account: AccountId): void;
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

// `db` has run `librarySteps` (migrations.ts).
export function createGiftChecks({ db, now = Date.now }: { db: DatabaseSync; now?: () => number }): GiftChecks {
  return {
    take(owner, visitor) {
      const day = dayOf(now());
      db.prepare('delete from gift_check_use where day < ?').run(day);
      db.prepare('delete from gift_check_day where day <= ?').run(dayOf(now() - countDays * dayMs));
      const key = createHash('sha256').update(`${owner}:${day}:${visitor}`).digest('hex');
      // One transaction: a limit is checked and the check counted together.
      db.exec('begin immediate');
      try {
        const used = (db.prepare('select count from gift_check_use where profile = ? and day = ? and visitor = ?').get(owner, day, key) as { count: number } | undefined)?.count ?? 0;
        const total = (db.prepare('select count from gift_check_day where profile = ? and day = ?').get(owner, day) as { count: number } | undefined)?.count ?? 0;
        if (used >= dailyVisitor || total >= dailyTotal) {
          db.exec('commit');
          return { allowed: false, retryAfterSeconds: Math.ceil((Date.parse(day) + dayMs - now()) / 1000) };
        }
        db.prepare(
          'insert into gift_check_use (profile, day, visitor, count) values (?, ?, ?, 1) on conflict (profile, day, visitor) do update set count = count + 1',
        ).run(owner, day, key);
        db.prepare('insert into gift_check_day (profile, day, count) values (?, ?, 1) on conflict (profile, day) do update set count = count + 1').run(owner, day);
        db.exec('commit');
        return { allowed: true };
      } catch (error) {
        db.exec('rollback');
        throw error;
      }
    },
    count(owner) {
      const since = dayOf(now() - (countDays - 1) * dayMs);
      const row = db.prepare('select coalesce(sum(count), 0) as n from gift_check_day where profile = ? and day >= ?').get(owner, since) as { n: number };
      return row.n;
    },
    forget(account) {
      db.prepare('delete from gift_check_use where profile = ?').run(account);
      db.prepare('delete from gift_check_day where profile = ?').run(account);
    },
  };
}
