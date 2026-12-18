// The reader's Private records on this instance (ADR 0012): src/lib/server/library-api.ts.
// A change that a published Public Profile shows also goes to the reader's PDS,
// after the answer (src/lib/server/publishing.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, libraryStore, publishingService } from '../../../lib/server/instance';
import { handleLibraryRequest, lexiconRules } from '../../../lib/server/library-api';
import { logFailure } from '../../../lib/server/sharing';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  const publishing = await publishingService();
  return handleLibraryRequest(request, {
    account: reader.account,
    store: libraryStore(),
    rules: lexiconRules,
    onWrite: (collection, rkey) => {
      publishing.recordChanged(reader.account, collection, rkey).catch((error: unknown) => logFailure('publish', error));
    },
  });
};
