import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { grantsRetiredSharing, identityScope, oauthScope } from '../auth/client-config';
import { retiredSharedCollections } from '../sharing/retired';
import { createAccounts } from './accounts';
import { createAuthStore } from './auth-store';
import { openDatabase } from './migrate';
import { authSteps, librarySteps } from './migrations';
import { createOAuthClient, oauthPort, repoAccess } from './oauth';
import { secretBox } from './secret-box';
import { readSettings } from './settings';

// Built with a new key, as an https instance is; no PDS is called.
async function confidentialClient() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...privateKey.export({ format: 'jwk' }), kid: randomUUID(), alg: 'ES256' };
  const settings = readSettings({
    PUBLIC_APP_ORIGIN: 'https://atomes.test',
    SESSION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    OAUTH_PRIVATE_KEY: JSON.stringify(jwk),
    SMTP_URL: 'smtp://127.0.0.1:2525',
    MAIL_FROM: 'atomes@atomes.test',
  });
  const accounts = createAccounts(openDatabase(':memory:', librarySteps));
  const store = createAuthStore({ db: openDatabase(':memory:', authSteps(accounts)), box: secretBox(settings.sessionKey) });
  return { client: await createOAuthClient(settings, store), jwk };
}

// /oauth/jwks.json serves `client.jwks`: the private part of the key must never be in it.
test('the served key set holds the public key only', async () => {
  const { client, jwk } = await confidentialClient();
  const served = JSON.parse(JSON.stringify(client.jwks)) as { keys: Record<string, unknown>[] };

  expect(served.keys).toHaveLength(1);
  expect(served.keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', kid: jwk.kid, x: jwk.x, y: jwk.y });
  expect(served.keys[0]).not.toHaveProperty('d');
  expect(JSON.stringify(served)).not.toContain(jwk.d);
});

test('the confidential client signs its assertions with private_key_jwt', async () => {
  const { client } = await confidentialClient();

  expect(client.clientMetadata).toMatchObject({
    client_id: 'https://atomes.test/oauth/client-metadata.json',
    token_endpoint_auth_method: 'private_key_jwt',
    jwks_uri: 'https://atomes.test/oauth/jwks.json',
  });
});

// A browser signed in with /dev/sign-in-as, or whose OAuth session ended, has
// no session to write with: the reader signs in again for Atomes to write. No PDS is called.
test('a reader with no OAuth session has no repo to write to', async () => {
  const { client } = await confidentialClient();

  expect(await repoAccess(client, grantsRetiredSharing, retiredSharedCollections).repoOf('did:plc:abcdefghijklmnopqrstuvwx')).toBeUndefined();
});

test('authorize asks the PDS for the identity only, or for write access, as the server chose (ATO-76)', async () => {
  const { client } = await confidentialClient();
  const authorize = vi.spyOn(client, 'authorize').mockResolvedValue(new URL('https://pds.test/oauth/authorize'));
  const port = oauthPort(client);
  await port.authorize('reader.test', 'state', 'identity');
  await port.authorize('reader.test', 'state', 'write');
  expect(authorize.mock.calls.map(([, options]) => options?.scope)).toEqual([identityScope, oauthScope]);
});
