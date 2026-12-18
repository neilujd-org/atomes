// The one-time notice after sharing by category ended, for the Account of the browser session only: src/lib/server/sharing-notice.ts.
// DELETE: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../lib/server/auth';
import { authDeps, sharingNotice } from '../../lib/server/instance';
import { handleSharingNoticeRequest } from '../../lib/server/sharing-notice';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleSharingNoticeRequest(request, { account: reader.account, notice: sharingNotice() });
};
