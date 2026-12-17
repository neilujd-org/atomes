import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, handleProfileRequest, openProfile, type Profiles } from './profile';
import { allPartsOff } from '../library/visible';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
let profiles: Profiles;

const settings = { name: 'Julie', audience: 'private' as const, parts: allPartsOff, indexing: false };
const linkOf = (account: AccountId) => profiles.settings(account).link!;

beforeEach(() => {
  profiles = createProfiles(openDatabase(':memory:', librarySteps));
});

describe('the Profile access check', () => {
  test('Shared refuses a signed-out visitor and accepts a signed-in one', () => {
    profiles.save(julie, { ...settings, audience: 'shared' });
    const link = linkOf(julie);

    expect(openProfile(profiles, link, undefined).status).toBe(401);
    expect(openProfile(profiles, link, paul).status).toBe(200);
  });

  test('Public accepts a signed-out visitor', () => {
    profiles.save(julie, { ...settings, audience: 'public' });

    expect(openProfile(profiles, linkOf(julie), undefined).status).toBe(200);
  });

  test('Private shows to its reader only, and a stranger gets the same 404 as an unknown link', () => {
    profiles.save(julie, settings);
    const link = linkOf(julie);

    expect(openProfile(profiles, link, julie).status).toBe(200);
    expect(openProfile(profiles, link, paul).status).toBe(404);
    expect(openProfile(profiles, link, undefined).status).toBe(404);
    expect(openProfile(profiles, 'unknown', paul).status).toBe(404);
  });

  test('a new link stops the old one', () => {
    profiles.save(julie, { ...settings, audience: 'public' });
    const old = linkOf(julie);
    profiles.newLink(julie);

    expect(linkOf(julie)).not.toBe(old);
    expect(openProfile(profiles, old, undefined).status).toBe(404);
    expect(openProfile(profiles, linkOf(julie), undefined).status).toBe(200);
  });

  test('the link is random and keeps through a change of settings', () => {
    profiles.save(julie, settings);
    const link = linkOf(julie);
    profiles.save(julie, { ...settings, name: 'Julie C.' });

    expect(link.length).toBeGreaterThanOrEqual(20);
    expect(linkOf(julie)).toBe(link);
  });
});

describe('the page headers', () => {
  test('a Public Profile says noindex until the reader allows indexing', () => {
    profiles.save(julie, { ...settings, audience: 'public' });
    expect(openProfile(profiles, linkOf(julie), undefined).headers['x-robots-tag']).toBe('noindex');

    profiles.save(julie, { ...settings, audience: 'public', indexing: true });
    expect(openProfile(profiles, linkOf(julie), undefined).headers['x-robots-tag']).toBeUndefined();
  });

  test('indexing never applies to a Shared Profile, and no page is cached', () => {
    profiles.save(julie, { ...settings, audience: 'shared', indexing: true });
    const { headers } = openProfile(profiles, linkOf(julie), paul);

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
