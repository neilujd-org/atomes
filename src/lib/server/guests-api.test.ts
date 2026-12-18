import { beforeEach, describe, expect, test } from 'vitest';
import { allPartsOff } from '../library/visible';
import type { AccountId } from './accounts';
import { createGuests, type Guests } from './guests';
import { handleGuestRequest } from './guests-api';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, type Profiles } from './profile';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const lea = 'account-lea' as AccountId;
let guests: Guests;
let profiles: Profiles;

const accepted: unknown[][] = [];
const call = (account: AccountId, path: string, body?: unknown) =>
  handleGuestRequest(
    new Request(`http://x/api/profile/guests${path}`, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) }),
    { account, guests, profiles, onAccepted: (...args) => accepted.push(args) },
  );

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  guests = createGuests(db);
  profiles = createProfiles(db);
  profiles.save(paul, { name: 'Paul', audience: 'private', parts: allPartsOff, indexing: false, giftCheck: false });
});

describe('the Guests routes of the owner', () => {
  test('accept tells onAccepted once, with the language the visitor asked in; nothing for a visitor who did not ask', async () => {
    accepted.length = 0;
    guests.ask(julie, paul, 'fr');

    await call(julie, '/accept', { id: paul });
    await call(julie, '/accept', { id: paul });
    await call(julie, '/accept', { id: lea });

    expect(accepted).toEqual([[julie, paul, 'fr']]);
  });

  test('lists the requests by display name, a reader with no Profile as null, and counts them', async () => {
    guests.ask(julie, paul);
    guests.ask(julie, lea);

    const listed = (await (await call(julie, '')).json()) as { requests: { id: string; name: string | null }[]; guests: unknown[] };
    expect(listed.requests).toEqual([
      { id: paul, name: 'Paul' },
      { id: lea, name: null },
    ]);
    expect(await (await call(julie, '/count')).json()).toEqual({ pending: 2 });
  });

  test('accept makes a Guest, remove ends it, block stops new requests', async () => {
    guests.ask(julie, paul);
    guests.ask(julie, lea);

    await call(julie, '/accept', { id: paul });
    expect(guests.isGuest(julie, paul)).toBe(true);
    await call(julie, '/remove', { id: paul });
    expect(guests.isGuest(julie, paul)).toBe(false);
    const answer = await call(julie, '/block', { id: lea });
    expect(answer.status).toBe(200);
    guests.ask(julie, lea);
    expect(guests.requests(julie)).toEqual([]);
  });

  test('an action only reaches the Guests of the caller', async () => {
    guests.ask(julie, lea);
    await call(paul, '/accept', { id: lea });

    expect(guests.isGuest(julie, lea)).toBe(false);
    expect(guests.isGuest(paul, lea)).toBe(false);
  });

  test('refuses a body with no id and an unknown action', async () => {
    expect((await call(julie, '/accept', {})).status).toBe(400);
    expect((await call(julie, '/nope', { id: paul })).status).toBe(404);
  });
});
