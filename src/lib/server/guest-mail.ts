// The mail to a new Guest (ADR 0022, "Guests"; ADR 0016, amendment 2026-11-28):
// when the owner accepts a request, the visitor gets one email with the display
// name of the Profile and its link, sent only to an Account with an email
// address. The first mail that is not a Sign-in Code. It holds no record.
// The switch "Email me when a reader accepts my request" is on by default: the
// Account keeps a row `guest-accepted-mail-off` in `account_setting` (an
// opt-out, so no row means on; `experimental.forget` deletes it with the
// Account). A send failure never fails the accept: it is logged, with no address.
//   GET /api/guest-mail  { acceptedMail }
//   PUT /api/guest-mail  { acceptedMail: boolean }  200 the same; 400 InvalidSetting.
import type { DatabaseSync } from 'node:sqlite';
import { errorLogText, type Accounts, type AccountId } from './accounts';
import { guestAcceptedMail, type SendMail } from './mail';
import type { Language } from '../i18n/i18n';
import type { Profiles } from './profile';

export const guestMailPath = '/api/guest-mail';

const offName = 'guest-accepted-mail-off';

export interface GuestMailSwitch {
  wanted(account: AccountId): boolean;
  setWanted(account: AccountId, on: boolean): void;
}

// `db` has run `librarySteps` (migrations.ts).
export function createGuestMailSwitch(db: DatabaseSync): GuestMailSwitch {
  return {
    wanted: (account) => db.prepare('select 1 from account_setting where account = ? and name = ?').get(account, offName) === undefined,
    setWanted(account, on) {
      db.prepare(on ? 'delete from account_setting where account = ? and name = ?' : 'insert or ignore into account_setting (account, name) values (?, ?)').run(account, offName);
    },
  };
}

export interface GuestMailDeps {
  accounts: Pick<Accounts, 'identitiesOf'>;
  profiles: Pick<Profiles, 'settings'>;
  setting: Pick<GuestMailSwitch, 'wanted'>;
  sendMail: SendMail;
  site: string;
}

// `language`: the language of the Guest's app when they asked, `null` when it was not kept (English).
export async function mailNewGuest({ accounts, profiles, setting, sendMail, site }: GuestMailDeps, owner: AccountId, visitor: AccountId, language: Language | null): Promise<void> {
  const { email } = accounts.identitiesOf(visitor);
  if (!email || !setting.wanted(visitor)) return;
  const { name, link } = profiles.settings(owner);
  if (!link) return;
  try {
    await sendMail(guestAcceptedMail(email, language ?? 'en', site, name, new URL(`/profile/${link}`, site).href));
  } catch (error) {
    console.warn(`Guest-accepted mail failed: ${errorLogText(error).replaceAll(email, '[address]')}`);
  }
}

export interface GuestMailRequestDeps {
  account: AccountId;
  setting: GuestMailSwitch;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function handleGuestMailRequest(request: Request, { account, setting }: GuestMailRequestDeps): Promise<Response> {
  if (new URL(request.url).pathname !== guestMailPath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method === 'PUT') {
    const body = (await request.json().catch(() => undefined)) as { acceptedMail?: unknown } | undefined;
    if (typeof body?.acceptedMail !== 'boolean') return reply(400, { error: 'InvalidSetting', message: 'Send acceptedMail: true or false.' });
    setting.setWanted(account, body.acceptedMail);
  } else if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or PUT' });
  return reply(200, { acceptedMail: setting.wanted(account) });
}
