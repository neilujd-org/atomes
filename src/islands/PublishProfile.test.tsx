// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { PublishingState } from '../lib/sharing/published';
import type { PublishingAnswer, PublishingClient } from '../lib/sharing/publishing-client';
import PublishProfileIsland, { PublishProfile } from './PublishProfile';
import { useState } from 'preact/hooks';

const linkedPublic: PublishingState = { published: false, pending: false, canPublish: true, atproto: true, public: true };

function fakeServer(start: PublishingState, first?: PublishingAnswer) {
  let state = start;
  const server = { sets: [] as boolean[], synced: 0, signIns: 0 };
  let once = first;
  const answer = (change: () => void): Promise<PublishingAnswer> => {
    if (once) {
      const next = once;
      once = undefined;
      return Promise.resolve(next);
    }
    change();
    return Promise.resolve({ state });
  };
  const client: PublishingClient = {
    load: () => answer(() => undefined),
    setPublished: (published) => {
      server.sets.push(published);
      return answer(() => (state = { ...state, published }));
    },
    sync: () =>
      answer(() => {
        server.synced += 1;
        state = { ...state, pending: false };
      }),
  };
  render(<PublishProfile client={client} signInAgain={() => (server.signIns += 1)} reload={0} onState={() => undefined} />);
  return server;
}

afterEach(cleanup);

describe('Also publish on my AT Protocol Account', () => {
  test('shows the switch for a Public Profile with a linked AT Protocol Account', async () => {
    fakeServer(linkedPublic);
    expect((await screen.findByRole<HTMLInputElement>('switch', { name: /publish on my AT Protocol Account/ })).checked).toBe(false);
  });

  test('hides the switch when the Audience is not Public or no account is linked', async () => {
    fakeServer({ ...linkedPublic, public: false });
    await waitFor(() => expect(screen.queryByRole('switch')).toBeNull());
    cleanup();
    fakeServer({ ...linkedPublic, atproto: false });
    await waitFor(() => expect(screen.queryByRole('switch')).toBeNull());
  });

  test('asks first, and publishes only once the reader confirms', async () => {
    const server = fakeServer(linkedPublic);
    fireEvent.click(await screen.findByRole('switch'));
    const dialog = screen.getByRole('dialog', { name: 'Publish on your AT Protocol Account?' });
    expect(server.sets).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(server.sets).toEqual([true]));
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(true));
  });

  test('cancel changes nothing', async () => {
    const server = fakeServer(linkedPublic);
    fireEvent.click(await screen.findByRole('switch'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Publish on your AT Protocol Account?' })).getByRole('button', { name: 'Cancel' }));
    expect(server.sets).toEqual([]);
    expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(false);
  });

  test('offers to sign in again when the session may not write', async () => {
    const server = fakeServer({ ...linkedPublic, canPublish: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(server.signIns).toBe(1);
  });

  test('says when changes are pending, and tries again', async () => {
    const server = fakeServer({ ...linkedPublic, published: true, pending: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(server.synced).toBe(1));
  });
});

test('the island asks the server once, not again each time it tells Settings the state', async () => {
  const fetcher = vi.fn(() => Promise.resolve(Response.json(linkedPublic)));
  vi.stubGlobal('fetch', fetcher);
  function Settings() {
    const [, setPublishing] = useState<PublishingState>();
    return <PublishProfileIsland reload={0} onState={setPublishing} />;
  }
  render(<Settings />);
  await screen.findByRole('switch');
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.unstubAllGlobals();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
