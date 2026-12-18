// Export, import and delete, for the Account of the browser session only: src/lib/server/account-data.ts.
// The import and the delete are POSTs: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { catalog } from '../../../lib/catalog/instance';
import { handleAccountRequest } from '../../../lib/server/account-data';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { logFailure } from '../../../lib/server/sharing';
import { accountStore, authDeps, experimentalSettings, hiddenStore, guestStore, giftCheckStore, libraryStore, profileStore, pushSubscriptions, publishingService, sharingService } from '../../../lib/server/instance';

export const ALL: APIRoute = async ({ request }) => {
  const deps = await authDeps();
  const reader = readerOf(request, deps);
  if (!reader) return signedOut();
  const sharing = await sharingService();
  return handleAccountRequest(request, {
    account: reader.account,
    onWrite: (collection, rkey) => {
      sharing.recordChanged(reader.account, collection, rkey).catch((error: unknown) => logFailure('mirror', error));
    },
    accounts: accountStore(),
    library: libraryStore(),
    sharing,
    publishing: await publishingService(),
    auth: deps.store,
    revoke: (did) => deps.oauth.revoke(did),
    catalog: catalog(),
    push: pushSubscriptions(),
    experimental: experimentalSettings(),
    profiles: profileStore(),
    hidden: hiddenStore(),
    guests: guestStore(),
    giftChecks: giftCheckStore(),
  });
};
