// The real OAuthPort: `@atproto/oauth-client-node` (ADR 0013, spike 0003). The
// only file that knows the OAuth library. Handles are resolved by this server
// (DNS and https), so Bluesky does not learn who signs in.
// - With PUBLIC_APP_ORIGIN: a confidential client (`private_key_jwt`, ES256).
// - Without it (local development): the loopback public client on 127.0.0.1.
import {
  JoseKey,
  NodeOAuthClient,
  OAuthCallbackError,
  OAuthResolverError,
  TokenInvalidError,
  TokenRefreshError,
  TokenRevokedError,
  buildAtprotoLoopbackClientMetadata,
  requestLocalLock,
  type NodeSavedSession,
  type NodeSavedState,
} from '@atproto/oauth-client-node';
import { callbackPath, confidentialClientMetadata, identityScope, oauthScope } from '../auth/client-config';
import { isNetworkFailure } from '../network';
import { NoInviteError } from './accounts';
import type { AuthStore } from './auth-store';
import { SignInError, type OAuthPort } from './auth';
import { publicRepo } from './public-repo';
import { SpaceError, spaceCapability, spaceHost, type SpaceHosts } from './space-host';
import type { RepoAccess } from './sharing';
import type { Settings } from './settings';

export async function createOAuthClient(settings: Settings, store: AuthStore): Promise<NodeOAuthClient> {
  const stores = {
    stateStore: store.states<NodeSavedState>(),
    sessionStore: store.sessions<NodeSavedSession>(),
    // One process per instance (ADR 0007): two refreshes at once would revoke the session.
    requestLock: requestLocalLock,
  };
  if (!settings.appOrigin) {
    return new NodeOAuthClient({
      ...stores,
      clientMetadata: buildAtprotoLoopbackClientMetadata({
        scope: oauthScope,
        redirect_uris: [`http://127.0.0.1:${settings.port}${callbackPath}`],
      }),
    });
  }
  // settings.ts checked that the key is there with an https origin.
  const jwk = JSON.parse(settings.oauthPrivateKey!) as Parameters<typeof JoseKey.fromJWK>[0];
  const metadata = confidentialClientMetadata(settings.appOrigin);
  return new NodeOAuthClient({
    ...stores,
    // The library takes mutable arrays.
    clientMetadata: {
      ...metadata,
      redirect_uris: [...metadata.redirect_uris],
      grant_types: [...metadata.grant_types],
      response_types: [...metadata.response_types],
    },
    keyset: [await JoseKey.fromJWK(jwk)],
  });
}

function signInError(error: unknown): unknown {
  if (error instanceof NoInviteError || error instanceof SignInError) return error;
  if (error instanceof OAuthCallbackError && error.params.get('error') === 'access_denied') {
    return new SignInError('cancelled', { cause: error });
  }
  if (error instanceof OAuthResolverError) return new SignInError('no-account', { cause: error });
  if (isNetworkFailure(error)) return new SignInError('unreachable', { cause: error });
  return error;
}

export function oauthPort(client: NodeOAuthClient): OAuthPort {
  return {
    async didOf(handle) {
      try {
        return (await client.oauthResolver.resolveIdentity(handle)).did;
      } catch (error) {
        throw signInError(error);
      }
    },
    async authorize(input, state, access) {
      try {
        // The library keeps `state` with the sign-in in progress and gives it back at the callback.
        return await client.authorize(input, { scope: access === 'write' ? oauthScope : identityScope, state });
      } catch (error) {
        throw signInError(error);
      }
    },
    async callback(params) {
      try {
        const { session, state } = await client.callback(params);
        return { did: session.did, state: state ?? undefined };
      } catch (error) {
        throw signInError(error);
      }
    },
    async handleOf(did) {
      try {
        const { handle } = await client.oauthResolver.resolveIdentity(did);
        if (handle && handle !== 'handle.invalid') return handle;
      } catch {
        // The DID still names the account.
      }
      return did;
    },
    revoke: (did) => client.revoke(did),
  };
}

// The reader's public repo, written with their OAuth session (ADR 0013), for
// publishing (publishing.ts) and for deleting what sharing left (sharing.ts).
// Undefined when the session cannot write: there is none (a /dev/sign-in-as
// browser), it ended, or its granted scope lacks the collections. A network
// failure is thrown: it says nothing about the permission.
// `grants`: whether a granted scope covers what the caller writes (client-config.ts);
// `allowed`: the collections the repo accepts (public-repo.ts).
export function repoAccess(client: NodeOAuthClient, grants: (scope: string) => boolean, allowed: readonly string[]): RepoAccess {
  return {
    async repoOf(did) {
      try {
        const session = await client.restore(did);
        const { scope } = await session.getTokenInfo();
        if (!grants(scope)) return undefined;
        return publicRepo((pathname, init) => session.fetchHandler(pathname, init), did, allowed);
      } catch (error) {
        if (error instanceof TokenRefreshError || error instanceof TokenRevokedError || error instanceof TokenInvalidError) return undefined;
        throw error;
      }
    },
  };
}

// The DID and PDS of a handle or DID, for reading public records with no
// session (bookhive.ts). The library resolves the handle both ways and checks
// the DID document. Undefined when nothing answers or no PDS is named.
export function pdsOf(client: NodeOAuthClient): (identifier: string) => Promise<{ did: string; pds: string } | undefined> {
  return async (identifier) => {
    try {
      const { did, didDoc } = await client.oauthResolver.resolveIdentity(identifier);
      const service = didDoc.service?.find(({ id, type }) => id.endsWith('#atproto_pds') && type === 'AtprotoPersonalDataServer');
      return typeof service?.serviceEndpoint === 'string' ? { did, pds: service.serviceEndpoint } : undefined;
    } catch {
      return undefined;
    }
  };
}

// The Space host of each reader (ADR 0024), over their OAuth session. A session
// that ended throws SpaceError `session-lost`; a network failure, `unreachable`.
// `safeFetch`: for the capability probe, which carries no credential.
export function spaceHosts(client: NodeOAuthClient, safeFetch: (url: string, init: RequestInit) => Promise<Response>): SpaceHosts {
  const pds = pdsOf(client);
  return {
    capability: spaceCapability(async (did) => (await pds(did))?.pds, safeFetch),
    of: (did) =>
      spaceHost(async (pathname, init) => {
        try {
          const session = await client.restore(did);
          return await session.fetchHandler(pathname, init);
        } catch (error) {
          if (error instanceof TokenRefreshError || error instanceof TokenRevokedError || error instanceof TokenInvalidError) throw new SpaceError('session-lost');
          if (isNetworkFailure(error)) throw new SpaceError('unreachable');
          throw error;
        }
      }, did),
  };
}
