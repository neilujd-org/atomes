// The publishing API (ADR 0022, "Hosting"), always for the Account of the
// browser session:
//   GET  /api/publishing        PublishingState
//   PUT  /api/publishing        body { published: boolean }. PublishingState
//   POST /api/publishing/sync   tries the PDS again. PublishingState
// Errors: { error, message }. 409 NotPublic: the Audience is not Public.
// 409 NoAtprotoAccount: none is linked. 403 NeedsConsent: the reader signs in
// again to publish. 503 PdsUnreachable: nothing was saved. The writes are
// POST and PUT: the middleware refuses them from another site (security.ts).
import type { AccountId } from './accounts';
import { NeedsConsentError } from './sharing';
import { logFailure } from './sharing';
import { NoAtprotoAccountError, NotPublicError, type Publishing } from './publishing';

export const publishingPath = '/api/publishing';

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string, message: string) => reply(status, { error, message });

export async function handlePublishingRequest(request: Request, { account, publishing }: { account: AccountId; publishing: Publishing }): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = request.method;
  if (pathname === `${publishingPath}/sync`) {
    return method === 'POST' ? reply(200, await publishing.sync(account)) : fail(405, 'MethodNotAllowed', 'Use POST');
  }
  if (pathname !== publishingPath) return fail(404, 'NotFound', 'Unknown publishing path');
  if (method === 'GET') return reply(200, await publishing.state(account));
  if (method !== 'PUT') return fail(405, 'MethodNotAllowed', 'Use GET or PUT');
  const body = (await request.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  if (typeof body?.published !== 'boolean') return fail(400, 'InvalidRequest', 'The body is { published: boolean }');
  try {
    return reply(200, await publishing.setPublished(account, body.published));
  } catch (error) {
    if (error instanceof NotPublicError) return fail(409, 'NotPublic', error.message);
    if (error instanceof NoAtprotoAccountError) return fail(409, 'NoAtprotoAccount', error.message);
    if (error instanceof NeedsConsentError) return fail(403, 'NeedsConsent', error.message);
    logFailure('publish start', error);
    return fail(503, 'PdsUnreachable', 'The PDS could not be reached');
  }
}
