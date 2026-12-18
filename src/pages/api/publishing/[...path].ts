// Publishing a Public Profile on the AT Protocol Account, for the Account of the
// browser session only: src/lib/server/publishing-api.ts. A signed-out request
// gets 401. PUT and POST: the middleware refuses them from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, publishingService } from '../../../lib/server/instance';
import { handlePublishingRequest } from '../../../lib/server/publishing-api';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handlePublishingRequest(request, { account: reader.account, publishing: await publishingService() });
};
