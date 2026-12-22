// The one repair of reader records after the Catalog drops the Works a source
// gave to several Volume numbers (ADR 0010, amendment 2026-11-14; Catalog
// side in src/lib/catalog/shared-works.ts). The only exception to "reader
// records are never rewritten". The server runs it at its first health check
// after each start (start-up.ts, ADR 0010, amendment 2026-11-21);
// `scripts/repair-shared-works.ts --dry-run` shows what it would change.
//
// For each reader, a record whose Work the Catalog dropped, and no longer
// gives to the record's Edition:
// - a Reading Status moves to the Work the Catalog gives the Edition read now
//   (`isbn:<isbn>` when it holds none): its record key is its Work, so the new
//   record is put and the old one deleted. When a newer Reading Status is
//   already there, it stays and the old one goes; the reads of the older join
//   the one that stays (src/lib/library/reads.ts, ATO-235);
// - a Copy's dropped Work becomes the Work of the Copy's Edition, the same way;
// - a Label is listed, not changed: a dropped Work stands for many Editions;
// - a Private Note moves as a Reading Status does (ATO-238); when a note is
//   already there, the two texts join (note-join.ts). Two texts over the
//   limit together do not join: the moving note stays where it is, listed;
//
// Writes go through the Library store, so devices learn them at their next
// sync. A published Public Profile follows at the next record change
// (publishing.ts). Runs again with no change. Node runs it in the Docker image with type
// stripping alone: no import outside `node:`, `./library-store.ts`, `../library/reads.ts` and `../library/note-join.ts` (type imports are erased).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AccountId } from './accounts.ts';
import { joinNoteTexts } from '../library/note-join.ts';
import { joinReadingStatuses } from '../library/reads.ts';
import { createLibraryStore, type StoredRecord } from './library-store.ts';

// The collections of src/lib/library, whose modules Node cannot load here.
export const collections = { readingStatus: 'app.atomes.readingStatus', copy: 'app.atomes.copy', label: 'app.atomes.label', note: 'app.atomes.note' } as const;

export interface ReaderRecords {
  account: AccountId;
  readingStatuses: StoredRecord[];
  copies: StoredRecord[];
  labels: StoredRecord[];
  notes: StoredRecord[];
}

export interface Repair {
  account: AccountId;
  puts: { collection: string; rkey: string; value: object }[];
  deletes: { collection: string; rkey: string }[];
  // Listed, not changed.
  labels: { rkey: string; name: string; works: string[] }[];
  // The Private Notes left on their dropped Work: too long to join the note there.
  notesLeft: string[];
  // Records per type that the repair moves, changes or lists.
  counts: { readingStatuses: number; copies: number; labels: number; notes: number };
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? (value as Fields) : {});
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const editionWork = (isbn: string) => `isbn:${isbn}`;

// `dropped`: the Works the Catalog dropped. `workOf`: the Work the Catalog
// gives an ISBN now, undefined when it holds no Edition for it.
export function planRepair(reader: ReaderRecords, dropped: ReadonlySet<string>, workOf: (isbn: string) => string | undefined): Repair {
  const stale = (work: string, isbn: unknown) => typeof isbn === 'string' && dropped.has(work) && workOf(isbn) !== work;
  // The Work the Catalog gives the Edition now; its own `isbn:` Work when it holds none.
  const workNow = (isbn: unknown) => workOf(text(isbn)) ?? editionWork(text(isbn));
  const puts: Repair['puts'] = [];
  const deletes: Repair['deletes'] = [];

  const statuses = new Map(reader.readingStatuses.map(({ rkey, value }) => [rkey, fields(value)]));
  let movedStatuses = 0;
  for (const { rkey, value } of reader.readingStatuses) {
    const status = fields(value);
    if (!stale(rkey, status.isbn)) continue;
    const target = workNow(status.isbn);
    const there = statuses.get(target);
    const moved = { ...status, work: target };
    // The newer stays, and the reads and the rating of the older join it (joinReadingStatuses).
    const next = !there ? moved : text(there.updatedAt) < text(status.updatedAt) ? joinReadingStatuses(moved, there) : joinReadingStatuses(there, moved);
    if (next !== there) {
      statuses.set(target, next);
      const planned = puts.findIndex((put) => put.rkey === target);
      if (planned !== -1) puts.splice(planned, 1);
      puts.push({ collection: collections.readingStatus, rkey: target, value: next });
    }
    deletes.push({ collection: collections.readingStatus, rkey });
    movedStatuses++;
  }

  let changedCopies = 0;
  for (const { rkey, value } of reader.copies) {
    const copy = fields(value);
    const works = Array.isArray(copy.works) ? copy.works.map(String) : [];
    if (!works.some((work) => stale(work, copy.isbn))) continue;
    const repaired = [...new Set(works.map((work) => (stale(work, copy.isbn) ? workNow(copy.isbn) : work)))];
    puts.push({ collection: collections.copy, rkey, value: { ...copy, works: repaired } });
    changedCopies++;
  }

  const notes = new Map(reader.notes.map(({ rkey, value }) => [rkey, fields(value)]));
  const notesLeft: string[] = [];
  let movedNotes = 0;
  for (const { rkey, value } of reader.notes) {
    const note = fields(value);
    if (!stale(rkey, note.isbn)) continue;
    movedNotes++;
    const target = workNow(note.isbn);
    const there = notes.get(target);
    const joined = there ? joinNoteTexts(text(there.text), text(note.text)) : text(note.text);
    if (joined === undefined) {
      notesLeft.push(rkey);
      continue;
    }
    const updatedAt = there && text(there.updatedAt) > text(note.updatedAt) ? there.updatedAt : note.updatedAt;
    const next = there ? { ...there, text: joined, updatedAt } : { ...note, work: target };
    notes.set(target, next);
    const planned = puts.findIndex((put) => put.collection === collections.note && put.rkey === target);
    if (planned !== -1) puts.splice(planned, 1);
    puts.push({ collection: collections.note, rkey: target, value: next });
    deletes.push({ collection: collections.note, rkey });
  }

  const labels = reader.labels.flatMap(({ rkey, value }) => {
    const label = fields(value);
    const works = (Array.isArray(label.works) ? label.works.map(String) : []).filter((work) => dropped.has(work));
    return works.length > 0 ? [{ rkey, name: text(label.name), works }] : [];
  });

  return {
    account: reader.account,
    puts,
    deletes,
    labels,
    notesLeft,
    counts: { readingStatuses: movedStatuses, copies: changedCopies, labels: labels.length, notes: movedNotes },
  };
}

const hasTable = (db: DatabaseSync, name: string) =>
  db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name) !== undefined;

// Repairs the readers of `library.sqlite` in `dataDir` from the Works
// `catalog.sqlite` dropped. Gives the repair of each reader it touches.
export function repairSharedWorks(dataDir: string, options: { dryRun: boolean }): Repair[] {
  const catalogFile = join(dataDir, 'catalog.sqlite');
  const libraryFile = join(dataDir, 'library.sqlite');
  if (!existsSync(catalogFile)) throw new Error(`No ${catalogFile}: is DATA_DIR right?`);
  const catalog = new DatabaseSync(catalogFile, { readOnly: true });
  let dropped: Set<string>;
  let workOf: (isbn: string) => string | undefined;
  try {
    if (!hasTable(catalog, 'dropped_work')) throw new Error(`${catalogFile} has not run the one-Work-per-Volume step: start the new server and wait for its first health check (GET /health), which runs the steps, then run this again.`);
    dropped = new Set((catalog.prepare('select work_id from dropped_work').all() as { work_id: string }[]).map((row) => row.work_id));
    const works = new Map(
      (catalog.prepare('select isbn, work_id from edition').all() as { isbn: string; work_id: string }[]).map((row) => [row.isbn, row.work_id]),
    );
    workOf = (isbn) => works.get(isbn);
  } finally {
    catalog.close();
  }
  if (dropped.size === 0 || !existsSync(libraryFile)) return [];

  const db = new DatabaseSync(libraryFile);
  const store = createLibraryStore(new DatabaseSync(libraryFile));
  try {
    // Wait for a write of the running server rather than fail.
    db.exec('pragma busy_timeout = 5000');
    const owners = (
      db
        .prepare(`select distinct account from record where deleted = 0 and collection in (?, ?, ?, ?) order by account`)
        .all(collections.readingStatus, collections.copy, collections.label, collections.note) as { account: AccountId }[]
    ).map((row) => row.account);

    const repairs = owners
      .map((account) =>
        planRepair(
          {
            account,
            readingStatuses: store.list(account, collections.readingStatus),
            copies: store.list(account, collections.copy),
            labels: store.list(account, collections.label),
            notes: store.list(account, collections.note),
          },
          dropped,
          workOf,
        ),
      )
      .filter(({ counts }) => Object.values(counts).some((count) => count > 0));
    if (options.dryRun) return repairs;

    for (const repair of repairs) {
      // The new records first: a repair stopped half-way loses nothing and runs again.
      for (const { collection, rkey, value } of repair.puts) store.put(repair.account, collection, rkey, value);
      for (const { collection, rkey } of repair.deletes) store.delete(repair.account, collection, rkey);
    }
    return repairs;
  } finally {
    store.close();
    db.close();
  }
}
