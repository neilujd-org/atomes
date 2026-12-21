// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import { GuestMail, type GuestMailClient } from './GuestMail';

// A server that keeps the switch of the Account, on at first; `fails` makes the next save fail.
function fakeServer() {
  const server = { on: true, fails: false };
  const client: GuestMailClient = {
    load: () => Promise.resolve(server.on),
    save: (on) => {
      if (server.fails) return Promise.reject(new TypeError('offline'));
      server.on = on;
      return Promise.resolve(on);
    },
  };
  render(<GuestMail client={client} />);
  return server;
}

const toggle = () => screen.findByRole<HTMLInputElement>('switch', { name: 'Email me when a reader accepts my request' });

afterEach(cleanup);

describe('the Guest mail switch in Settings', () => {
  test('is on at first, turns off and on for the Account', async () => {
    const server = fakeServer();
    const input = await toggle();
    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.checked).toBe(true);

    fireEvent.click(input);
    await waitFor(() => expect(server.on).toBe(false));
    fireEvent.click(input);
    await waitFor(() => expect(server.on).toBe(true));
  });

  test('a save that fails puts the switch back and says so', async () => {
    const server = fakeServer();
    const input = await toggle();
    await waitFor(() => expect(input.disabled).toBe(false));
    server.fails = true;

    fireEvent.click(input);

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'This choice could not be saved. Try again.');
    expect(input.checked).toBe(true);
  });
});
