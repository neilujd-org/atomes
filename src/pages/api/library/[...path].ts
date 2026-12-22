// The reader's Private records on this instance (ADR 0012): src/lib/server/library-api.ts.
// A change that a published Public Profile shows also goes to the reader's PDS,
// after the answer (src/lib/server/publishing.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, coverPhotoStore, libraryStore, publishingService } from '../../../lib/server/instance';
import { handleLibraryRequest, lexiconRules } from '../../../lib/server/library-api';
import { logFailure } from '../../../lib/server/sharing';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  const publishing = await publishingService();
  const store = libraryStore();
  return handleLibraryRequest(request, {
    account: reader.account,
    store,
    rules: lexiconRules,
    onWrite: (collection, rkey) => {
      // A Cover Photo goes with the last Copy of its ISBN (ATO-34).
      if (collection === 'app.atomes.copy') coverPhotoStore().keepCopies(reader.account, store);
      publishing.recordChanged(reader.account, collection, rkey).catch((error: unknown) => logFailure('publish', error));
    },
  });
};
