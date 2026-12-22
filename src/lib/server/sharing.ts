// What is left of sharing by category (glossary: Shared) after Profiles
// replaced it (ADR 0022, "At the deploy"; ADR 0003, amendment 2026-11-28).
// Nothing is Shared any more and nothing here writes to a PDS: this deletes
// from the reader's public repo what sharing wrote before, with the OAuth
// session of the reader (ADR 0013).
//
// The migration (migrations.ts, libraryV19) marks each reader who had a Shared
// category as `sharing_pending`. `sync` deletes every record of the three
// formerly Shared collections and then clears the mark. It is safe to run again
// after a partial failure. A reader whose OAuth session has ended, or whose
// scope lacks the collections, stays pending: it is tried again at the next
// start of the server and every few minutes after (`syncPending`,
// retry-pending.ts), and at the next sign-in (`signedIn`).
// While a Public Profile is published for the Account, it takes the Reading
// Statuses and Follows on the PDS as its own while this mark stays (publishing.ts
// deletes what it does not want), so the Labels only are deleted and the mark
// stays until the Profile ends.
//
// Atomes owns the `app.atomes.*` namespace (ADR 0004), so the delete removes
// any record of those collections, whoever wrote it. Each call is limited to
// one Account (ADR 0016). The PDS is reached with the DID of the Account
// (`didOf`). Never logs a record value.
import type { DatabaseSync } from 'node:sqlite';
import { errorLogText, type AccountId, type Did } from './accounts';
import { retiredLabelCollection, retiredSharedCollections } from '../sharing/retired';
import { RateLimitedError, type PublicRepo } from './public-repo';

export interface RepoAccess {
  // The reader's public repo, or undefined when their OAuth session may not
  // write to it (none, ended, or signed in with a narrower scope): they sign
  // in again. Throws when the PDS cannot be reached.
  repoOf(did: Did): Promise<PublicRepo | undefined>;
}

// Publishing needs the reader to sign in again first: nothing was saved.
export class NeedsConsentError extends Error {
  constructor() {
    super('The session may not write the published records: sign in again');
    this.name = 'NeedsConsentError';
  }
}

export interface Sharing {
  // Deletes the records sharing wrote, when the Account is pending. Never rejects.
  sync(account: AccountId): Promise<void>;
  // The same for every pending Account (after a start of the server).
  syncPending(): Promise<void>;
  // The reader signed in again: their session may now delete what waited.
  signedIn(account: AccountId): Promise<void>;
  // Whether records sharing wrote may still be on the PDS.
  pending(account: AccountId): boolean;
  // The Account is deleted (CORE-55): deletes every record of the collections
  // from its PDS, then the mark here, whatever the PDS answered. `sharedLeft`:
  // the PDS may still hold records.
  forget(account: AccountId): Promise<{ sharedLeft: boolean }>;
  close(): void;
}

// A PDS limit reached is no failure: the reader stays pending and the next
// run goes on (retry-pending.ts).
export function logFailure(step: string, error: unknown) {
  if (error instanceof RateLimitedError) return;
  console.warn(`Sharing ${step} failed: ${errorLogText(error)}`);
}

// `db` is a connection to `library.sqlite` that has run `librarySteps`
// (migrations.ts). Sharing closes it. `didOf`: the DID identity of the
// Account (accounts.ts).
export function createSharing({
  db,
  access,
  didOf,
  deferTo,
}: {
  db: DatabaseSync;
  access: RepoAccess;
  didOf: (account: AccountId) => Did | undefined;
  // True while a Public Profile is published for the Account (publishing.ts).
  deferTo?: (account: AccountId) => boolean;
}): Sharing {
  const repoOf = async (account: AccountId) => {
    const did = didOf(account);
    return did && access.repoOf(did);
  };

  const isPending = (account: AccountId) => db.prepare('select 1 from sharing_pending where account = ?').get(account) !== undefined;
  function setPending(account: AccountId, pending: boolean) {
    if (pending) db.prepare('insert or ignore into sharing_pending (account) values (?)').run(account);
    else db.prepare('delete from sharing_pending where account = ?').run(account);
  }

  // One change at a time per reader.
  const queues = new Map<string, Promise<unknown>>();
  function serial<T>(account: AccountId, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(account) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => undefined);
    queues.set(account, settled);
    void settled.then(() => {
      if (queues.get(account) === settled) queues.delete(account);
    });
    return run;
  }

  // `yieldTo`: the Account whose Public Profile may turn on meanwhile. Its records are
  // fresh then, so only the retired Labels go on being deleted.
  async function deleteAll(repo: PublicRepo, collections: readonly string[], yieldTo?: AccountId) {
    for (const collection of collections) {
      for (const { rkey } of await repo.list(collection)) {
        if (yieldTo !== undefined && collection !== retiredLabelCollection && deferTo?.(yieldTo)) break;
        await repo.delete(collection, rkey);
      }
    }
  }

  // Runs the delete and remembers whether it must run again.
  async function trySync(account: AccountId) {
    if (!isPending(account)) return;
    try {
      const repo = await repoOf(account);
      // No session, or no permission: the reader signs in again.
      if (!repo) return;
      const published = deferTo?.(account) ?? false;
      await deleteAll(repo, published ? [retiredLabelCollection] : retiredSharedCollections, account);
      if (!deferTo?.(account)) setPending(account, false);
    } catch (error) {
      logFailure('delete', error);
    }
  }

  return {
    sync: (account) => serial(account, () => trySync(account)),
    async syncPending() {
      const rows = db.prepare('select account from sharing_pending').all() as { account: AccountId }[];
      await Promise.all(rows.map(({ account }) => serial(account, () => trySync(account))));
    },
    signedIn: (account) => serial(account, () => trySync(account)),
    pending: isPending,
    forget: (account) =>
      serial(account, async () => {
        let sharedLeft = false;
        // Nothing was ever sent while nothing waits.
        if (isPending(account)) {
          try {
            const repo = await repoOf(account);
            if (!repo) sharedLeft = true;
            else await deleteAll(repo, retiredSharedCollections);
          } catch (error) {
            logFailure('delete', error);
            sharedLeft = true;
          }
        }
        setPending(account, false);
        return { sharedLeft };
      }),
    close: () => db.close(),
  };
}
