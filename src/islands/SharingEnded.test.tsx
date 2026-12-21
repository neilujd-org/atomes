// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, expect, test } from 'vitest';
import { SharingEnded, type SharingEndedClient } from './SharingEnded';

afterEach(cleanup);

function client(pending: boolean): SharingEndedClient & { dismissed: number } {
  const state = { pending, dismissed: 0 };
  return {
    get dismissed() {
      return state.dismissed;
    },
    load: () => Promise.resolve(state.pending),
    dismiss: () => {
      state.dismissed += 1;
      state.pending = false;
      return Promise.resolve();
    },
  };
}

test('a reader the migration flagged is told their Library is no longer public, and where to choose again', async () => {
  render(<SharingEnded client={client(true)} />);

  const notice = await screen.findByRole('region', { name: 'Sharing by category has ended' });
  expect(notice.textContent).toContain('Your Library is no longer public');
  expect(notice.textContent).toContain('Copies others hold may stay');
  expect(screen.getByRole('link', { name: 'Open Profile settings' }).getAttribute('href')).toBe('/settings#profile-title');
});

test('Dismiss stores it on the server and hides the notice', async () => {
  const flagged = client(true);
  render(<SharingEnded client={flagged} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));

  await waitFor(() => expect(screen.queryByRole('region', { name: 'Sharing by category has ended' })).toBeNull());
  expect(flagged.dismissed).toBe(1);
});

test('a reader with no flag sees nothing', async () => {
  const { container } = render(<SharingEnded client={client(false)} />);

  await waitFor(() => expect(container.textContent).toBe(''));
});

test('when the server cannot be reached, nothing shows and nothing breaks', async () => {
  const { container } = render(<SharingEnded client={{ load: () => Promise.reject(new Error('offline')), dismiss: () => Promise.resolve() }} />);

  await waitFor(() => expect(container.textContent).toBe(''));
});
