// Accounts with no activity for 2 years (ATO-78, ADR 0016 amendment
// 2026-12-22). Once a day the server (start-up.ts) warns each Account with an
// email address by one mail 30 days before the delete, then deletes it with the
// full delete of "Delete my account". An Account with no email address is
// deleted at 2 years with no mail. An Admin is never warned or deleted.
//
// The inactive day is the last active day (ADR 0020), else the sign-up day. The
// warning day (`account.inactive_warning_day`) is written only after the mail
// server took the mail, and counts only when it is later than the inactive
// day: any activity after the mail ends the warning (accounts.ts `seen` also
// clears it). A date that is empty, malformed or after today stops everything
// for that Account. Each Account is read again just before its delete.
// The log has counts and error texts only: no address, no Account ID.
import type { DatabaseSync } from 'node:sqlite';
import { translator } from '../i18n/i18n';
import { errorLogText, type AccountId } from './accounts';
import { writeLog } from './admin-log';
import type { Mail, SendMail } from './mail';

export const inactiveRunEveryMs = 24 * 3_600_000;
// A bug or a wrong clock deletes at most this many Accounts a night; the rest wait for the next run.
export const perRun = 20;
const warningDays = 30;
const dayMs = 86_400_000;

export interface InactiveDeps {
  // `library.sqlite`, with `librarySteps` run.
  db: DatabaseSync;
  isAdmin: (account: AccountId) => boolean;
  sendMail: SendMail;
  site: string;
  // The full delete (account-data.ts `forgetAccount`).
  forget: (account: AccountId) => Promise<{ sharedLeft: boolean }>;
}

interface Row {
  id: AccountId;
  created_at: string;
  last_active_day: string | null;
  inactive_warning_day: string | null;
  email: string | null;
}

type Step = { do: 'warn'; deleteOn: number } | { do: 'delete' };

// Midnight UTC of a `YYYY-MM-DD` day that exists; undefined for anything else.
function dayOf(text: string | null | undefined): number | undefined {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const at = Date.parse(`${text}T00:00:00Z`);
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== text ? undefined : at;
}

const twoYearsAfter = (at: number) => {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear() + 2, date.getUTCMonth(), date.getUTCDate());
};

// What to do with the Account today; undefined: nothing.
function stepOf(row: Row, today: number): { step: Step; inactive: number } | undefined {
  const inactive = row.last_active_day === null ? dayOf(row.created_at.slice(0, 10)) : dayOf(row.last_active_day);
  if (inactive === undefined || inactive > today) return undefined;
  const deleteOn = twoYearsAfter(inactive);
  if (row.email === null) return today >= deleteOn ? { step: { do: 'delete' }, inactive } : undefined;
  const warned = dayOf(row.inactive_warning_day);
  if (warned === undefined || warned <= inactive || warned > today) {
    return today >= deleteOn - warningDays * dayMs ? { step: { do: 'warn', deleteOn: Math.max(deleteOn, today + warningDays * dayMs) }, inactive } : undefined;
  }
  return today >= deleteOn && today >= warned + warningDays * dayMs ? { step: { do: 'delete' }, inactive } : undefined;
}

const select = `select a.id, a.created_at, a.last_active_day, a.inactive_warning_day, i.value as email
  from account a left join identity i on i.account = a.id and i.kind = 'email'`;

// One mail in English and French: the instance stores no Account language.
export function inactiveMail(to: string, deleteOn: number, site: string): Mail {
  const [en, fr] = (['en', 'fr'] as const).map((language) => {
    const t = translator(language);
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(deleteOn);
    return { subject: t('mail.inactive.subject', date), text: t('mail.inactive.text', date, site, new URL('/privacy', site).href) };
  });
  return { to, subject: `${en.subject} / ${fr.subject}`, text: `${en.text}\n\n---\n\n${fr.text}` };
}

export async function runInactiveAccounts(deps: InactiveDeps, now = Date.now()): Promise<void> {
  const { db } = deps;
  const today = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  const due = (db.prepare(select).all() as unknown as Row[])
    .flatMap((row) => {
      const found = deps.isAdmin(row.id) ? undefined : stepOf(row, today);
      return found ? [{ row, ...found }] : [];
    })
    .sort((a, b) => a.inactive - b.inactive);
  const warnings = due.filter(({ step }) => step.do === 'warn');
  const deletes = due.filter(({ step }) => step.do === 'delete');
  const counts = { warned: 0, deleted: 0, failed: 0, sharedLeft: 0, waiting: Math.max(0, warnings.length - perRun) + Math.max(0, deletes.length - perRun) };
  for (const { row, step } of warnings.slice(0, perRun)) {
    if (step.do !== 'warn' || row.email === null) continue;
    try {
      await deps.sendMail(inactiveMail(row.email, step.deleteOn, deps.site));
      db.prepare('update account set inactive_warning_day = ? where id = ?').run(new Date(today).toISOString().slice(0, 10), row.id);
      counts.warned++;
    } catch (error) {
      counts.failed++;
      console.warn(`Inactive Accounts: a warning mail failed: ${errorLogText(error)}`);
    }
  }
  for (const { row } of deletes.slice(0, perRun)) {
    try {
      // Read again now: the reader may have come back, or become an Admin, since the list.
      const fresh = db.prepare(`${select} where a.id = ?`).get(row.id) as Row | undefined;
      if (!fresh || deps.isAdmin(fresh.id) || stepOf(fresh, today)?.step.do !== 'delete') continue;
      // The log line first, as for the delete by an Admin: no delete with no trace.
      writeLog(db, { admin: null, action: 'account.delete', target: fresh.id, detail: 'inactive' }, now);
      const { sharedLeft } = await deps.forget(fresh.id);
      counts.deleted++;
      if (sharedLeft) counts.sharedLeft++;
    } catch (error) {
      counts.failed++;
      console.warn(`Inactive Accounts: a delete failed: ${errorLogText(error)}`);
    }
  }
  if (Object.values(counts).some((count) => count > 0)) {
    console.log(
      `Inactive Accounts: ${counts.warned} warned, ${counts.deleted} deleted (${counts.sharedLeft} with records left on the PDS), ${counts.failed} failed, ${counts.waiting} left for the next run`,
    );
  }
}
