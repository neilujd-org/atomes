import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { retryPending, retryEveryMs } from './retry-pending';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('runs the pending work at once, then again every 15 minutes, with no sign-in', async () => {
  const runs: string[] = [];
  const stop = retryPending(() =>
    Promise.resolve([{ syncPending: () => (runs.push('sharing'), Promise.resolve()) }, { syncPending: () => (runs.push('publishing'), Promise.resolve()) }]),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(runs).toEqual(['sharing', 'publishing']);

  await vi.advanceTimersByTimeAsync(retryEveryMs);
  expect(runs).toHaveLength(4);
  stop();
  await vi.advanceTimersByTimeAsync(retryEveryMs);
  expect(runs).toHaveLength(4);
});

test('a run still going skips the next one', async () => {
  let started = 0;
  let finish = () => {};
  const stop = retryPending(() => Promise.resolve([{ syncPending: () => (started++, new Promise<void>((resolve) => (finish = resolve))) }]));
  await vi.advanceTimersByTimeAsync(retryEveryMs);
  expect(started).toBe(1);

  finish();
  await vi.advanceTimersByTimeAsync(retryEveryMs);
  expect(started).toBe(2);
  stop();
});
