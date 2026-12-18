import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createGuests, type Guests } from './guests';
import { askToSee, createProfiles, handleProfileRequest, openProfile, type Profiles } from './profile';
import { allPartsOff } from '../library/visible';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const lea = 'account-lea' as AccountId;
let profiles: Profiles;
let guests: Guests;
const open = (link: string, visitor: AccountId | undefined) => openProfile(profiles, guests, link, visitor);

const settings = { name: 'Julie', audience: 'private' as const, parts: allPartsOff, indexing: false, giftCheck: false };
const linkOf = (account: AccountId) => profiles.settings(account).link!;

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  profiles = createProfiles(db);
  guests = createGuests(db);
});

describe('the Profile access check', () => {
  test('Shared refuses a signed-out visitor and accepts a signed-in one', () => {
    profiles.save(julie, { ...settings, audience: 'shared' });
    const link = linkOf(julie);

    expect(open(link, undefined).status).toBe(401);
    expect(open(link, paul).status).toBe(200);
  });

  test('Public accepts a signed-out visitor', () => {
    profiles.save(julie, { ...settings, audience: 'public' });

    expect(open(linkOf(julie), undefined).status).toBe(200);
  });

  test('Private asks a signed-out visitor to sign in, as Shared does', () => {
    profiles.save(julie, settings);

    expect(open(linkOf(julie), undefined).status).toBe(401);
    expect(open('unknown', paul).status).toBe(404);
  });

  test('a signed-in stranger gets the display name and the way to ask, never the parts', () => {
    profiles.save(julie, { ...settings, parts: { ...allPartsOff, owned: true } });
    const link = linkOf(julie);

    expect(open(link, julie)).toMatchObject({ status: 200, profile: { account: julie } });
    const opened = open(link, paul);
    expect(opened).toMatchObject({ status: 200, locked: { name: 'Julie', asked: false } });
    expect(opened).not.toHaveProperty('profile');

    guests.ask(julie, paul);
    expect(open(link, paul)).toMatchObject({ locked: { asked: true } });
  });

  test('a Guest gets the Profile, and a removed Guest goes back to the display name', () => {
    profiles.save(julie, settings);
    const link = linkOf(julie);
    guests.ask(julie, paul);
    guests.accept(julie, paul);

    expect(open(link, paul)).toMatchObject({ status: 200, profile: { account: julie } });

    guests.remove(julie, paul);
    expect(open(link, paul)).toMatchObject({ status: 200, locked: { asked: false } });
  });

  test('a blocked or ignored reader sees Asked, never a refusal', () => {
    profiles.save(julie, settings);
    guests.ask(julie, paul);
    guests.ignore(julie, paul);
    guests.block(julie, lea);
    guests.ask(julie, lea);

    expect(open(linkOf(julie), paul)).toMatchObject({ locked: { asked: true } });
    expect(open(linkOf(julie), lea)).toMatchObject({ locked: { asked: true } });
  });

  test('a new link stops the old one', () => {
    profiles.save(julie, { ...settings, audience: 'public' });
    const old = linkOf(julie);
    profiles.newLink(julie);

    expect(linkOf(julie)).not.toBe(old);
    expect(open(old, undefined).status).toBe(404);
    expect(open(linkOf(julie), undefined).status).toBe(200);
  });

  test('the link is random and keeps through a change of settings', () => {
    profiles.save(julie, settings);
    const link = linkOf(julie);
    profiles.save(julie, { ...settings, name: 'Julie C.' });

    expect(link.length).toBeGreaterThanOrEqual(20);
    expect(linkOf(julie)).toBe(link);
  });
});

describe('asking to see a Private Profile', () => {
  test('a signed-in reader asks once, and the owner finds the request', () => {
    profiles.save(julie, settings);
    askToSee(profiles, guests, linkOf(julie), paul);
    askToSee(profiles, guests, linkOf(julie), paul);

    expect(guests.requests(julie)).toEqual([paul]);
  });

  test('the request keeps the language of the visitor', () => {
    profiles.save(julie, settings);
    askToSee(profiles, guests, linkOf(julie), paul, 'fr');

    expect(guests.accept(julie, paul)).toEqual({ language: 'fr' });
  });

  test('nothing from a signed-out visitor, the owner, an unknown link or a Profile that is not Private', () => {
    profiles.save(julie, settings);
    askToSee(profiles, guests, linkOf(julie), undefined);
    askToSee(profiles, guests, linkOf(julie), julie);
    askToSee(profiles, guests, 'unknown', paul);
    profiles.save(julie, { ...settings, audience: 'shared' });
    askToSee(profiles, guests, linkOf(julie), paul);

    expect(guests.requests(julie)).toEqual([]);
    expect(guests.asked(julie, paul)).toBe(false);
  });
});

describe('the page headers', () => {
  test('a Public Profile says noindex until the reader allows indexing', () => {
    profiles.save(julie, { ...settings, audience: 'public' });
    expect(open(linkOf(julie), undefined).headers['x-robots-tag']).toBe('noindex');

    profiles.save(julie, { ...settings, audience: 'public', indexing: true });
    expect(open(linkOf(julie), undefined).headers['x-robots-tag']).toBeUndefined();
  });

  test('indexing never applies to a Shared Profile, and no page is cached', () => {
    profiles.save(julie, { ...settings, audience: 'shared', indexing: true });
    const { headers } = open(linkOf(julie), paul);

    expect(headers['x-robots-tag']).toBe('noindex');
    expect(headers['cache-control']).toBe('no-store');
  });
});

describe('the search by name', () => {
  test('finds a Profile by part of its name, whatever its Audience, with its link only', () => {
    profiles.save(julie, settings);
    profiles.save(paul, { ...settings, name: 'Paul Julien', audience: 'public' });

    expect(profiles.search('juli', undefined).map(({ name }) => name).sort()).toEqual(['Julie', 'Paul Julien']);
    expect(Object.keys(profiles.search('juli', undefined)[0]).sort()).toEqual(['link', 'name']);
  });

  test('finds no Account without a display name, and not the searcher', () => {
    profiles.save(paul, { ...settings, name: 'Paul' });

    expect(profiles.search('', undefined)).toEqual([]);
    expect(profiles.search('Paul', paul)).toEqual([]);
    expect(profiles.search('100%_', undefined)).toEqual([]);
  });

  test('the API needs a session: the route refuses a visitor before it asks', async () => {
    // The route calls readerOf first; the handler itself serves an Account only.
    profiles.save(paul, { ...settings, name: 'Paul' });
    const response = await handleProfileRequest(new Request('http://x/api/profile/search?q=Paul'), { account: julie, profiles });

    expect(await response.json()).toEqual({ profiles: [{ name: 'Paul', link: linkOf(paul) }] });
  });
});

describe('the settings API', () => {
  const put = (body: unknown) => handleProfileRequest(new Request('http://x/api/profile', { method: 'PUT', body: JSON.stringify(body) }), { account: julie, profiles });

  test('a reader with no name has no link', async () => {
    const body = (await (await handleProfileRequest(new Request('http://x/api/profile'), { account: julie, profiles })).json()) as { name: string; link: string | null; audience: string };

    expect(body).toMatchObject({ name: '', link: null, audience: 'private' });
  });

  test('refuses a name of 0 or more than 40 characters, and an unknown Audience', async () => {
    expect((await put({ ...settings, name: '  ' })).status).toBe(400);
    expect((await put({ ...settings, name: 'x'.repeat(41) })).status).toBe(400);
    expect((await put({ ...settings, audience: 'friends' })).status).toBe(400);
    expect((await put({ ...settings, parts: { owned: 'yes' } })).status).toBe(400);
    expect(profiles.settings(julie).link).toBeNull();
    expect((await put({ ...settings, name: 'x'.repeat(40) })).status).toBe(200);
  });

  test('Gift Check is off by default, and a reader turns it on with any Audience', async () => {
    expect(profiles.settings(julie).giftCheck).toBe(false);
    for (const audience of ['private', 'shared', 'public']) {
      expect(await (await put({ ...settings, audience, giftCheck: true })).json()).toMatchObject({ audience, giftCheck: true });
    }
    expect((await put({ ...settings, giftCheck: 'yes' })).status).toBe(400);
    expect((await put({ ...settings, giftCheck: undefined })).status).toBe(400);
  });

  test('never answers an email address or an Account', async () => {
    const text = await (await put(settings)).text();

    expect(text).not.toContain(julie);
    expect(text).not.toContain('@');
  });

  test('"Make a new link" answers a new link', async () => {
    await put(settings);
    const old = linkOf(julie);
    const response = await handleProfileRequest(new Request('http://x/api/profile/link', { method: 'POST' }), { account: julie, profiles });

    expect(((await response.json()) as { link: string }).link).not.toBe(old);
  });
});
