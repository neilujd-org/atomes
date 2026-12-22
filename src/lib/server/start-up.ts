// What the server does once after a start, at its first health check
// (src/pages/health.ts; Docker and Coolify call it about 30 s after the start).
// It opens `library.sqlite`, `auth.sqlite` and `catalog.sqlite`, so their
// migration steps run before readers need them: without it, the Catalog ran
// its steps only at the first Catalog request. Then it repairs the reader
// records that name a Work the Catalog dropped (ADR 0010, amendment
// 2026-11-21): a repair with nothing left to change writes nothing. Last, it
// starts the PDS work that waits, in the background, now and every 15 minutes
// (retry-pending.ts): the deletes that Profiles left pending (ATO-186, ADR 0022
// "At the deploy") and the Public Profiles to sync; a reader whose session
// ended waits for their next sign-in. It also starts the BnF cover checks, one
// Edition every 10 s (catalog/instance.ts).
// And it warns, then deletes, the Accounts with no activity for 2 years
// (inactive-accounts.ts), now and every 24 hours.
import type { DatabaseSync } from 'node:sqlite';
import { catalog, checkBnfCovers } from '../catalog/instance';
import { forgetAccount } from './account-data';
import { errorLogText } from './accounts';
import { deleteDeps } from './admin-instance';
import { inactiveRunEveryMs, runInactiveAccounts } from './inactive-accounts';
import { accountStore, emailSignInDeps, libraryDatabase, publishingService, roleStore, sharingService } from './instance';
import { repairSharedWorks, type Repair } from './repair-shared-works';
import { retryPending } from './retry-pending';
import { can } from './roles';
import { settings } from './settings';

let started = false;
let inactiveDb: DatabaseSync | undefined;

// Throws when a file cannot open or a migration step fails: the health check
// then answers 503 and tries again at its next call.
export function startUp(): void {
  if (started) return;
  // library.sqlite and auth.sqlite; then catalog.sqlite, whose steps read the Accounts.
  accountStore();
  catalog();
  started = true;
  try {
    for (const repair of repairSharedWorks(settings().dataDir, { dryRun: false })) console.log(repairLine(repair));
  } catch (error) {
    // The data files work: the server serves readers, and the repair runs again at the next start.
    console.warn(`Repair of shared Works failed: ${errorLogText(error)}`);
  }
  // The health check does not wait for the PDSs; a failure is logged and the next run tries again.
  retryPending(() => Promise.all([sharingService(), publishingService()]));
  checkBnfCovers();
  inactiveAccounts();
  setInterval(inactiveAccounts, inactiveRunEveryMs).unref();
}

// A run that fails is logged; the next one tries again. A run again after a restart changes nothing.
function inactiveAccounts(): void {
  void Promise.all([emailSignInDeps(), deleteDeps()])
    .then(([{ sendMail, site }, deletion]) =>
      runInactiveAccounts({
        db: (inactiveDb ??= libraryDatabase()),
        isAdmin: (account) => can(roleStore().rolesOf(account), 'panel.open'),
        sendMail,
        site,
        forget: (account) => forgetAccount(account, deletion),
      }),
    )
    .catch((error: unknown) => console.warn(`Inactive Accounts: the run failed: ${errorLogText(error)}`));
}

// Counts and record keys only: no Label name, no reader text in the log.
function repairLine({ account, counts, labels, notesLeft }: Repair): string {
  const parts = [`${counts.readingStatuses} Reading Statuses moved`, `${counts.copies} Copies changed`, `${counts.notes} Private Notes moved`];
  if (labels.length > 0) parts.push(`Labels to check: ${labels.map((label) => label.rkey).join(', ')}`);
  // Record keys only, never a note text.
  if (notesLeft.length > 0) parts.push(`Private Notes too long to join, left on: ${notesLeft.join(', ')}`);
  return `Repair of shared Works, Account ${account}: ${parts.join('; ')}`;
}
