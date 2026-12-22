// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { PublishingState } from '../lib/sharing/published';
import type { PublishingAnswer, PublishingClient } from '../lib/sharing/publishing-client';
import PublishProfileIsland, { PublishProfile, publishAfterConsentWaits } from './PublishProfile';
import { useState } from 'preact/hooks';

const linkedPublic: PublishingState = { published: false, pending: false, canPublish: true, atproto: true, public: true };

function fakeServer(start: PublishingState, first?: PublishingAnswer, account = 'account-a') {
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
  render(<PublishProfile client={client} signInAgain={() => (server.signIns += 1)} account={() => Promise.resolve(account)} reload={0} onState={() => undefined} />);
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

  test('offers to sign in again when a published Profile lost the permission to write', async () => {
    const server = fakeServer({ ...linkedPublic, published: true, canPublish: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(server.signIns).toBe(1);
  });

  describe('a session signed in for the identity only (ATO-76)', () => {
    afterEach(() => sessionStorage.clear());

    test('turning on asks first, then sends the reader to their PDS for the permission', async () => {
      const server = fakeServer({ ...linkedPublic, canPublish: false });
      fireEvent.click(await screen.findByRole('switch'));
      const dialog = screen.getByRole('dialog', { name: 'Publish on your AT Protocol Account?' });
      expect(within(dialog).getByText(/asks you to allow Atomes to write/)).toBeTruthy();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(server.signIns).toBe(1));
      expect(server.sets).toEqual([]);
    });

    test('back with the permission, it publishes with no second tap', async () => {
      const server = fakeServer({ ...linkedPublic, canPublish: false });
      fireEvent.click(await screen.findByRole('switch'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(server.signIns).toBe(1));
      cleanup();

      document.body.insertAdjacentHTML(
        'beforeend',
        `<div data-toasts></div>
        <template data-toast-template>
          <div data-toast><p data-toast-text></p><button type="button" data-toast-action hidden></button><button type="button" data-toast-close></button></div>
        </template>`,
      );
      expect(publishAfterConsentWaits()).toBe(true);
      const back = fakeServer(linkedPublic);
      await waitFor(() => expect(back.sets).toEqual([true]));
      await waitFor(() => expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(true));
      expect(await screen.findByText('Profile published on your AT Protocol Account.')).toBeTruthy();
      expect(server.sets).toEqual([]);
      document.querySelectorAll('[data-toasts], [data-toast-template]').forEach((each) => each.remove());
    });

    test('back without the permission (cancelled), it publishes nothing, and never later', async () => {
      const confirmed = fakeServer({ ...linkedPublic, canPublish: false });
      fireEvent.click(await screen.findByRole('switch'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(confirmed.signIns).toBe(1));
      cleanup();

      const cancelled = fakeServer({ ...linkedPublic, canPublish: false });
      await screen.findByRole('switch');
      cleanup();
      const later = fakeServer(linkedPublic);
      await screen.findByRole('switch');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect([...cancelled.sets, ...later.sets]).toEqual([]);
    });

    test('a confirm older than the round trip publishes nothing', async () => {
      const confirmed = fakeServer({ ...linkedPublic, canPublish: false });
      fireEvent.click(await screen.findByRole('switch'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(confirmed.signIns).toBe(1));
      cleanup();

      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
      const later = fakeServer(linkedPublic);
      await screen.findByRole('switch');
      await new Promise((resolve) => setTimeout(resolve, 20));
      vi.restoreAllMocks();
      expect(later.sets).toEqual([]);
    });

    test('another Account signed in in the same tab publishes nothing', async () => {
      const server = fakeServer({ ...linkedPublic, canPublish: false });
      fireEvent.click(await screen.findByRole('switch'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(server.signIns).toBe(1));
      cleanup();

      const other = fakeServer(linkedPublic, undefined, 'account-b');
      await screen.findByRole('switch');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(other.sets).toEqual([]);
      expect(sessionStorage.getItem('atomes.publish-after-consent')).toBeNull();
    });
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
