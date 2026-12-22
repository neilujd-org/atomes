// The PDS work that waits (ATO-197): the deletes sharing by category left
// (sharing.ts) and the Public Profiles to sync (publishing.ts). It runs at once,
// then every 15 minutes while the server runs, so a reader whose sync stopped at
// the PDS write limit (public-repo.ts) or at a PDS failure gets it done with no
// sign-in. A reader whose session ended is skipped with no PDS call: they sign
// in again. One run at a time; a run still going skips the next.
import { logFailure } from './sharing';

export const retryEveryMs = 15 * 60_000;

interface PendingWork {
  syncPending(): Promise<void>;
}

// Returns the function that stops it.
export function retryPending(services: () => Promise<PendingWork[]>, everyMs = retryEveryMs): () => void {
  let running = false;
  function run() {
    if (running) return;
    running = true;
    void services()
      .then((each) => Promise.all(each.map((service) => service.syncPending())))
      .catch((error: unknown) => logFailure('retry', error))
      .finally(() => (running = false));
  }
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
