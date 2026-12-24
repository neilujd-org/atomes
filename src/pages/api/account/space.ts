// Which Space line Settings "Your data" shows (ADR 0024): `copy` when the PDS
// of the linked AT Protocol Account has Spaces, `link` with no linked one,
// `none` when the PDS has none or did not say. 404 with SPACES=off: no Space
// call. The DID comes from the session only.
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { accountStore, authDeps, spaceHosts, spacesOn } from '../../../lib/server/instance';

export const GET: APIRoute = async ({ request }) => {
  if (!spacesOn(request)) return new Response(null, { status: 404 });
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  const { did } = accountStore().identitiesOf(reader.account);
  const line = !did ? 'link' : (await (await spaceHosts()).capability(did)) === 'yes' ? 'copy' : 'none';
  return Response.json({ line }, { headers: { 'cache-control': 'no-store' } });
};
