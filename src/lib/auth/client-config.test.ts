import { describe, expect, test } from 'vitest';
import { confidentialClientMetadata, grantsPublishing, grantsRetiredSharing, identityScope, oauthScope } from './client-config';

describe('confidentialClientMetadata', () => {
  test('is a confidential, DPoP-bound web client whose id, callback and keys sit on the app origin', () => {
    const metadata = confidentialClientMetadata('https://mymac.tail1234.ts.net/ignored/path');

    expect(metadata).toMatchObject({
      client_id: 'https://mymac.tail1234.ts.net/oauth/client-metadata.json',
      application_type: 'web',
      redirect_uris: ['https://mymac.tail1234.ts.net/oauth/callback'],
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      jwks_uri: 'https://mymac.tail1234.ts.net/oauth/jwks.json',
      dpop_bound_access_tokens: true,
    });
  });

  test('asks only for the Shared record collections: no Space, no blob, no generic scope', () => {
    const scopes = confidentialClientMetadata('https://atomes.example.org').scope.split(' ');

    expect(scopes).toEqual([
      'atproto',
      'repo?collection=app.atomes.readingStatus&collection=app.atomes.label&collection=app.atomes.follow&collection=app.atomes.copy&collection=app.atomes.toBuy&collection=app.atomes.profile',
    ]);
  });

  test.each(['http://mymac.tail1234.ts.net', 'not a url'])('refuses %o', (origin) => {
    expect(() => confidentialClientMetadata(origin)).toThrow();
  });
});

describe('grantsRetiredSharing', () => {
  test('the scope Atomes asks for lets the server delete what sharing wrote', () => {
    expect(grantsRetiredSharing(oauthScope)).toBe(true);
  });

  test.each([
    'atproto repo:app.atomes.readingStatus repo:app.atomes.label repo:app.atomes.follow',
    'atproto repo:app.atomes.readingStatus?action=create&action=update&action=delete repo?collection=app.atomes.label&collection=app.atomes.follow',
    'atproto repo:*',
    'atproto transition:generic',
  ])('lets the server delete what sharing wrote with %o', (scope) => {
    expect(grantsRetiredSharing(scope)).toBe(true);
  });

  test.each([
    ['no repo scope', 'atproto'],
    ['a collection missing', 'atproto repo?collection=app.atomes.readingStatus&collection=app.atomes.label'],
    ['no delete, so nothing to delete with', 'atproto repo?collection=app.atomes.readingStatus&collection=app.atomes.label&collection=app.atomes.follow&action=create&action=update'],
    ['no atproto scope', 'repo?collection=app.atomes.readingStatus&collection=app.atomes.label&collection=app.atomes.follow'],
  ])('refuses %s', (_, scope) => {
    expect(grantsRetiredSharing(scope)).toBe(false);
  });
});

describe('grantsPublishing', () => {
  test('the scope Atomes asks for allows publishing, and never names Loans nor Reading Goals', () => {
    expect(grantsPublishing(oauthScope)).toBe(true);
    expect(oauthScope).not.toContain('loan');
    expect(oauthScope).not.toContain('goal');
  });

  test('a session signed in before Profiles must sign in again to publish', () => {
    expect(grantsPublishing('atproto repo?collection=app.atomes.readingStatus&collection=app.atomes.label&collection=app.atomes.follow')).toBe(false);
    expect(grantsRetiredSharing('atproto repo?collection=app.atomes.readingStatus&collection=app.atomes.label&collection=app.atomes.follow')).toBe(true);
  });
});

describe('identityScope (ATO-76)', () => {
  test('a sign-in for the identity only lets the server write nothing', () => {
    expect(identityScope).toBe('atproto');
    expect(grantsPublishing(identityScope)).toBe(false);
    expect(grantsRetiredSharing(identityScope)).toBe(false);
  });

  test('the client metadata declares the write scope too: a request may only ask for what it declares', () => {
    expect(confidentialClientMetadata('https://atomes.test').scope).toBe(oauthScope);
  });
});
