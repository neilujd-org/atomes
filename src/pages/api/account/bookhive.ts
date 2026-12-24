// Reads the BookHive library of an AT Protocol Account for the import (ATO-196):
// src/lib/server/bookhive.ts. Signed-in Account only, a limit per Account; a
// POST, so the middleware refuses it from another site (security.ts). It never
// writes to the PDS.
import { createSafeFetch } from '@atproto-labs/fetch-node';
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { bookhiveRequest, type BookhiveDeps } from '../../../lib/server/bookhive';
import { accountStore, authDeps, emailSignInDeps } from '../../../lib/server/instance';
import { pdsOf } from '../../../lib/server/oauth';

const readsPerHour = 20;
// https only, public addresses only (checked again at each redirect, which this
// read refuses anyway), 10 s, at most 4 MB an answer.
const safeFetch = createSafeFetch({ responseMaxSize: 4 * 1024 * 1024, timeout: 10_000 });

export const POST: APIRoute = async ({ request }) => {
  const deps = await authDeps();
  const reader = readerOf(request, deps);
  if (!reader) return signedOut();
  const { codes } = await emailSignInDeps();
  const source: BookhiveDeps =
    import.meta.env.DEV && process.env.BOOKHIVE_SOURCE === 'recorded'
      ? (await import('../../../lib/server/bookhive.fake')).recordedBookhive
      : { resolve: pdsOf(deps.client), fetch: (url, init) => safeFetch(url, init) };
  return bookhiveRequest(request, {
    ...source,
    linked: accountStore().identitiesOf(reader.account).did,
    allow: () => codes.allow(`bookhive-read:${reader.account}`, readsPerHour, 60 * 60 * 1000),
  });
};
