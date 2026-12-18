import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { giftCheckCountPath, giftCheckPath, handleGiftCheck, handleGiftCheckCount } from './gift-check-api';
import { createGiftChecks, dailyTotal, dailyVisitor, type GiftChecks } from './gift-checks';
import { createGuests, type Guests } from './guests';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, type Profiles } from './profile';
import { allPartsOff } from '../library/visible';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const lea = 'account-lea' as AccountId;
const isbn = '9782723478991';
let profiles: Profiles;
let guests: Guests;
let checks: GiftChecks;
let asked: [AccountId, string][];

const settings = { name: 'Julie', audience: 'public' as const, parts: allPartsOff, indexing: false, giftCheck: true };
const linkOf = (account: AccountId) => profiles.settings(account).link!;
const check = (visitor: AccountId | undefined, body: unknown = { link: linkOf(julie), isbn }, ip = '203.0.113.1') =>
  handleGiftCheck(new Request(`http://x${giftCheckPath}`, { method: 'POST', body: JSON.stringify(body) }), {
    visitor,
    ip,
    profiles,
    guests,
    checks,
    answer: (owner, asking) => {
      asked.push([owner, asking]);
      return Promise.resolve('has-it');
    },
  });

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  profiles = createProfiles(db);
  guests = createGuests(db);
  checks = createGiftChecks({ db });
  asked = [];
  profiles.save(julie, settings);
});

describe('who may use Gift Check', () => {
  test('a signed-out visitor checks a Public Profile', async () => {
    const response = await check(undefined);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ answer: 'has-it' });
    expect(asked).toEqual([[julie, isbn]]);
  });

  test('a signed-out visitor is refused on a Shared and on a Private Profile', async () => {
    for (const audience of ['shared', 'private'] as const) {
      profiles.save(julie, { ...settings, audience });

      expect((await check(undefined)).status).toBe(401);
    }
    expect(asked).toEqual([]);
  });

  test('a signed-in reader checks a Shared and a Private Profile, Guest or not', async () => {
    for (const audience of ['shared', 'private'] as const) {
      profiles.save(julie, { ...settings, audience });

      expect((await check(paul)).status).toBe(200);
    }
  });

  test('a blocked Account is refused, on every Audience', async () => {
    guests.block(julie, paul);
    for (const audience of ['public', 'shared', 'private'] as const) {
      profiles.save(julie, { ...settings, audience });

      expect((await check(paul)).status).toBe(403);
    }
    expect((await check(lea)).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  test('a signed-out visitor with no readable address is refused, so none shares a counter with the others', async () => {
    const response = await check(undefined, undefined, '');

    expect(response.status).toBe(401);
    expect(asked).toHaveLength(0);
  });

  test('with the switch off, or an unknown link, there is nothing to check', async () => {
    expect((await check(paul, { link: 'nope', isbn })).status).toBe(404);
    profiles.save(julie, { ...settings, giftCheck: false });

    expect((await check(paul)).status).toBe(404);
  });

  test('the owner is named by the link only: another field of the body changes nothing', async () => {
    profiles.save(paul, { ...settings, name: 'Paul' });

    await check(undefined, { link: linkOf(julie), isbn, owner: paul, account: paul });

    expect(asked).toEqual([[julie, isbn]]);
  });
});

describe('what a visitor asks', () => {
  test('a typed ISBN-10 is read as its ISBN-13; no ISBN is a 400 that counts for nothing', async () => {
    expect((await check(paul, { link: linkOf(julie), isbn: '2-7234-7899-8' })).status).toBe(200);
    expect(asked[0][1]).toBe('9782723478991');
    const bad = await check(paul, { link: linkOf(julie), isbn: '12345' });

    expect(bad.status).toBe(400);
    expect(checks.count(julie)).toBe(1);
  });
});

describe('the limits, through the route', () => {
  test('the 11th check of one IP on one Profile says when to try again', async () => {
    for (let n = 0; n < dailyVisitor; n++) expect((await check(undefined)).status).toBe(200);

    const refused = await check(undefined);

    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await refused.json()) as { retryAfterSeconds: number }).toMatchObject({ error: 'TooManyChecks' });
    expect((await check(undefined, undefined, '203.0.113.2')).status).toBe(200);
  });

  test('the 11th check of one Account is refused wherever the Account comes from', async () => {
    for (let n = 0; n < dailyVisitor; n++) await check(paul, undefined, `203.0.113.${n}`);

    expect((await check(paul, undefined, '198.51.100.1')).status).toBe(429);
    expect((await check(lea)).status).toBe(200);
  });

  test('the 101st check of the day on one Profile is refused', async () => {
    for (let n = 0; n < dailyTotal; n++) expect((await check(undefined, undefined, `10.0.${Math.floor(n / dailyVisitor)}.1`)).status).toBe(200);

    expect((await check(undefined, undefined, '10.9.9.9')).status).toBe(429);
  });
});

describe('the count for the owner', () => {
  test('is a number, GET only', async () => {
    await check(paul);
    await check(undefined);

    const response = handleGiftCheckCount(new Request(`http://x${giftCheckCountPath}`), { account: julie, checks });

    expect(await response.json()).toEqual({ count: 2 });
    expect(handleGiftCheckCount(new Request(`http://x${giftCheckCountPath}`, { method: 'POST' }), { account: julie, checks }).status).toBe(405);
  });
});
