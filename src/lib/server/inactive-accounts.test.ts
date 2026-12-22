import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { forgetAccount } from './account-data';
import { createAccounts, type AccountId, type Accounts } from './accounts';
import { readLog } from './admin-log';
import { createCoverPhotos } from './cover-photos';
import { runInactiveAccounts, type InactiveDeps } from './inactive-accounts';
import type { Mail } from './mail';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createRoles } from './roles';

const day = (text: string) => Date.parse(`${text}T09:00:00Z`);

let db: DatabaseSync;
let accounts: Accounts;
let mails: Mail[];
let deleted: AccountId[];
let deps: InactiveDeps;

beforeEach(() => {
  db = openDatabase(':memory:', librarySteps);
  accounts = createAccounts(db);
  mails = [];
  deleted = [];
  deps = {
    db,
    isAdmin: (account) => createRoles(db).rolesOf(account).includes('admin'),
    sendMail: (mail) => {
      mails.push(mail);
      return Promise.resolve();
    },
    site: 'https://atomes.example.org',
    forget: (account) => {
      deleted.push(account);
      accounts.forget(account);
      return Promise.resolve({ sharedLeft: false });
    },
  };
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  accounts.close();
  vi.restoreAllMocks();
});

// An Account made on `created`, last seen on `lastActive` (null: never seen).
function reader(email: string | undefined, created: string, lastActive: string | null): AccountId {
  const account = email ? accounts.ofEmail(email) : accounts.ofDid(`did:plc:${created.replaceAll('-', '')}${Math.random().toString(36).slice(2, 8)}`);
  db.prepare('update account set created_at = ?, last_active_day = ? where id = ?').run(`${created}T10:00:00.000Z`, lastActive, account);
  return account;
}

describe('an Account with an email address', () => {
  test('active in the last 2 years less 30 days: never warned, never deleted', async () => {
    reader('recent@example.org', '2024-01-01', '2024-12-03');
    await runInactiveAccounts(deps, day('2026-11-01'));
    expect(mails).toEqual([]);
    expect(deleted).toEqual([]);
  });

  test('is warned once 30 days before the 2 years, then deleted at 2 years', async () => {
    const account = reader('old@example.org', '2024-01-01', '2024-12-01');
    await runInactiveAccounts(deps, day('2026-11-01'));
    expect(mails.map((mail) => mail.to)).toEqual(['old@example.org']);
    expect(mails[0].text).toContain('December 1, 2026');
    expect(mails[0].text).toContain('1 décembre 2026');
    expect(mails[0].text).toContain('https://atomes.example.org');
    // A run again the same day, or the next days, sends no second mail and deletes nothing.
    await runInactiveAccounts(deps, day('2026-11-01'));
    await runInactiveAccounts(deps, day('2026-11-30'));
    expect(mails).toHaveLength(1);
    expect(deleted).toEqual([]);
    await runInactiveAccounts(deps, day('2026-12-01'));
    expect(deleted).toEqual([account]);
    // The script deleted it: the Admin Log has a line with no Admin.
    expect(readLog(db, day('2026-12-01'))).toMatchObject([{ admin: null, action: 'account.delete', target: account, detail: 'inactive' }]);
  });

  test('past 2 years at the first run: warned first, deleted 30 days after the mail', async () => {
    reader('older@example.org', '2023-01-01', '2023-06-01');
    await runInactiveAccounts(deps, day('2026-11-01'));
    expect(mails[0].text).toContain('December 1, 2026');
    await runInactiveAccounts(deps, day('2026-11-30'));
    expect(deleted).toEqual([]);
    await runInactiveAccounts(deps, day('2026-12-01'));
    expect(deleted).toHaveLength(1);
  });

  test('with no last active day, the 2 years count from the sign-up day', async () => {
    reader('never@example.org', '2024-12-01', null);
    await runInactiveAccounts(deps, day('2026-10-31'));
    expect(mails).toEqual([]);
    await runInactiveAccounts(deps, day('2026-11-01'));
    expect(mails).toHaveLength(1);
  });

  test('active after the warning: kept, and the warning is cleared', async () => {
    const account = reader('back@example.org', '2024-01-01', '2024-12-01');
    await runInactiveAccounts(deps, day('2026-11-01'));
    accounts.seen(account, day('2026-11-20'));
    await runInactiveAccounts(deps, day('2026-12-02'));
    expect(deleted).toEqual([]);
    // A new period with no activity gets its own warning.
    await runInactiveAccounts(deps, day('2028-10-21'));
    expect(mails).toHaveLength(2);
  });

  test('active on the day of the warning, after the mail: kept', async () => {
    const account = reader('same-day@example.org', '2024-01-01', '2024-12-01');
    await runInactiveAccounts(deps, day('2026-11-01'));
    accounts.seen(account, day('2026-11-01') + 3_600_000);
    await runInactiveAccounts(deps, day('2026-12-02'));
    expect(deleted).toEqual([]);
  });

  test('a failed mail: no warning kept, no delete, and the next run tries again', async () => {
    reader('fails@example.org', '2024-01-01', '2024-12-01');
    const ok = reader('ok@example.org', '2024-01-01', '2024-12-01');
    const send = deps.sendMail;
    deps.sendMail = (mail) => (mail.to === 'fails@example.org' ? Promise.reject(new Error('550 no mailbox fails@example.org')) : send(mail));
    await runInactiveAccounts(deps, day('2026-11-01'));
    await runInactiveAccounts(deps, day('2026-12-01'));
    expect(deleted).toEqual([ok]);
    deps.sendMail = send;
    await runInactiveAccounts(deps, day('2026-12-02'));
    expect(mails.map((mail) => mail.to)).toEqual(['ok@example.org', 'fails@example.org']);
    // No address in the log.
    const lines = vi.mocked(console.warn).mock.calls.flat().join('\n');
    expect(lines).toContain('mail');
    expect(lines).not.toContain('@example.org');
  });
});

describe('an Account with no email address', () => {
  test('is deleted at 2 years with no mail', async () => {
    const account = reader(undefined, '2024-01-01', '2024-12-01');
    await runInactiveAccounts(deps, day('2026-11-30'));
    expect(deleted).toEqual([]);
    await runInactiveAccounts(deps, day('2026-12-01'));
    expect(mails).toEqual([]);
    expect(deleted).toEqual([account]);
  });
});

test('an Admin is never warned and never deleted', async () => {
  const admin = reader('admin@example.org', '2020-01-01', '2020-01-01');
  createRoles(db).grant(admin, null);
  reader(undefined, '2020-01-01', '2020-01-01');
  await runInactiveAccounts(deps, day('2026-12-01'));
  await runInactiveAccounts(deps, day('2027-12-01'));
  expect(mails).toEqual([]);
  expect(deleted).not.toContain(admin);
});

test('a malformed, empty or future date never causes a warning or a delete', async () => {
  for (const [index, lastActive] of ['', 'yesterday', '2024-13-45', '2024-02-30', '2027-01-01'].entries()) {
    reader(undefined, '2020-01-01', lastActive);
    reader(`bad${index}@example.org`, '2020-01-01', lastActive);
  }
  const noSignUp = reader(undefined, '2020-01-01', null);
  db.prepare("update account set created_at = 'garbage' where id = ?").run(noSignUp);
  await runInactiveAccounts(deps, day('2026-12-01'));
  expect(mails).toEqual([]);
  expect(deleted).toEqual([]);
});

test('a warning of an earlier period of no activity does not count', async () => {
  // A backup restore or an old write: the warning day is before the last active day.
  const account = reader('restored@example.org', '2022-01-01', '2024-12-01');
  db.prepare("update account set inactive_warning_day = '2024-06-01' where id = ?").run(account);
  await runInactiveAccounts(deps, day('2026-12-01'));
  expect(deleted).toEqual([]);
  expect(mails).toHaveLength(1);
});

test('a reader who opens the app between the list and the delete is kept', async () => {
  const first = reader(undefined, '2020-01-01', '2020-01-01');
  const second = reader(undefined, '2020-01-01', '2020-01-02');
  const forget = deps.forget;
  // The first delete takes time; the second reader opens the app meanwhile.
  deps.forget = async (account) => {
    if (account === first) accounts.seen(second, day('2026-12-01'));
    return forget(account);
  };
  await runInactiveAccounts(deps, day('2026-12-01'));
  expect(deleted).toEqual([first]);
});

test('one failed delete does not stop the others', async () => {
  const first = reader(undefined, '2020-01-01', '2020-01-01');
  const second = reader(undefined, '2020-01-01', '2020-01-02');
  const forget = deps.forget;
  deps.forget = (account) => (account === first ? Promise.reject(new Error(`PDS down for ${account}`)) : forget(account));
  await runInactiveAccounts(deps, day('2026-12-01'));
  expect(deleted).toEqual([second]);
  expect(vi.mocked(console.warn).mock.calls.flat().join('\n')).not.toContain(first);
});

test('at most 20 deletes and 20 warnings a run, the oldest first', async () => {
  const oldest = reader(undefined, '2019-01-01', '2019-01-01');
  for (let index = 0; index < 25; index++) reader(undefined, '2020-01-01', '2020-01-01');
  for (let index = 0; index < 25; index++) reader(`many${index}@example.org`, '2020-01-01', '2020-01-01');
  await runInactiveAccounts(deps, day('2026-12-01'));
  expect(deleted).toHaveLength(20);
  expect(deleted[0]).toBe(oldest);
  expect(mails).toHaveLength(20);
  await runInactiveAccounts(deps, day('2026-12-02'));
  expect(deleted).toHaveLength(26);
  expect(mails).toHaveLength(25);
});

describe('the delete', () => {
  // The full delete of "Delete my account" (forgetAccount), with the real Cover Photo store.
  test('also deletes the Cover Photos of the Account, and only those', async () => {
    const photos = createCoverPhotos(db);
    const keep = () => undefined;
    deps.forget = (account) =>
      forgetAccount(account, {
        accounts,
        library: { forget: keep },
        sharing: { forget: () => Promise.resolve({ sharedLeft: false }) },
        publishing: { forget: () => Promise.resolve({ publishedLeft: false }) },
        auth: { forget: keep },
        revoke: () => Promise.resolve(),
        catalog: { forgetAuthor: keep },
        push: { forget: keep },
        experimental: { forget: keep },
        profiles: { forget: keep },
        hidden: { forget: keep },
        guests: { forget: keep },
        giftChecks: { forget: keep },
        photos,
      });
    const gone = reader(undefined, '2024-01-01', '2024-06-01');
    const other = reader('active@example.org', '2024-01-01', '2026-11-01');
    photos.put(gone, '9782723478991', new Uint8Array([0xff, 0xd8, 0xff]));
    photos.put(other, '9782723478991', new Uint8Array([0xff, 0xd8, 0xff]));

    await runInactiveAccounts(deps, day('2026-12-01'));

    expect(photos.list(gone)).toEqual([]);
    expect(photos.list(other)).toHaveLength(1);
  });
});
