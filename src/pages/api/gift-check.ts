// Gift Check (ADR 0022): src/lib/server/gift-check-api.ts. Signed out is fine
// for a Public Profile: the route reads the session, never requires one. POST
// only; the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { catalog } from '../../lib/catalog/instance';
import { clientIp, peerAddress } from '../../lib/server/client-ip';
import { readerOf } from '../../lib/server/auth';
import { answerGiftCheck } from '../../lib/server/gift-check-answer';
import { handleGiftCheck } from '../../lib/server/gift-check-api';
import { authDeps, giftCheckStore, guestStore, hiddenStore, libraryStore, profileStore } from '../../lib/server/instance';

export const ALL: APIRoute = async (context) => {
  const reader = readerOf(context.request, await authDeps());
  return handleGiftCheck(context.request, {
    visitor: reader?.account,
    ip: clientIp(context.request, peerAddress(context)),
    profiles: profileStore(),
    guests: guestStore(),
    checks: giftCheckStore(),
    answer: (owner, isbn) =>
      answerGiftCheck(
        {
          records: (account, collection) => libraryStore().list(account, collection),
          marks: (account) => hiddenStore().marks(account),
          stored: (wanted) => catalog().stored(wanted),
          volumes: async (anchor) => (await catalog().volumes(anchor, { fill: false })).volumes,
        },
        owner,
        isbn,
      ),
  });
};
