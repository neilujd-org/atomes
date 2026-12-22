// The schema of the Catalog file, one step per change (server/migrate.ts).
// Reader records hold `atomes:` identifiers that this file minted (ADR 0010),
// so the file is not a cache that can be thrown away: change the schema with a
// new step at the end of `catalogSteps`, never by editing a step that has run.
import type { AccountId, Did } from '../server/accounts.ts';
import type { Step } from '../server/migrate.ts';
import { key } from './facts.ts';
import { bookHeight, placeLine } from './lines.ts';

// Catalog v0 (CORE-27, CORE-31). Files made before steps existed have
// user_version 0 and these tables already.
const catalogV0: Step = (db) =>
  db.exec(`
    create table if not exists series (
      id text primary key,
      title text not null,
      title_key text not null,
      bnf_id text
    );
    create index if not exists series_title_key on series (title_key);
    create table if not exists edition (
      isbn text primary key,
      title text not null,
      volume_title text,
      authors text not null,
      publisher text,
      language text,
      format text,
      cover text,
      work_id text not null,
      work_title text not null,
      series_id text references series (id),
      volume real,
      edition_line text,
      sources text not null,
      fetched_at text not null
    );
    create index if not exists edition_line on edition (edition_line);
    create table if not exists miss (
      isbn text primary key,
      checked_at text not null
    );
    create table if not exists line_fill (
      edition_line text primary key,
      filled_at text not null
    );
    create table if not exists cover (
      isbn text primary key,
      url text not null,
      type text not null,
      bytes blob not null
    );
  `);

// CORE-42, same_as: a Series is an internal number `n`, with every identifier
// that names it in `series_link` (its main one, `series.id`, and its same_as
// ones) and every title key that finds it in `series_title`. Editions and the
// Edition Line key point at `n`, so linking an identifier changes no Edition.
const sameAs: Step = (db) => {
  db.exec(`
    alter table series rename to series_v0;
    create table series (
      n integer primary key,
      id text not null unique,
      title text not null,
      bnf_id text
    );
    insert into series (id, title, bnf_id) select id, title, bnf_id from series_v0 order by rowid;
    create index series_bnf_id on series (bnf_id);
    create table series_link (
      id text primary key,
      series integer not null references series (n)
    );
    insert into series_link (id, series) select id, n from series order by n;
    create table series_title (
      title_key text not null,
      series integer not null references series (n),
      primary key (title_key, series)
    );
    insert into series_title (title_key, series) select v.title_key, s.n from series_v0 v join series s on s.id = v.id;
    create index series_title_series on series_title (series);

    alter table edition rename to edition_v0;
    create table edition (
      isbn text primary key,
      title text not null,
      volume_title text,
      authors text not null,
      publisher text,
      language text,
      format text,
      cover text,
      work_id text not null,
      work_title text not null,
      series integer references series (n),
      volume real,
      edition_line text,
      sources text not null,
      fetched_at text not null
    );
    insert into edition select e.isbn, e.title, e.volume_title, e.authors, e.publisher, e.language, e.format, e.cover,
      e.work_id, e.work_title, s.n, e.volume, e.edition_line, e.sources, e.fetched_at
      from edition_v0 e left join series s on s.id = e.series_id;
    drop table edition_v0;
    drop table series_v0;
    create index edition_line on edition (edition_line);
  `);
  // The Edition Line key held the Series identifier; it now holds `n`.
  type Row = { isbn: string; series: number; publisher: string | null; language: string | null; edition_line: string };
  const rows = db.prepare('select isbn, series, publisher, language, edition_line from edition where series is not null').all() as Row[];
  const moved = new Map<string, string>();
  for (const row of rows) {
    const line = [String(row.series), row.publisher, row.language].map((v) => key(v ?? '')).join('|');
    db.prepare('update edition set edition_line = ? where isbn = ?').run(line, row.isbn);
    moved.set(row.edition_line, line);
  }
  for (const [old, line] of moved) db.prepare('update line_fill set edition_line = ? where edition_line = ?').run(line, old);
};

// CORE-41, omnibus Volumes: an Edition holds the JSON list of its Volumes
// ("Tomes 1-2" is [1, 2]). Editions stored before have no list: they are
// fetched again on their next lookup, and keep their one Volume until then.
const omnibusVolumes: Step = (db) =>
  db.exec(`
    alter table edition add column volumes text;
    update edition set fetched_at = '${new Date(0).toISOString()}';
  `);

// CORE-58, book size (ADR 0010, amendment 2026-11-12): the Edition Line key
// ends with the line's book size, so Editions 2 cm or more apart split. Each
// old line splits from its oldest Edition, the one a reader looked up before
// the fill, then Editions with no size join the biggest part. Every line then
// fills again once: its past fill may hold Volumes of another size.
const lineSizes: Step = (db) => {
  type Row = { isbn: string; edition_line: string; format: string | null };
  const rows = db.prepare('select isbn, edition_line, format from edition where edition_line is not null order by rowid').all() as Row[];
  const parts = new Map<string, { line: string; editions: number }[]>();
  const place = (row: Row, height: number | undefined) => {
    const lines = parts.get(row.edition_line) ?? [];
    parts.set(row.edition_line, lines);
    const line = placeLine(row.edition_line, height, lines);
    const part = lines.find((each) => each.line === line);
    if (part) part.editions++;
    else lines.push({ line, editions: 1 });
    db.prepare('update edition set edition_line = ? where isbn = ?').run(line, row.isbn);
  };
  const sized = rows.map((row) => [row, bookHeight(row.format)] as const);
  for (const [row, height] of sized) if (height !== undefined) place(row, height);
  for (const [row, height] of sized) if (height === undefined) place(row, undefined);
  db.exec('delete from line_fill');
};

// Series title keys ignore spaces, so "Dragonball" finds "Dragon Ball" (ADR
// 0010 amendment, CORE-70). Two Series that now share a key stay two: the owner
// links them (scripts/link-series.ts). Every Edition Line fills again, with
// the BnF search by each spelling.
const titleKeysWithoutSpaces: Step = (db) => {
  db.exec(`
    insert or ignore into series_title (title_key, series) select replace(title_key, ' ', ''), series from series_title;
    delete from series_title where title_key like '% %';
    delete from line_fill;
  `);
};

// One publisher under two names is one Edition Line (ADR 0010 amendment
// 2026-11-13): every Edition Line fills again, with the BnF search by each word
// of a joint publisher name ("Dargaud Bénélux-Kana", then "Kana").
const forgetFills: Step = (db) => db.exec('delete from line_fill');

// One Work per Volume number (ADR 0010 amendment 2026-11-14, CORE-92): the
// Works sources gave to Editions of different Volume numbers in one Series are
// dropped for that Series, and remembered (shared-works.ts). Reader records
// that name them are repaired once by scripts/repair-shared-works.ts. The rule
// is copied here as it was, on the schema of this step: shared-works.ts reads
// tables and columns that later steps add.
const oneWorkPerVolume: Step = (db) => {
  db.exec(`
    create table if not exists dropped_work (
      work_id text not null,
      series integer not null references series (n),
      primary key (work_id, series)
    );
  `);
  type Row = { series: number; work_id: string; volume: number | null; volumes: string | null };
  const rows = db.prepare("select series, work_id, volume, volumes from edition where series is not null and work_id not like 'isbn:%'").all() as Row[];
  const byWork = new Map<string, { series: number; work: string; volumes: number[][] }>();
  for (const row of rows) {
    const id = `${row.series} ${row.work_id}`;
    const found = byWork.get(id) ?? { series: row.series, work: row.work_id, volumes: [] };
    found.volumes.push(row.volumes ? (JSON.parse(row.volumes) as number[]) : row.volume === null ? [] : [row.volume]);
    byWork.set(id, found);
  }
  for (const { series, work, volumes } of byWork.values()) {
    const numbered = volumes.filter((each) => each.length > 0);
    const across = numbered.some((a, i) => numbered.slice(i + 1).some((b) => !a.some((volume) => b.includes(volume))));
    if (across) db.prepare('insert or ignore into dropped_work (work_id, series) values (?, ?)').run(work, series);
  }
  db.exec(`update edition set work_id = 'isbn:' || isbn, work_title = title
    where exists (select 1 from dropped_work d where d.series = edition.series and d.work_id = edition.work_id)`);
};

// Overlapping BnF Series records are separate Edition Lines, named by their
// years (ADR 0010 amendment 2026-11-14, CORE-95): an Edition keeps its year
// and its BnF Series record, and the Edition Line key ends with the record
// that names the line (empty until a fill knows it). Which lines mix records
// is not known before a fill, so every Edition Line fills again; the fill
// gives the listed Editions their year and record, and moves them.
const lineRecords: Step = (db) => {
  db.exec(`
    alter table edition add column year integer;
    alter table edition add column bnf_id text;
    update edition set edition_line = edition_line || '|'
      where edition_line is not null and length(edition_line) - length(replace(edition_line, '|', '')) = 3;
    delete from line_fill;
  `);
};

// Series Corrections (ADR 0017, CORE-103): a reader's Series, Edition Line
// and Volume number for one Edition, laid over the source data of `edition`
// on every read, so a fill never overwrites one and deleting it gives the
// source data back. The Edition joins the Edition Line of `anchor` (an ISBN
// in it), or, for a Series made by hand, the line `edition_line` of `series`.
// `account` and `created_at` let the owner find a wrong Correction; they never
// leave the instance.
const seriesCorrections: Step = (db) =>
  db.exec(`
    create table if not exists series_correction (
      isbn text primary key,
      anchor text,
      series integer references series (n),
      edition_line text,
      volume real,
      account text not null,
      created_at text not null,
      check ((anchor is not null and series is null and edition_line is null) or (anchor is null and series is not null and edition_line is not null))
    );
    create index if not exists series_correction_anchor on series_correction (anchor);
  `);

// Series Corrections name their author by Account ID (ADR 0016, CORE-131): a
// Correction made before Accounts named the reader's DID. Each DID becomes the
// Account of that DID in `library.sqlite`; a DID with no Account keeps no
// author, so `account` may now be null. No DID stays in this file. There is no
// reverse: back up catalog.sqlite before the deploy.
const correctionAuthors =
  (accounts: DidAccounts): Step =>
  (db) => {
    db.exec(`
      alter table series_correction rename to series_correction_v0;
      drop index series_correction_anchor;
      create table series_correction (
        isbn text primary key,
        anchor text,
        series integer references series (n),
        edition_line text,
        volume real,
        account text,
        created_at text not null,
        check ((anchor is not null and series is null and edition_line is null) or (anchor is null and series is not null and edition_line is not null))
      );
      insert into series_correction select * from series_correction_v0;
      drop table series_correction_v0;
      create index series_correction_anchor on series_correction (anchor);
    `);
    const dids = db.prepare("select distinct account as did from series_correction where account like 'did:%'").all() as { did: Did }[];
    const move = db.prepare('update series_correction set account = ? where account = ?');
    for (const { did } of dids) move.run(accounts.findDid(did) ?? null, did);
  };

// Page counts (CORE-152, ADR 0019): a new column, with no value for the
// Editions stored before. Each gets its page count at its next fetch (30
// days); no row is fetched again or changed now. Only adds the column if it is
// missing, so a step that ran in part cannot fail on it.
const pageCounts: Step = (db) => {
  const columns = db.prepare('pragma table_info(edition)').all() as { name: string }[];
  if (!columns.some(({ name }) => name === 'pages')) db.exec('alter table edition add column pages integer');
};

// Search (ADR 0021): the source answers of a Search, kept 24 hours and keyed
// by the URL asked. A cache, not Catalog data: a later step may drop it.
const sourceAnswers: Step = (db) =>
  db.exec(`
    create table if not exists source_answer (
      url text primary key,
      status integer not null,
      body text not null,
      fetched_at text not null
    );
  `);

// The nightly watch (ADR 0023, CORE-213). Each Edition gets its release day
// when BnF prints one (`YYYY-MM-DD`), the day the Catalog learned of it, and
// `announced` when the watch read only a BnF "Actualité" record for it. The
// Editions stored before have none of them: the Catalog knew them before the
// watch. `watch_run` logs each run of `scripts/watch.ts`; `manual` marks a
// run of one given day (`--day`). Only adds what is missing, as `pageCounts`.
const nightlyWatch: Step = (db) => {
  const columns = new Set((db.prepare('pragma table_info(edition)').all() as { name: string }[]).map(({ name }) => name));
  for (const [name, type] of [['release_day', 'text'], ['known_at', 'text'], ['announced', 'integer']])
    if (!columns.has(name)) db.exec(`alter table edition add column ${name} ${type}`);
  db.exec(`
    create table if not exists watch_run (
      id integer primary key,
      started_at text not null,
      finished_at text,
      days text not null,
      manual integer not null,
      records integer,
      editions integer,
      error text
    );
  `);
};

// Release Reports (ADR 0023, CORE-215): a reader's "It's out" or "Announced"
// for a Volume of an Edition Line, kept with the Account that made it, as a
// Series Correction (ADR 0017). `anchor` is an Edition of the line: the
// report is in the line where the Catalog shows the anchor, so a fill or a
// Series merge that moves the line keeps it. `day`: the release day the reader
// gives; `reported_at`: when they made it. Unconfirmed until a BnF record
// matches it (the nightly watch) or the Admin approves it.
const releaseReports: Step = (db) =>
  db.exec(`
    create table if not exists release_report (
      id integer primary key,
      account text not null,
      kind text not null check (kind in ('out', 'announced')),
      anchor text not null,
      volume real not null,
      isbn text,
      day text not null,
      state text not null default 'unconfirmed' check (state in ('unconfirmed', 'confirmed', 'approved')),
      reported_at text not null,
      check (kind = 'announced' or isbn is not null)
    );
    create index if not exists release_report_anchor on release_report (anchor);
    create index if not exists release_report_account on release_report (account);
  `);

// The pushes a watch run sent (ADR 0023, src/lib/server/push.ts). Only adds
// the column if it is missing, as `pageCounts`.
const watchPushes: Step = (db) => {
  const columns = new Set((db.prepare('pragma table_info(watch_run)').all() as { name: string }[]).map(({ name }) => name));
  if (!columns.has('pushes')) db.exec('alter table watch_run add column pushes integer');
};

// The Release Reports a watch run confirmed and deleted after 60 days (ADR 0023,
// admin panel). Only adds the columns that are missing, as `pageCounts`.
const watchReports: Step = (db) => {
  const columns = new Set((db.prepare('pragma table_info(watch_run)').all() as { name: string }[]).map(({ name }) => name));
  for (const name of ['confirmed', 'expired']) if (!columns.has(name)) db.exec(`alter table watch_run add column ${name} integer`);
};

// Series logos (ATO-60): the Wikimedia file name of a Series logo, and each
// logo PNG fetched, by its URL. A Series stored before gets its logo when one
// of its Editions is fetched again (`editionTtlMs`, catalog.ts): no row
// expires here (CORE-281).
const seriesLogos: Step = (db) => {
  const columns = db.prepare('pragma table_info(series)').all() as { name: string }[];
  if (!columns.some(({ name }) => name === 'logo')) db.exec('alter table series add column logo text');
  db.exec('create table if not exists series_logo (url text primary key, bytes blob not null)');
};

// Joint imprints, one record per ISBN, and Editions with no BnF Series record
// that are another edition (ADR 0010, amendment 2026-12-02): the Editions of a
// Series of several Edition Lines are fetched again on their next lookup
// (Dragon Ball 1 kept the publisher of a Comics USA album, so its line), and
// every Edition Line fills again, which moves the Editions the old rules
// misplaced. Only those Series: a Library page looks up all its ISBNs at once,
// and the sources answer one request a second.
const fillAgainForEditions: Step = (db) =>
  db.exec(`
    update edition set fetched_at = '${new Date(0).toISOString()}'
      where series in (select series from edition where series is not null group by series having count(distinct edition_line) > 1);
    delete from line_fill;
  `);

// What an Admin did with each Series Correction on Inventaire, and the Series
// an Admin made there for a Series of this Catalog (ATO-202, ADR 0017
// amendment 2026-12-22). `series`, `edition_line` and `volume`: what the
// Correction gave when the Admin acted. No author: the Corrections keep it.
const correctionSends: Step = (db) =>
  db.exec(`
    create table if not exists correction_send (
      isbn text primary key,
      state text not null check (state in ('sent', 'dismissed', 'done', 'failed')),
      series integer,
      edition_line text,
      volume real,
      at text not null,
      uri text,
      reason text,
      written text not null default '[]'
    );
    create table if not exists inventaire_series (series text primary key, uri text not null);
  `);

// BnF covers (ATO-248): one row per Edition the BnF cover API was asked about,
// and the day. `bytes` is the shrunk picture (shrink-cover.ts), or null when
// the BnF had none: asked again a month later. No row is made here: the
// background check asks about one Edition at a time (catalog.ts, `checkBnfCover`).
const bnfCovers: Step = (db) =>
  db.exec('create table if not exists bnf_cover (isbn text primary key, checked_at text not null, type text, bytes blob)');

// What the Catalog steps read of `library.sqlite`, after its own steps ran.
export type DidAccounts = { findDid(did: Did): AccountId | undefined };

// Add a step at the end; never edit or remove one. A step never expires many
// Catalog rows at once: readers' screens then ask the sources for all of them,
// one request a second per host (CORE-281, after `fillAgainForEditions`). To
// fetch rows again, spread their `fetched_at` over days, so a few expire at a time.
export const catalogSteps = (accounts: DidAccounts): readonly Step[] => [
  catalogV0,
  sameAs,
  omnibusVolumes,
  lineSizes,
  titleKeysWithoutSpaces,
  forgetFills,
  oneWorkPerVolume,
  lineRecords,
  seriesCorrections,
  correctionAuthors(accounts),
  pageCounts,
  sourceAnswers,
  fillAgainForEditions,
  nightlyWatch,
  releaseReports,
  watchPushes,
  watchReports,
  seriesLogos,
  correctionSends,
  bnfCovers,
];
