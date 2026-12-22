// Imports books from another app into the Library of the Account of the browser
// session (ATO-196): src/lib/server/book-import.ts. A POST, so the middleware
// refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { catalog } from '../../../lib/catalog/instance';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { bookImportRequest } from '../../../lib/server/book-import';
import { authDeps, emailSignInDeps, libraryStore, publishingService } from '../../../lib/server/instance';
import { logFailure } from '../../../lib/server/sharing';
import { newRecordKey } from '../../../lib/space/queued-store';

const importsPerHour = 20;

export const POST: APIRoute = async ({ request }) => {
  const deps = await authDeps();
  const reader = readerOf(request, deps);
  if (!reader) return signedOut();
  const { codes } = await emailSignInDeps();
  if (!codes.allow(`book-import:${reader.account}`, importsPerHour, 60 * 60 * 1000)) {
    return Response.json({ error: 'TooMany' }, { status: 429, headers: { 'cache-control': 'no-store' } });
  }
  const publishing = await publishingService();
  return bookImportRequest(request, {
    account: reader.account,
    library: libraryStore(),
    workOf: (isbn) => catalog().stored(isbn)?.work.id,
    newKey: newRecordKey,
    now: () => new Date(),
    onWrite: (collection, rkey) => {
      publishing.recordChanged(reader.account, collection, rkey).catch((error: unknown) => logFailure('publish', error));
    },
  });
};
