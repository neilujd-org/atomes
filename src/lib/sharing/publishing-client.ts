// The device side of the publishing API (src/lib/server/publishing-api.ts).
import { isNetworkFailure } from '../network';
import type { PublishingState } from './published';

export type PublishingAnswer =
  | { state: PublishingState }
  // The session may not write the published records: the reader signs in again first.
  | { needsConsent: true }
  // The server refused: the Audience is not Public, or no AT Protocol Account is linked.
  | { refused: 'not-public' | 'no-account' }
  | { signedOut: true }
  // No network, or the server could not reach the PDS: nothing changed.
  | { unreachable: true }
  | { failed: true };

export interface PublishingClient {
  load(): Promise<PublishingAnswer>;
  setPublished(published: boolean): Promise<PublishingAnswer>;
  // Tries the PDS again.
  sync(): Promise<PublishingAnswer>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function publishingClient(fetcher: Fetch = (input, init) => fetch(input, init)): PublishingClient {
  async function ask(path: string, init?: RequestInit): Promise<PublishingAnswer> {
    let response: Response;
    try {
      response = await fetcher(`/api/publishing${path}`, { cache: 'no-store', credentials: 'same-origin', ...init });
    } catch (error) {
      if (isNetworkFailure(error)) return { unreachable: true };
      throw error;
    }
    if (response.ok) return { state: (await response.json()) as PublishingState };
    if (response.status === 401) return { signedOut: true };
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 403 && error === 'NeedsConsent') return { needsConsent: true };
    if (response.status === 409 && error === 'NotPublic') return { refused: 'not-public' };
    if (response.status === 409 && error === 'NoAtprotoAccount') return { refused: 'no-account' };
    if (response.status === 503) return { unreachable: true };
    return { failed: true };
  }

  return {
    load: () => ask(''),
    setPublished: (published) => ask('', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published }) }),
    sync: () => ask('/sync', { method: 'POST' }),
  };
}
