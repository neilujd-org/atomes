// Gift Check for a visitor (ADR 0022): one ISBN, one answer.
//   POST /api/gift-check  { link, isbn }  -> 200 { answer }
//        400 InvalidIsbn { problem }    not an ISBN (not counted)
//        401 SignedOut                  a Shared or Private Profile asks for a session
//        403 Refused                    a blocked Account
//        404 NotFound                   no such link, or the switch is off
//        429 TooManyChecks { retryAfterSeconds }, and a Retry-After header
//   GET  /api/profile/gift-check  { count }  for the owner: the checks of the last 30 days
// The Profile comes from the link, never from the client's idea of its owner;
// the visitor is the session Account, or the IP address when signed out.
import { readIsbn } from '../library/ids';
import type { GiftAnswer } from '../library/gift-check';
import type { AccountId } from './accounts';
import type { GiftChecks } from './gift-checks';
import type { Guests } from './guests';
import type { Profiles } from './profile';

export const giftCheckPath = '/api/gift-check';
export const giftCheckCountPath = '/api/profile/gift-check';

export interface GiftCheckDeps {
  // The Account of the browser session, undefined when signed out.
  visitor: AccountId | undefined;
  // The address of the client (client-ip.ts), for a signed-out visitor.
  ip: string | undefined;
  profiles: Pick<Profiles, 'byLink'>;
  guests: Pick<Guests, 'blocked'>;
  checks: Pick<GiftChecks, 'take'>;
  // The answer for an ISBN-13 on the Profile of the Account.
  answer(owner: AccountId, isbn: string): Promise<GiftAnswer>;
}

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

export async function handleGiftCheck(request: Request, deps: GiftCheckDeps): Promise<Response> {
  const { visitor, ip, profiles, guests, checks } = deps;
  if (request.method !== 'POST') return reply(405, { error: 'MethodNotAllowed', message: 'Use POST' });
  const { link, isbn } = ((await request.json().catch(() => undefined)) ?? {}) as Record<string, unknown>;
  if (typeof link !== 'string' || typeof isbn !== 'string') return reply(400, { error: 'InvalidIsbn', problem: 'not-isbn', message: 'Send a link and an ISBN.' });
  const profile = profiles.byLink(link);
  if (!profile?.giftCheck) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (profile.audience !== 'public' && !visitor) return reply(401, { error: 'SignedOut', message: 'Sign in to check.' });
  if (visitor && guests.blocked(profile.account, visitor)) return reply(403, { error: 'Refused', message: 'Refused.' });
  const read = readIsbn(isbn);
  if ('problem' in read) return reply(400, { error: 'InvalidIsbn', problem: read.problem, message: 'Not an ISBN.' });
  // No readable address: refuse, rather than count every such visitor under one `ip:unknown` limit.
  if (!visitor && !ip) return reply(401, { error: 'SignedOut', message: 'Sign in to check.' });
  const taken = checks.take(profile.account, visitor ? `account:${visitor}` : `ip:${ip}`);
  if (!taken.allowed) {
    return reply(429, { error: 'TooManyChecks', retryAfterSeconds: taken.retryAfterSeconds, message: 'Too many checks. Try again later.' }, { 'retry-after': String(taken.retryAfterSeconds) });
  }
  return reply(200, { answer: await deps.answer(profile.account, read.isbn) });
}

export function handleGiftCheckCount(request: Request, { account, checks }: { account: AccountId; checks: Pick<GiftChecks, 'count'> }): Response {
  if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET' });
  return reply(200, { count: checks.count(account) });
}

