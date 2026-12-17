// The Profile settings and the search by name, for the Account of the browser
// session only: src/lib/server/profile.ts. A signed-out request gets 401.
// PUT and POST: the middleware refuses them from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, profileStore } from '../../../lib/server/instance';
import { handleProfileRequest } from '../../../lib/server/profile';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleProfileRequest(request, { account: reader.account, profiles: profileStore() });
};
