// Publishing a Public Profile on the reader's AT Protocol Account (glossary:
// Public, ADR 0022 "Hosting", ADR 0003 amendment 2026-11-28). With the switch
// on, the PDS holds the records the Profile shows (Copies, Reading Statuses,
// Followed Series, To Buy) and one `app.atomes.profile` record (the display
// name, which parts show and, with Statistics on, their counts: ATO-225). It never holds a Loan, a Label, a Hidden mark, a
// Guest or a Gift Check setting: `published.ts` names no collection for them,
// and `publicRepo` refuses any other collection before the call.
//
// What is published is what a visitor of the Profile sees, computed the same
// way: the Hidden marks apply first, then the parts (`withoutHidden`, then
// `visibleLibrary`), and each record is rebuilt field by field. Sharing a
// Follow with `dismissed` or `otherEditions` cannot happen here.
//
// The PDS follows the instance, for the records this instance wrote only
// (`pds_record`, ATO-75): `sync` puts every wanted record and deletes every
// other record it wrote, so it is safe to run again; `pending` says it must.
// Another instance on the same AT Protocol Account, or another app, may write
// the same collections: a record this instance did not write, or that changed
// since its last write, is never overwritten or deleted. Each write names the
// CID it replaces (`swapRecord`, ATO-198); when the PDS refuses it, the record
// is read again and decided once more, once. Before each put, its content is
// kept (`intent`): when the PDS applies it and every answer is lost, the next
// sync still knows the record by that content. A record another writer holds at a
// key this instance wants, with other content, leaves the reader pending; the
// other records still go. A change tries at once; a failure, or the PDS write
// limit (public-repo.ts), leaves the reader pending, and the next change, the
// next look at Settings (`state`), the next sign-in (`signedIn`) and the next
// run every few minutes (`syncPending`, retry-pending.ts) try again.
// Unpublishing is the same sync with nothing wanted: it runs when the switch
// goes off and when the Audience leaves Public.
//
// A reader whose old Shared categories still wait for a delete (sharing.ts) is
// published here: while this service holds the Reading Status and Follow
// collections (`active`), that delete leaves them alone, and runs again when
// the row ends (`afterUnpublish`). Meanwhile those records were written here,
// so the sync takes them as its own (`sharing_pending`), as it does once with
// every record on the PDS of an Account that published before `pds_record`
// existed (`claim`).
//
// One row in `library.sqlite` for each Account (`pds_publish`). Each call is
// limited to one Account (ADR 0016). Never logs a record value.
import type { DatabaseSync } from 'node:sqlite';
import type { Edition } from '../catalog/catalog';
import { withoutHidden, type HiddenMarks } from '../library/hidden';
import type { Label } from '../library/label';
import type { Library } from '../library/model';
import { profileCollection, profileCounts, profileRkey, publishedProfile } from '../library/profile-record';
import { profileStatistics } from '../library/profile-view';
import { visibleLibrary } from '../library/visible';
import { publishedCollections, type PublishingState } from '../sharing/published';
import type { AccountId, Did } from './accounts';
import type { Hidden } from './hidden';
import type { LibraryStore } from './library-store';
import type { Profiles } from './profile';
import { isInvalidSwap, type PresentRecord, type PublicRepo } from './public-repo';
import { retiredSharedCollections } from '../sharing/retired';
import { logFailure, NeedsConsentError, type RepoAccess } from './sharing';

export { NeedsConsentError };
export type { PublishingState };

// The Audience of the Profile is not Public (or it has no display name yet).
export class NotPublicError extends Error {
  constructor() {
    super('Only a Public Profile can be published');
    this.name = 'NotPublicError';
  }
}

// No AT Protocol Account is linked to the Account.
export class NoAtprotoAccountError extends Error {
  constructor() {
    super('Link an AT Protocol Account first');
    this.name = 'NoAtprotoAccountError';
  }
}

export interface Publishing {
  // Tries the PDS again first when something is pending.
  state(account: AccountId): Promise<PublishingState>;
  // Turning it on throws NotPublicError, NoAtprotoAccountError or
  // NeedsConsentError, and saves nothing. Turning it off always saves.
  setPublished(account: AccountId, published: boolean): Promise<PublishingState>;
  // Tries the PDS again.
  sync(account: AccountId): Promise<PublishingState>;
  // The Profile or the Hidden marks changed: bring the PDS in line. Leaving
  // Public turns the switch off and deletes everything.
  changed(account: AccountId): Promise<PublishingState>;
  // A record of the instance changed (Library API). Never rejects.
  recordChanged(account: AccountId, collection: string, rkey: string): Promise<void>;
  signedIn(account: AccountId): Promise<void>;
  // Tries the PDS again for every pending Account. Never rejects.
  syncPending(): Promise<void>;
  // The row exists: the switch is on, or the PDS still holds what must go.
  active(account: AccountId): boolean;
  // The Account is deleted: deletes the records this instance published, then the rows.
  forget(account: AccountId): Promise<{ publishedLeft: boolean }>;
  close(): void;
}

interface Row {
  enabled: number;
  pending: number;
  claim: number;
}

type Wanted = Map<string, Map<string, object>>;

// The PDS may give the keys back in another order (DAG-CBOR), and drops a key
// whose value is undefined (JSON).
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, each]) => each !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// The Profile record changes `updatedAt` at every write: it does not count as a change.
const sameRecord = (a: unknown, b: unknown) => canonical(withoutUpdatedAt(a)) === canonical(withoutUpdatedAt(b));
const withoutUpdatedAt = (value: unknown) => {
  if (typeof value !== 'object' || value === null || !('displayName' in value)) return value;
  const rest = { ...(value as Record<string, unknown>) };
  delete rest.updatedAt;
  return rest;
};

export function createPublishing({
  db,
  library,
  profiles,
  hidden,
  editions,
  access,
  didOf,
  now = () => new Date(),
  afterUnpublish,
}: {
  db: DatabaseSync;
  library: LibraryStore;
  profiles: Pick<Profiles, 'settings'>;
  hidden: Pick<Hidden, 'marks'>;
  // The Editions the Catalog already stores, for the Hidden marks.
  editions: (isbns: string[]) => Map<string, Edition>;
  // The session of the reader, with the scope of the published collections.
  access: RepoAccess;
  didOf: (account: AccountId) => Did | undefined;
  now?: () => Date;
  // The row ended: the PDS no longer holds anything published.
  afterUnpublish?: (account: AccountId) => Promise<void>;
}): Publishing {
  const repoOf = async (account: AccountId) => {
    const did = didOf(account);
    return did && access.repoOf(did);
  };
  const rowOf = (account: AccountId) => db.prepare('select enabled, pending, claim from pds_publish where account = ?').get(account) as Row | undefined;
  const save = (account: AccountId, enabled: boolean, pending: boolean) =>
    db
      .prepare('insert into pds_publish (account, enabled, pending) values (?, ?, ?) on conflict (account) do update set enabled = excluded.enabled, pending = excluded.pending')
      .run(account, enabled ? 1 : 0, pending ? 1 : 0);
  const markPending = (account: AccountId) => {
    db.prepare('update pds_publish set pending = 1 where account = ?').run(account);
  };

  // The keys of the records this instance wrote.
  const writtenOf = (account: AccountId, collection: string) =>
    (db.prepare('select rkey from pds_record where account = ? and collection = ?').all(account, collection) as { rkey: string }[]).map(({ rkey }) => rkey);
  // The CID of the last write here, and the content of a write sent and not yet answered.
  const written = (account: AccountId, collection: string, rkey: string) =>
    db.prepare('select cid, intent from pds_record where account = ? and collection = ? and rkey = ?').get(account, collection, rkey) as { cid: string | null; intent: string | null } | undefined;
  // `cid` undefined: this instance no longer holds that record.
  const remember = (account: AccountId, collection: string, rkey: string, cid: string | undefined) => {
    if (cid === undefined) db.prepare('delete from pds_record where account = ? and collection = ? and rkey = ?').run(account, collection, rkey);
    else db.prepare('insert into pds_record (account, collection, rkey, cid) values (?, ?, ?, ?) on conflict do update set cid = excluded.cid, intent = null').run(account, collection, rkey, cid);
  };
  // Before a write: when its answer is lost, the next sync knows the record by its content.
  const intend = (account: AccountId, collection: string, rkey: string, record: object) =>
    db.prepare('insert into pds_record (account, collection, rkey, intent) values (?, ?, ?, ?) on conflict do update set intent = excluded.intent').run(account, collection, rkey, JSON.stringify(record));
  // The collections whose records on the PDS were all written here (see the top of the file).
  const claimed = (account: AccountId): readonly string[] => {
    if (rowOf(account)?.claim) return publishedCollections;
    return db.prepare('select 1 from sharing_pending where account = ?').get(account) ? retiredSharedCollections : [];
  };

  const queues = new Map<string, Promise<unknown>>();
  const bursts = new Map<string, Map<string, [string, string]>>();
  function serial<T>(account: AccountId, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(account) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => undefined);
    queues.set(account, settled);
    void settled.then(() => {
      if (queues.get(account) === settled) queues.delete(account);
    });
    return run;
  }

  // What the PDS must hold: nothing unless the switch is on and the Audience is Public.
  function wantedOf(account: AccountId): Wanted {
    const wanted: Wanted = new Map(publishedCollections.map((collection) => [collection, new Map<string, object>()]));
    const settings = profiles.settings(account);
    if (!rowOf(account)?.enabled || settings.audience !== 'public' || settings.name === '') return wanted;
    const saved = <T>(collection: string) => library.list(account, collection).map(({ rkey, value }) => ({ rkey, value: value as T }));
    const everything = {
      copies: saved('app.atomes.copy'),
      readingStatuses: saved('app.atomes.readingStatus'),
      follows: saved('app.atomes.follow'),
      loans: saved('app.atomes.loan'),
      toBuy: saved('app.atomes.toBuy'),
    } as unknown as Library;
    const isbns = [
      ...new Set([
        ...everything.copies.map(({ value }) => value.isbn),
        ...everything.readingStatuses.map(({ value }) => value.isbn),
        ...everything.follows.map(({ value }) => value.anchorIsbn),
        ...everything.toBuy.map(({ value }) => value.isbn),
      ]),
    ];
    const marks: HiddenMarks = hidden.marks(account);
    const known = editions(isbns);
    const notHidden = withoutHidden(everything, marks, saved<Label>('app.atomes.label'), known);
    const shown = visibleLibrary(notHidden, settings.parts);
    // Never `shown.loans`: a Loan is never published.
    const lists: [string, { rkey: string; value: object }[]][] = [
      ['app.atomes.copy', shown.copies],
      ['app.atomes.readingStatus', shown.readingStatuses],
      ['app.atomes.follow', shown.follows],
      ['app.atomes.toBuy', shown.toBuy],
    ];
    for (const [collection, records] of lists) for (const { rkey, value } of records) wanted.get(collection)!.set(rkey, { $type: collection, ...value });
    // The counts of the Profile page, computed the same way (ADR 0022, ATO-225).
    const counts = settings.parts.statistics ? profileCounts(profileStatistics(notHidden, known, 'en', now())) : undefined;
    wanted.get(profileCollection)!.set(profileRkey, publishedProfile(settings.name, settings.parts, now(), counts));
    return wanted;
  }

  // Brings one record of the PDS in line with `want` (undefined: no record) and
  // says whether it is. `present`: what the PDS holds. Only a record whose CID
  // is the one of the last write here is overwritten or deleted. A write the
  // PDS refuses (InvalidSwap: the record changed since `present`) reads the
  // record again and decides once more; refused again, it stays not in line.
  async function settle(account: AccountId, repo: PublicRepo, collection: string, rkey: string, want: object | undefined, present: PresentRecord | undefined, again = true): Promise<boolean> {
    const mine = written(account, collection, rkey);
    const ours = present !== undefined && mine !== undefined && (present.cid === mine.cid || (mine.intent !== null && sameRecord(present.value, JSON.parse(mine.intent))));
    // Gone, or changed by another writer: no longer this instance's record.
    if (mine !== undefined && !ours) remember(account, collection, rkey, undefined);
    if (present !== undefined && !ours) return want === undefined || sameRecord(present.value, want);
    try {
      if (want === undefined) {
        if (present !== undefined) await repo.delete(collection, rkey, present.cid);
        remember(account, collection, rkey, undefined);
      } else if (present === undefined || !sameRecord(present.value, want)) {
        intend(account, collection, rkey, want);
        remember(account, collection, rkey, await repo.put(collection, rkey, want, present?.cid ?? null));
      } else remember(account, collection, rkey, present.cid);
      return true;
    } catch (error) {
      if (!isInvalidSwap(error)) throw error;
      return again && settle(account, repo, collection, rkey, want, await repo.get(collection, rkey), false);
    }
  }

  // Whether every record is in line.
  async function syncWith(account: AccountId, repo: PublicRepo): Promise<boolean> {
    const wanted = wantedOf(account);
    const claim = claimed(account);
    let inLine = true;
    for (const [collection, records] of wanted) {
      const present = new Map((await repo.list(collection)).map(({ rkey, value, cid }) => [rkey, { value, cid }]));
      if (claim.includes(collection)) for (const [rkey, { cid }] of present) remember(account, collection, rkey, cid);
      for (const rkey of new Set([...records.keys(), ...present.keys(), ...writtenOf(account, collection)])) {
        if (!(await settle(account, repo, collection, rkey, records.get(rkey), present.get(rkey)))) inLine = false;
      }
    }
    db.prepare('update pds_publish set claim = 0 where account = ?').run(account);
    return inLine;
  }

  // The row ends: the PDS holds nothing this instance wrote.
  const forgetRows = (account: AccountId) => {
    db.prepare('delete from pds_publish where account = ?').run(account);
    db.prepare('delete from pds_record where account = ?').run(account);
  };

  async function ended(account: AccountId) {
    try {
      await afterUnpublish?.(account);
    } catch (error) {
      logFailure('publishing follow-up', error);
    }
  }

  // The Audience left Public while the switch was on: the switch goes off, and the PDS is emptied.
  function leaveWhenNotPublic(account: AccountId) {
    const row = rowOf(account);
    if (row?.enabled && profiles.settings(account).audience !== 'public') save(account, false, true);
  }

  // Runs the sync and remembers whether it must run again.
  async function trySync(account: AccountId, repo?: PublicRepo) {
    if (!rowOf(account)) return;
    try {
      leaveWhenNotPublic(account);
      const target = repo ?? (await repoOf(account));
      if (!target) return markPending(account);
      const inLine = await syncWith(account, target);
      if (rowOf(account)?.enabled) save(account, true, !inLine);
      else if (!inLine) markPending(account);
      else {
        forgetRows(account);
        await ended(account);
      }
    } catch (error) {
      try {
        markPending(account);
      } catch (stored) {
        logFailure('publishing', stored);
      }
      logFailure('publishing', error);
    }
  }

  async function canPublish(account: AccountId) {
    try {
      return (await repoOf(account)) !== undefined;
    } catch {
      // The PDS is out of reach: that says nothing about the permission.
      return true;
    }
  }

  async function state(account: AccountId): Promise<PublishingState> {
    const row = rowOf(account);
    return {
      published: row?.enabled === 1,
      pending: row?.pending === 1,
      canPublish: await canPublish(account),
      atproto: didOf(account) !== undefined,
      public: profiles.settings(account).audience === 'public',
    };
  }

  return {
    state: (account) =>
      serial(account, async () => {
        if (rowOf(account)?.pending) await trySync(account);
        return state(account);
      }),
    setPublished: (account, published) =>
      serial(account, async () => {
        if (published) {
          const settings = profiles.settings(account);
          if (settings.audience !== 'public' || settings.name === '') throw new NotPublicError();
          if (didOf(account) === undefined) throw new NoAtprotoAccountError();
          const repo = await repoOf(account);
          if (!repo) throw new NeedsConsentError();
          save(account, true, true);
          await trySync(account, repo);
        } else if (rowOf(account)) {
          save(account, false, true);
          await trySync(account);
        }
        return state(account);
      }),
    sync: (account) =>
      serial(account, async () => {
        await trySync(account);
        return state(account);
      }),
    changed: (account) =>
      serial(account, async () => {
        if (rowOf(account)) await trySync(account);
        return state(account);
      }),
    recordChanged: (account, collection, rkey) => {
      // Changes that wait in the queue run together: a burst (an import) rebuilds once.
      const batch = bursts.get(account) ?? new Map<string, [string, string]>();
      bursts.set(account, batch);
      batch.set(`${collection}/${rkey}`, [collection, rkey]);
      return serial(account, async () => {
        const changes = bursts.get(account);
        if (!changes) return;
        bursts.delete(account);
        try {
          const row = rowOf(account);
          // A Label with its Works Hidden changes which records show: sync them all.
          const relevant = [...changes.values()].filter(([each]) => each !== profileCollection && (each === 'app.atomes.label' || publishedCollections.includes(each)));
          if (!row || relevant.length === 0) return;
          const labelChanged = relevant.some(([each]) => each === 'app.atomes.label');
          if (row.pending || !row.enabled || row.claim || labelChanged || relevant.length > 1) return await trySync(account);
          leaveWhenNotPublic(account);
          if (!rowOf(account)?.enabled) return await trySync(account);
          const repo = await repoOf(account);
          if (!repo) return markPending(account);
          // No list first: the record is taken to be as this instance last wrote it, and the PDS refuses the write when it is not.
          const [[only, key]] = relevant as [[string, string]];
          const mine = written(account, only, key)?.cid;
          const wanted = wantedOf(account);
          let inLine = await settle(account, repo, only, key, wanted.get(only)?.get(key), mine ? { cid: mine, value: undefined } : undefined);
          // The record may change the counts of the Profile record: read it, so an unchanged one is not written again.
          const profile = wanted.get(profileCollection)?.get(profileRkey);
          if (profile && 'counts' in profile) inLine = (await settle(account, repo, profileCollection, profileRkey, profile, await repo.get(profileCollection, profileRkey))) && inLine;
          if (!inLine) markPending(account);
        } catch (error) {
          logFailure('publishing', error);
          try {
            markPending(account);
          } catch (stored) {
            logFailure('publishing', stored);
          }
        }
      });
    },
    signedIn: (account) =>
      serial(account, async () => {
        if (rowOf(account)?.pending) await trySync(account);
      }),
    async syncPending() {
      const rows = db.prepare('select account from pds_publish where pending = 1').all() as { account: AccountId }[];
      await Promise.all(rows.map(({ account }) => serial(account, () => trySync(account))));
    },
    active: (account) => rowOf(account) !== undefined,
    forget: (account) =>
      serial(account, async () => {
        let publishedLeft = false;
        if (rowOf(account)) {
          try {
            const repo = await repoOf(account);
            // Switched off, the sync wants nothing: it deletes what this instance wrote.
            save(account, false, true);
            publishedLeft = !repo || !(await syncWith(account, repo));
          } catch (error) {
            logFailure('publishing delete', error);
            publishedLeft = true;
          }
        }
        forgetRows(account);
        return { publishedLeft };
      }),
    close: () => db.close(),
  };
}
