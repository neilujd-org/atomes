// The one-time notice for a reader who had Shared categories before Profiles
// replaced them (ATO-186, ADR 0022 "At the deploy"): their Library is no longer
// public, copies held by others may stay, Profile settings is where to choose again.
// The migration of that step sets the flag, an `account_setting` row of the
// Account in `library.sqlite`; dismissing it deletes the row. Not a reader record:
// it stays out of the export, and an Account delete forgets it with its other settings.
// Always for the Account of the browser session: no request names an Account.
//   GET    /api/sharing-notice  { pending }
//   DELETE /api/sharing-notice  { pending: false }
import type { DatabaseSync } from 'node:sqlite';
import type { AccountId } from './accounts';

export const sharingNoticePath = '/api/sharing-notice';

const flagName = 'sharing-ended-notice';

export interface SharingNotice {
  pending(account: AccountId): boolean;
  dismiss(account: AccountId): void;
}

// `db` has run `librarySteps` (migrations.ts).
export function createSharingNotice(db: DatabaseSync): SharingNotice {
  return {
    pending: (account) => db.prepare('select 1 from account_setting where account = ? and name = ?').get(account, flagName) !== undefined,
    dismiss(account) {
      db.prepare('delete from account_setting where account = ? and name = ?').run(account, flagName);
    },
  };
}

export interface SharingNoticeDeps {
  account: AccountId;
  notice: SharingNotice;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export function handleSharingNoticeRequest(request: Request, { account, notice }: SharingNoticeDeps): Response {
  if (new URL(request.url).pathname !== sharingNoticePath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method === 'DELETE') notice.dismiss(account);
  else if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or DELETE' });
  return reply(200, { pending: notice.pending(account) });
}
