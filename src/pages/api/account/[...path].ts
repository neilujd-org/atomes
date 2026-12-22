// Export, import and delete, for the Account of the browser session only: src/lib/server/account-data.ts.
// The import and the delete are POSTs: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { handleAccountRequest } from '../../../lib/server/account-data';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { logFailure } from '../../../lib/server/sharing';
import { deleteDeps } from '../../../lib/server/admin-instance';
import { authDeps, coverPhotoStore, hiddenStore, libraryStore, profileStore, publishingService } from '../../../lib/server/instance';

export const ALL: APIRoute = async ({ request }) => {
  const deps = await authDeps();
  const reader = readerOf(request, deps);
  if (!reader) return signedOut();
  const publishing = await publishingService();
  return handleAccountRequest(request, {
    ...(await deleteDeps()),
    account: reader.account,
    onWrite: (collection, rkey) => {
      publishing.recordChanged(reader.account, collection, rkey).catch((error: unknown) => logFailure('publish', error));
    },
    onImported: () => {
      publishing.changed(reader.account).catch((error: unknown) => logFailure('publish', error));
    },
    library: libraryStore(),
    profiles: profileStore(),
    hidden: hiddenStore(),
    photos: coverPhotoStore(),
  });
};
