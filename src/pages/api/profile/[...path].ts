// The Profile settings and the search by name, for the Account of the browser
// session only: src/lib/server/profile.ts. A signed-out request gets 401.
// PUT and POST: the middleware refuses them from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, giftCheckStore, guestStore, mailNewGuestOf, profileStore, publishingService } from '../../../lib/server/instance';
import { guestsPath, handleGuestRequest } from '../../../lib/server/guests-api';
import { giftCheckCountPath, handleGiftCheckCount } from '../../../lib/server/gift-check-api';
import { errorLogText } from '../../../lib/server/accounts';
import { logFailure } from '../../../lib/server/sharing';
import { handleProfileRequest } from '../../../lib/server/profile';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  const { pathname } = new URL(request.url);
  if (pathname === giftCheckCountPath) return handleGiftCheckCount(request, { account: reader.account, checks: giftCheckStore() });
  if (pathname === guestsPath || pathname.startsWith(`${guestsPath}/`)) return handleGuestRequest(request, { account: reader.account, guests: guestStore(),
      profiles: profileStore(),
      // The mail never fails the accept: a refused address or a down SMTP server is logged (guest-mail.ts).
      onAccepted: (owner, visitor, language) => void mailNewGuestOf(owner, visitor, language).catch((error: unknown) => console.warn(`Guest-accepted mail failed: ${errorLogText(error)}`)),
    });
  return handleProfileRequest(request, {
    account: reader.account,
    profiles: profileStore(),
    // The name, the parts or the Audience changed: the PDS follows, after the answer.
    onChanged: (account) => void publishingService().then((publishing) => publishing.changed(account)).catch((error: unknown) => logFailure('publish', error)),
  });
};
