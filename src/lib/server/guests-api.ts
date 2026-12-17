// The owner's side of Guests (ADR 0022), for the Account of the browser
// session only: the routes check it first, and every action reaches the
// caller's own Guests, never another reader's. `id` is the Account id of the
// visitor: a requester shows by display name, `null` when they have none,
// never an email address or an Account Reference.
//   GET  /api/profile/guests          { requests: [{ id, name }], guests: [{ id, name }] }
//   GET  /api/profile/guests/count    { pending }, for the badge of Settings
//   POST /api/profile/guests/<accept|ignore|block|remove>  { id }  the same list as GET
// Asking is a form of the Profile page (src/pages/profile/[link].astro).
import type { AccountId } from './accounts';
import type { Guests } from './guests';
import type { Profiles } from './profile';

export const guestsPath = '/api/profile/guests';

export interface GuestDeps {
  account: AccountId;
  guests: Guests;
  profiles: Pick<Profiles, 'settings'>;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const actions = ['accept', 'ignore', 'block', 'remove'] as const;

export async function handleGuestRequest(request: Request, { account, guests, profiles }: GuestDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  const action = pathname.slice(guestsPath.length + 1);
  const named = (ids: AccountId[]) => ids.map((id) => ({ id, name: profiles.settings(id).name || null }));
  const list = () => reply(200, { requests: named(guests.requests(account)), guests: named(guests.guests(account)) });

  if (pathname === guestsPath) return request.method === 'GET' ? list() : reply(405, { error: 'MethodNotAllowed', message: 'Use GET' });
  if (action === 'count') return reply(200, { pending: guests.requests(account).length });
  if (!actions.includes(action as (typeof actions)[number])) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method !== 'POST') return reply(405, { error: 'MethodNotAllowed', message: 'Use POST' });
  const { id } = ((await request.json().catch(() => undefined)) ?? {}) as { id?: unknown };
  if (typeof id !== 'string' || id === '') return reply(400, { error: 'InvalidGuest', message: 'Send the id of a reader.' });
  guests[action as (typeof actions)[number]](account, id as AccountId);
  return list();
}
