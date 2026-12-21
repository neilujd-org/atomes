// The "Email me when a reader accepts my request" switch of Settings, for the Account of the browser session only: src/lib/server/guest-mail.ts.
// PUT: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../lib/server/auth';
import { authDeps, guestMailSetting } from '../../lib/server/instance';
import { handleGuestMailRequest } from '../../lib/server/guest-mail';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleGuestMailRequest(request, { account: reader.account, setting: guestMailSetting() });
};
