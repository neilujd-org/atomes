import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { AccountId, Did } from './accounts';
import { createHidden } from './hidden';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createProfiles, type Profiles } from './profile';
import { publicRepo } from './public-repo';
import { fakePublicRepo, type FakePublicRepo } from './public-repo.fake';
import { createPublishing, type Publishing } from './publishing';
import { handlePublishingRequest } from './publishing-api';
import { publishedCollections } from '../sharing/published';

const owner = 'account-owner' as AccountId;
const did = 'did:plc:owner' as Did;

let library: LibraryStore;
let profiles: Profiles;
let pds: FakePublicRepo;
let linked: boolean;
let noConsent: boolean;
let unreachable: boolean;
let publishing: Publishing;

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  library = createLibraryStore(openDatabase(':memory:', librarySteps));
  profiles = createProfiles(db);
  pds = fakePublicRepo(did);
  linked = true;
  noConsent = false;
  unreachable = false;
  publishing = createPublishing({
    db,
    library,
    profiles,
    hidden: createHidden(db),
    editions: () => new Map(),
    access: {
      repoOf: () => {
        if (unreachable) return Promise.reject(new TypeError('fetch failed'));
        return Promise.resolve(noConsent ? undefined : publicRepo(pds.handler, did, publishedCollections));
      },
    },
    didOf: () => (linked ? did : undefined),
  });
  profiles.save(owner, { name: 'Julien', audience: 'public', parts: { owned: true, statuses: true, toBuy: true, loans: true, follows: true, statistics: true }, indexing: false, giftCheck: false });
});

afterEach(() => {
  publishing.close();
  library.close();
});

const call = (method: string, path = '', body?: unknown) =>
  handlePublishingRequest(new Request(`https://atomes.test/api/publishing${path}`, body === undefined ? { method } : { method, body: JSON.stringify(body) }), { account: owner, publishing });

describe('the publishing API', () => {
  test('says nothing is published at first', async () => {
    const response = await call('GET');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ published: false, pending: false, canPublish: true, atproto: true, public: true });
  });

  test('publishes and unpublishes', async () => {
    expect(await (await call('PUT', '', { published: true })).json()).toMatchObject({ published: true });
    expect(pds.records.has('app.atomes.profile/self')).toBe(true);

    expect(await (await call('PUT', '', { published: false })).json()).toMatchObject({ published: false });
    expect(pds.records.size).toBe(0);
  });

  test('refuses when the Audience is not Public', async () => {
    profiles.save(owner, { name: 'Julien', audience: 'shared', parts: { owned: true, statuses: true, toBuy: true, loans: true, follows: true, statistics: true }, indexing: false, giftCheck: false });

    const response = await call('PUT', '', { published: true });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'NotPublic' });
    expect(pds.calls).toEqual([]);
  });

  test('refuses when no AT Protocol Account is linked', async () => {
    linked = false;

    const response = await call('PUT', '', { published: true });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'NoAtprotoAccount' });
  });

  test('asks the reader to sign in again when the session may not write', async () => {
    noConsent = true;

    expect((await call('PUT', '', { published: true })).status).toBe(403);
  });

  test('answers 503 when the PDS cannot be reached, with nothing saved', async () => {
    unreachable = true;

    expect((await call('PUT', '', { published: true })).status).toBe(503);
    expect(publishing.active(owner)).toBe(false);
  });

  test.each([{}, { published: 'yes' }, undefined])('refuses the body %o', async (body) => {
    expect((await call('PUT', '', body ?? { nothing: 1 })).status).toBe(400);
  });

  test('refuses another method or path', async () => {
    expect((await call('DELETE')).status).toBe(405);
    expect((await call('GET', '/sync')).status).toBe(405);
    expect((await call('GET', '/other')).status).toBe(404);
  });

  test('POST /sync tries the PDS again', async () => {
    await call('PUT', '', { published: true });
    pds.records.clear();

    await call('POST', '/sync');

    expect(pds.records.has('app.atomes.profile/self')).toBe(true);
  });
});
