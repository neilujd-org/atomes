// The Cover Photos of the Account of the browser session only: src/lib/server/cover-photos.ts.
// A signed-out request gets 401. PUT and DELETE: the middleware refuses them from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { handleCoverPhotoRequest } from '../../../lib/server/cover-photos';
import { authDeps, coverPhotoStore, libraryStore } from '../../../lib/server/instance';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleCoverPhotoRequest(request, { account: reader.account, photos: coverPhotoStore(), library: libraryStore() });
};
