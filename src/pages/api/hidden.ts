// The Hidden marks of the Account of the browser session only: src/lib/server/hidden.ts.
// A signed-out request gets 401. PUT: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../lib/server/auth';
import { logFailure } from '../../lib/server/sharing';
import { handleHiddenRequest } from '../../lib/server/hidden';
import { authDeps, hiddenStore, publishingService } from '../../lib/server/instance';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleHiddenRequest(request, { account: reader.account, hidden: hiddenStore(),
    // A Hidden mark changes what the Public Profile shows: the PDS follows, after the answer.
    onChanged: (account) => void publishingService().then((publishing) => publishing.changed(account)).catch((error: unknown) => logFailure('publish', error)),
  });
};
