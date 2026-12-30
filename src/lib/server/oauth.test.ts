import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto';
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
  return { client: await createOAuthClient(settings, store), jwk, store };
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

// ATO-215: a session that @atproto/oauth-client-node 0.5.16 stored (the version
// before 0.6) still works, so the upgrade signs no reader out. 0.5.16 stored the
// DPoP key as `privateJwk` of a generated key: kty, crv, x, y and d only, no
// "alg" and no "kid" (the members node:crypto exports). No PDS is called: the
// stub answers the authorization server metadata and the record list (a read).
test('a session stored by the previous OAuth client restores and signs its DPoP proofs with the stored key', async () => {
  const pds = 'https://pds.test';
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const asked: { url: string; dpop: string | null; authorization: string | null }[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    asked.push({ url: request.url, dpop: request.headers.get('dpop'), authorization: request.headers.get('authorization') });
    if (request.url === `${pds}/.well-known/oauth-authorization-server`) {
      return Promise.resolve(
        Response.json({
          issuer: pds,
          authorization_endpoint: `${pds}/oauth/authorize`,
          token_endpoint: `${pds}/oauth/token`,
          pushed_authorization_request_endpoint: `${pds}/oauth/par`,
          require_pushed_authorization_requests: true,
          response_types_supported: ['code'],
          scopes_supported: ['atproto'],
          dpop_signing_alg_values_supported: ['ES256'],
          token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
          token_endpoint_auth_signing_alg_values_supported: ['ES256'],
          client_id_metadata_document_supported: true,
        }),
      );
    }
    return Promise.resolve(Response.json({ records: [] }));
  });
  try {
    const { client, jwk, store } = await confidentialClient();
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const dpopJwk = privateKey.export({ format: 'jwk' });
    await store.sessions().set(did, {
      dpopJwk,
      authMethod: { method: 'private_key_jwt', kid: jwk.kid },
      tokenSet: {
        iss: pds,
        sub: did,
        aud: pds,
        scope: oauthScope,
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        token_type: 'DPoP',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      },
    });

    const repo = await repoAccess(client, grantsRetiredSharing, retiredSharedCollections).repoOf(did);
    await repo!.list(retiredSharedCollections[0]);

    const listCall = asked.find(({ url }) => url.startsWith(`${pds}/xrpc/`))!;
    expect(listCall.authorization).toBe('DPoP access-token');
    const [header, payload, signature] = listCall.dpop!.split('.');
    const { jwk: proofKey } = JSON.parse(Buffer.from(header, 'base64url').toString()) as { jwk: JsonWebKey };
    expect(proofKey).toMatchObject({ x: dpopJwk.x, y: dpopJwk.y });
    const signed = verify('sha256', Buffer.from(`${header}.${payload}`), { key: createPublicKey({ key: dpopJwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
    expect(signed).toBe(true);
    // Still stored: the session was not dropped as malformed.
    expect(await store.sessions().get(did)).toBeDefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
