// The Catalog (ADR 0004, 0007, 0010): answers "what is this ISBN?" from its own
// SQLite file, and asks the open sources only on a miss. It also serves covers,
// so the reader's browser never asks a source for one (ADR 0001). It stores
// books only, no Library data; the one reader identity is the Account kept
// with each Series Correction (ADR 0017), which no answer holds.
// Node runs it in the Docker image with type stripping alone (scripts/watch.ts):
// no import outside `node:` and relative `.ts` files that follow the same rule.
import { createHash } from 'node:crypto';
import type { Language } from '../i18n/i18n.ts';
import { editionWork, seriesIdRank } from '../library/ids.ts';
import { key, seriesKey, type Facts, type SourceName } from './facts.ts';
import {
  bookHeight,
  fitsLine,
  lineHeight,
  lineKey,
  lineName,
  linePrefix,
  lineRecord,
  placeLine,
  publisherWords,
  recordGroups,
  samePrefix,
  samePublisher,
  sameSize,
  type LineName,
} from './lines.ts';
import { inTransaction, migrate, openFile } from '../server/migrate.ts';
import { catalogSteps, type DidAccounts } from './migrations.ts';
import { createCorrectionSends, type CorrectionSends } from './correction-sends.ts';
import { createReleaseReports, type ReleaseReports } from './release-reports.ts';
import { dropSharedWorks, losesWork } from './shared-works.ts';
import {
  answerCache,
  authorWorks,
  find,
  seriesVolumes,
  workEditions,
  type AuthorWorks,
  type EditionsAsked,
  type EditionsFound,
  type Found,
  type VolumeResult,
} from './search.ts';
import { shownEditions } from './shown.ts';
import type { Publisher, SourceFetch } from './sources.ts';
import { bnfSearch, fetchFacts, inventaireEditions, isCoverUrl, isInventaireCover, isLogoUrl, logoUrl, readAtMost, sourceUrls, type Listed } from './sources.ts';

// `id` is the best identifier the Catalog knows (ADR 0010 order); `sameAs`
// holds the others that name the same Series, oldest first. `logo`: Wikidata
// has a logo of it, served by the Catalog API (ATO-60).
export type Series = { id: string; title: string; sameAs: string[]; logo?: true };

export interface Edition {
  isbn: string;
  title: string;
  volumeTitle: string | null;
  authors: string[];
  publisher: string | null;
  language: string | null;
  format: string | null;
  cover: string | null;
  // A cover from the BnF cover API (ATO-248), and the day the Catalog fetched
  // it: its licence asks to name the source and that day (Book page).
  coverSource?: { source: 'BnF'; day: string };
  work: { id: string; title: string };
  series: Series | null;
  // The Volumes the Edition holds, in order: several for an omnibus ("Tomes
  // 1-2"), none when it has no Volume number.
  volumes: number[];
  // The first of `volumes`, for clients that know one Volume per Edition.
  volume: number | null;
  // The year of this printing, which names its Edition Line (ADR 0010,
  // amendment 2026-11-14). Optional: answers kept on a device from before
  // have none.
  year?: number | null;
  // The page count, of all its Volumes for an omnibus (CORE-152). Optional:
  // answers kept on a device from before have none.
  pages?: number | null;
  // The release day (`YYYY-MM-DD`), when BnF prints one (ADR 0023); else only
  // `year` is known. `knownAt`: the day the nightly watch stored the Edition,
  // none for an Edition a lookup or a line fill stored. `announced`: the
  // watch read only a BnF announcement for it ("Actualité" record). Optional:
  // answers kept on a device from before have none.
  releaseDay?: string;
  knownAt?: string;
  announced?: true;
  // Licence Ouverte (BnF, SUDOC) asks to show the source and its date.
  // `reader`: no source knows the ISBN, a reader picked its Series (CORE-40).
  sources: EditionSource[];
  fetchedAt: string;
  // A reader's Series Correction sets its Series, Edition Line and Volume
  // (ADR 0017): "Back to the sources" deletes it. Never says who made it.
  corrected?: true;
}

export type EditionSource = SourceName | 'reader';

// An Edition Line of a Series, to switch to (ADR 0010, amendment 2026-11-14):
// its name, and `anchor`, the ISBN of its lowest Volume.
export type LineSummary = LineName & { anchor: string };

export type Lookup = { found: Edition } | { notFound: true } | { unavailable: true };

// What BnF lists under a typed title (CORE-40): Edition Lines to pick a Volume
// in, and books with no Volume. `anchor` is an ISBN BnF knows in each.
export interface LineFound {
  anchor: string;
  series: string;
  publisher: string | null;
  language: string | null;
  volumes: number[];
}

export interface WorkFound {
  anchor: string;
  title: string;
  authors: string[];
  publisher: string | null;
  year: number | null;
}

export interface SearchFound {
  lines: LineFound[];
  works: WorkFound[];
}

// What a reader picks for an ISBN no source knows: Volume `volume` of the
// Edition Line of `anchor`, or, with no Volume, the Work of `anchor`.
export interface Choice {
  anchor: string;
  volume: number | null;
  title: string;
  authors: string[];
}

export type Chosen =
  | { found: Edition }
  // A source knows the ISBN: its Edition stays.
  | { known: Edition }
  // `anchor` is unknown, has no Series for a Volume, or has no shared Work.
  | { badAnchor: 'unknown' | 'no-series' | 'no-shared-work' }
  | { unavailable: true };

// A Series Correction (ADR 0017): Volume `volume` (or none) in the Edition
// Line of `anchor`, an ISBN in that line, or in a Series the reader makes.
export type Correction = ({ anchor: string } | { newSeries: NewSeries }) & { volume: number | null };

// A Series made by hand, and its first Edition Line: the publisher, language
// (as the sources give it: "fre") and book size in cm, when known.
export interface NewSeries {
  title: string;
  publisher: string;
  language: string;
  height: number | null;
}

export type Corrected =
  | { found: Edition }
  // No source knows the ISBN, nor a reader's pick (`choose`).
  | { notFound: true }
  // `anchor` is not in this Catalog, or in no Series.
  | { badAnchor: 'unknown' | 'no-series' }
  | { unavailable: true };

// A Series of this Catalog whose title holds the words searched, and its Edition Lines.
export interface SeriesFound {
  series: Series;
  lines: LineSummary[];
}

export interface Cover {
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export type CoverLookup = { found: Cover } | { notFound: true } | { unavailable: true };

export interface Catalog {
  // With `stored`, a stored Edition answers at once, even an old one or a
  // reader's choice; the sources are asked about it after, as a lookup would.
  lookup(isbn: string, options?: { stored?: boolean }): Promise<Lookup>;
  // The Edition this Catalog stores for the ISBN, if any. Asks no source.
  stored(isbn: string): Edition | undefined;
  // The Volumes of the Edition Line of `anchor` (ADR 0010), by Volume number.
  // Only `anchor` when it has no Series. With `fill`, asks BnF for the whole
  // Edition Line at most once a week; the Volumes known so far without `fill`
  // or when that fails. `fillFailed`: a source failed for this line, now or in
  // the rest after a failed fill; the reader may try again later.
  volumes(anchor: Edition, options: { fill: boolean }): Promise<{ volumes: Edition[]; fillFailed: boolean }>;
  // Every Edition Line this Catalog knows in the Series of `edition`, the
  // earliest first. None when the Edition is in no Series.
  lines(edition: Edition): LineSummary[];
  // The nightly watch (ADR 0023): stores the Editions of these BnF records
  // that join an Edition Line this Catalog already has, with the rules of the
  // line fill, and sets the release day and announcement of the Editions it
  // already stores. Never makes a Series or an Edition Line. Asks Inventaire
  // for the Works of the new Editions, as the fill does; throws when it fails,
  // and then stores nothing. Gives the Editions stored or updated.
  watched(listed: Listed[]): Promise<Edition[]>;
  // The Edition Lines and books BnF lists under a title (and publisher): one
  // page of 50 records. Only the typed words leave the server.
  search(title: string, publisher?: string): Promise<SearchFound | { unavailable: true }>;
  // Search (ADR 0021): the Works and Authors Inventaire finds under title or
  // author words, one row per Work; BnF Works when Inventaire finds nothing.
  // Only the words leave the server; answers are kept 24 hours.
  find(words: string, language: Language): Promise<Found | { unavailable: true }>;
  // The Editions of the Work of a Search row (its identifier, then `also`),
  // from Inventaire and BnF, merged by ISBN-13, newest first.
  // `asked`: the Preferred Language and the language of the words, for its
  // sections; `words`: those of a BnF row.
  editions(work: string[], asked?: EditionsAsked, words?: string): Promise<EditionsFound | { unavailable: true }>;
  // One page of 20 Works of an Author of Search, newest first (CORE-188).
  authorWorks(author: string, page: number): Promise<AuthorWorks | { unavailable: true }>;
  // The Volumes of a Series row of Search, by number (CORE-187).
  seriesVolumes(series: string, language: Language): Promise<{ volumes: VolumeResult[] } | { unavailable: true }>;
  // Keeps the reader's choice for an ISBN no source knows. Every reader of the
  // instance gets it; a later choice replaces it, and so does a source that
  // learns the ISBN, whole (no merge).
  choose(isbn: string, choice: Choice): Promise<Chosen>;
  // Keeps a reader's Series Correction of an Edition (ADR 0017), with the
  // Account that made it; it replaces an earlier one. Every reader of the
  // instance gets it, over the source data, which a fill keeps up to date.
  correct(isbn: string, correction: Correction, account: string): Promise<Corrected>;
  // "Back to the sources": deletes the Series Correction of the ISBN, if any.
  // Not found when the Catalog has no Edition for it.
  uncorrect(isbn: string): Edition | undefined;
  // The Account that made the Correction of this Edition, if any.
  correctionAccount(isbn: string): string | undefined;
  // A deleted Account (CORE-55): its Series Corrections stay, for every
  // reader, with no author; its Release Reports go.
  forgetAuthor(account: string): void;
  // Release Reports (ADR 0023): "It's out" and "Announced", Unconfirmed until
  // BnF or the Admin confirms them.
  reports: ReleaseReports;
  // The Series Corrections of the admin panel and their send to Inventaire (ATO-202).
  sends: CorrectionSends;
  // The Series Corrections of each author, and those made since `since`
  // (admin panel, ADR 0020): counts only.
  correctionCounts(since: Date): Map<string, { total: number; recent: number }>;
  // The Series of this Catalog whose title holds `text` (case, accents and
  // spaces ignored), each with its Edition Lines; at most `maxFound`.
  findSeries(text: string): SeriesFound[];
  // The cover of the Edition, fetched once from its source and kept.
  cover(isbn: string): Promise<CoverLookup>;
  // The logo of the Series of the Edition (ATO-60): a Wikimedia PNG, fetched once and kept.
  logo(isbn: string): Promise<CoverLookup>;
  // One step of the BnF cover check (ATO-248), run in the background by the
  // server: asks the BnF cover API about the newest Edition with no Inventaire
  // cover that it was never asked about, or had no cover a month ago. Keeps
  // the picture it finds, shrunk; a "no cover" answer (404, or 500, which the
  // BnF also gives for a fault) is kept with its day. `failed`: the BnF could
  // not answer, nothing changed; `idle`: no Edition to ask about.
  checkBnfCover(): Promise<'checked' | 'idle' | 'failed'>;
  // The Series of an identifier, its main one or a same_as one (ADR 0010);
  // undefined when this Catalog does not know it.
  series(id: string): Series | undefined;
  // Links two identifiers of one Series when no source does ("Aterix" in
  // SUDOC is Asterix): one Series keeps the best identifier, its title and
  // every Volume of both. Undefined when either identifier is unknown here.
  link(a: string, b: string): Series | undefined;
  close(): void;
}

// The most candidates of each kind a search gives.
const maxFound = 10;

// Sources add Series links to recent records months later (spike 0002): fetch
// an Edition again after a month, and an unknown ISBN again after a day.
// Editions stored together (a reader's evening of scans) must not expire
// together: each ISBN adds its own 0 to 7 days, the same at every fetch.
const editionTtlMs = (isbn: string) => (30 + (7 * createHash('sha256').update(isbn).digest().readUInt32BE(0)) / 2 ** 32) * 24 * 3600 * 1000;
const missTtlMs = 24 * 3600 * 1000;
// New Volumes come out about once a month in a Series.
const fillTtlMs = 7 * 24 * 3600 * 1000;
// After a failed fill, the sources rest: each /volumes call of a signed-in
// reader must not start a new BnF search while a source is down. Short enough
// that "Try again" of Series Onboarding works the same visit.
const fillRetryMs = 5 * 60 * 1000;

// The BnF is asked again about an Edition it had no cover for after a month,
// as the sources are about an Edition (editionTtlMs).
const bnfMissTtlMs = 30 * 24 * 3600 * 1000;

// Pictures only, never SVG: it can hold scripts.
const coverTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const maxCoverBytes = 2 * 1024 * 1024;

type EditionRow = {
  isbn: string;
  title: string;
  volume_title: string | null;
  authors: string;
  publisher: string | null;
  language: string | null;
  format: string | null;
  cover: string | null;
  work_id: string;
  work_title: string;
  series_id: string | null;
  series_title: string | null;
  series_logo: string | null;
  same_as: string | null;
  volume: number | null;
  volumes: string | null;
  edition_line: string | null;
  year: number | null;
  bnf_id: string | null;
  pages: number | null;
  sources: string;
  fetched_at: string;
  release_day: string | null;
  known_at: string | null;
  announced: number | null;
  corrected: number;
  bnf_cover_at: string | null;
};

// Every identifier of a Series but its main one, oldest link first.
const sameAsOf = (n: string) =>
  `(select json_group_array(id) from (select id from series_link where series = ${n} and id != series.id order by rowid))`;
const selectEdition = `select edition.*, series.id as series_id, series.title as series_title, series.logo as series_logo, ${sameAsOf('series.n')} as same_as,
    (select checked_at from bnf_cover where bnf_cover.isbn = edition.isbn and bytes is not null) as bnf_cover_at
  from ${shownEditions} as edition left join series on series.n = edition.series`;
const selectSeries = `select series.n, series.id, series.title, series.bnf_id, series.logo, ${sameAsOf('series.n')} as same_as from series`;

type SeriesRow = { n: number; id: string; title: string; bnf_id: string | null; logo: string | null; same_as: string };

const toSeries = (row: Pick<SeriesRow, 'id' | 'title' | 'logo' | 'same_as'>): Series => ({
  id: row.id,
  title: row.title,
  sameAs: JSON.parse(row.same_as) as string[],
  ...(row.logo ? { logo: true as const } : {}),
});
const minted = (id: string) => id.startsWith('atomes:');

// `host` mints `atomes:<host>:<ULID>` Series identifiers when no source has one.
// `accounts`: the Accounts of library.sqlite, read by a migration step.
// `shrinkCover`: makes a BnF cover smaller (shrink-cover.ts); without it, as
// in the nightly watch, `checkBnfCover` does nothing.
export function createCatalog(options: {
  file: string;
  fetch: SourceFetch;
  host: string;
  accounts: DidAccounts;
  now?: () => Date;
  shrinkCover?: (bytes: Uint8Array) => Promise<Cover | undefined>;
}): Catalog {
  const now = options.now ?? (() => new Date());
  // With a lock wait: the server and the nightly watch (scripts/watch.ts) both write.
  const db = openFile(options.file);
  // WAL: the hourly backup reads a snapshot while the server keeps writing (docs/backups.md).
  db.exec('pragma journal_mode = wal');
  migrate(db, catalogSteps(options.accounts));

  const editionRow = (isbn: string) => db.prepare(`${selectEdition} where edition.isbn = ?`).get(isbn) as EditionRow | undefined;
  const age = (iso: string) => now().getTime() - Date.parse(iso);
  const today = () => now().toISOString().slice(0, 10);
  const mint = () => `atomes:${options.host}:${ulid(now())}`;

  const seriesRow = (where: string, value: string | number) =>
    db.prepare(`${selectSeries} where ${where}`).get(value) as SeriesRow | undefined;
  const seriesRows = (where: string, value: string) =>
    db.prepare(`${selectSeries} where ${where} order by series.n`).all(value) as SeriesRow[];
  const byIdentifier = (id: string) => seriesRow('series.n = (select series from series_link where id = ?)', id);
  const addTitleKey = (n: number, title: string) =>
    db.prepare('insert or ignore into series_title (title_key, series) values (?, ?)').run(seriesKey(title), n);

  // The Series of these facts, made or found, then linked (ADR 0010): an
  // identifier never changes once a record uses it, so a shared identifier
  // that comes after a minted one becomes the main identifier, and the minted
  // one a same_as link. The title is the shared source's label (Wikidata,
  // Inventaire); every older title key still finds the Series.
  function seriesFor(facts: Facts[]): Series | null {
    const found = facts.find((f) => f.series?.id && f.series.title)?.series;
    const shared = found?.id && found.title ? { id: found.id, title: found.title } : undefined;
    const titles = facts.flatMap((f) => (f.series?.title ? [f.series.title] : []));
    const title = shared?.title ?? titles[0];
    if (!title) return null;
    const bnfId = facts.find((f) => f.series?.bnfId)?.series?.bnfId ?? null;
    return inTransaction(db, () => {
      const byId = shared && byIdentifier(shared.id);
      // A Series with another shared identifier is another Series, even with the same title.
      const joinable = (row: SeriesRow) => !shared || minted(row.id) || row.n === byId?.n;
      const other =
        (bnfId ? seriesRows('series.bnf_id = ?', bnfId) : []).find(joinable) ??
        [title, ...titles]
          .flatMap((each) => seriesRows('series.n in (select series from series_title where title_key = ?)', seriesKey(each)))
          .find(joinable);

      let n: number;
      if (!byId && !other) {
        const id = shared?.id ?? mint();
        n = Number(db.prepare('insert into series (id, title, bnf_id) values (?, ?, ?)').run(id, title, bnfId).lastInsertRowid);
        db.prepare('insert into series_link (id, series) values (?, ?)').run(id, n);
      } else if (byId) {
        n = byId.n;
        if (other && other.n !== n) n = mergeSeries(byId, other);
      } else {
        n = other!.n;
        if (shared) {
          db.prepare('insert into series_link (id, series) values (?, ?)').run(shared.id, n);
          db.prepare('update series set id = ? where n = ?').run(shared.id, n);
        }
      }
      if (shared) db.prepare('update series set title = ? where n = ?').run(shared.title, n);
      // Only a Wikidata Series has a logo; each answer about it says whether it still has one.
      if (shared?.id.startsWith('wd:')) db.prepare('update series set logo = ? where n = ?').run(found?.logo ?? null, n);
      if (bnfId) db.prepare('update series set bnf_id = ? where n = ? and bnf_id is null').run(bnfId, n);
      for (const each of new Set([title, ...titles])) addTitleKey(n, each);
      return toSeries(seriesRow('series.n = ?', n)!);
    });
  }

  // One Series from two: the one with the best main identifier (ADR 0010
  // order, then the oldest) keeps its identifier and title, and takes every
  // identifier, title key and Edition of the other. Gives the Series kept.
  function mergeSeries(a: SeriesRow, b: SeriesRow): number {
    const [keep, drop] = [a, b].sort((x, y) => seriesIdRank(x.id) - seriesIdRank(y.id) || x.n - y.n);
    db.prepare('update series_link set series = ? where series = ?').run(keep.n, drop.n);
    db.prepare('insert or ignore into series_title (title_key, series) select title_key, ? from series_title where series = ?').run(
      keep.n,
      drop.n,
    );
    db.prepare('delete from series_title where series = ?').run(drop.n);
    db.prepare('update series set bnf_id = ? where n = ? and bnf_id is null').run(drop.bnf_id, keep.n);
    // Its Edition Lines move to the kept Series; their old fills are forgotten.
    const editions = db.prepare('select isbn, edition_line from edition where series = ?').all(drop.n) as { isbn: string; edition_line: string }[];
    for (const each of editions) {
      db.prepare('delete from line_fill where edition_line = ?').run(each.edition_line);
      const line = `${keep.n}${each.edition_line.slice(each.edition_line.indexOf('|'))}`;
      db.prepare('update edition set series = ?, edition_line = ? where isbn = ?').run(keep.n, line, each.isbn);
    }
    // So do the Series Corrections into it.
    db.prepare(`update series_correction set series = ?, edition_line = ? || substr(edition_line, instr(edition_line, '|')) where series = ?`).run(
      keep.n,
      String(keep.n),
      drop.n,
    );
    db.prepare('insert or ignore into dropped_work (work_id, series) select work_id, ? from dropped_work where series = ?').run(keep.n, drop.n);
    db.prepare('delete from dropped_work where series = ?').run(drop.n);
    db.prepare('delete from series where n = ?').run(drop.n);
    // Two Volumes of the two Series may share a Work.
    dropSharedWorks(db, keep.n);
    return keep.n;
  }

  function link(a: string, b: string): Series | undefined {
    const [first, second] = [byIdentifier(a), byIdentifier(b)];
    if (!first || !second) return undefined;
    if (first.n === second.n) return toSeries(first);
    return toSeries(seriesRow('series.n = ?', inTransaction(db, () => mergeSeries(first, second)))!);
  }

  // Edition Line (ADR 0010): one Series, publisher, language and book size.
  const prefixOf = (edition: Edition) => {
    const series = edition.series && byIdentifier(edition.series.id);
    return series ? linePrefix(series.n, edition) : null;
  };
  // Where the sources put an Edition, and where readers see it (Series Corrections included).
  const lineAt = (isbn: string) =>
    (db.prepare('select edition_line from edition where isbn = ?').get(isbn) as { edition_line: string | null } | undefined)?.edition_line ?? null;
  const shownLineAt = (isbn: string) => editionRow(isbn)?.edition_line ?? null;

  // An Edition stays in its line while its Series and size fit it; else it
  // joins the line that holds its BnF Series `record`, else the line of its
  // size (lines.ts), under either name of its publisher.
  function lineOf(edition: Edition, record: string | undefined): string | null {
    const prefix = prefixOf(edition);
    if (!prefix) return null;
    const height = bookHeight(edition.format);
    const current = lineAt(edition.isbn);
    if (current && samePrefix(current, prefix) && sameSize(height, lineHeight(current))) return current;
    const series = prefix.slice(0, prefix.indexOf('|') + 1);
    const lines = (
      db
        .prepare('select edition_line as line, count(*) as editions from edition where substr(edition_line, 1, ?) = ? group by edition_line')
        .all(series.length, series) as { line: string; editions: number }[]
    ).filter(({ line }) => samePrefix(line, prefix));
    const withRecord = record
      ? (db.prepare('select distinct edition_line as line from edition where bnf_id = ? and edition_line is not null').all(record) as { line: string }[])
      : [];
    const sameRecord = withRecord.find(({ line }) => samePrefix(line, prefix) && sameSize(height, lineHeight(line)));
    if (sameRecord) return sameRecord.line;
    const placed = placeLine(prefix, height, lines, record);
    if (record) return placed;
    // With no BnF Series record, another edition of the line goes to a line of its own (amendment 2026-12-02).
    const others = db.prepare('select volume, volumes, year from edition where edition_line = ? and isbn != ?').all(placed, edition.isbn) as Pick<EditionRow, 'volume' | 'volumes' | 'year'>[];
    return fitsLine(edition, others.map((row) => ({ volumes: volumesOf(row), year: row.year }))) ? placed : lineKey(prefix, height);
  }

  // One Edition from the facts of every source, best source first. Sources
  // sometimes attach an ISBN to the wrong book (9780000000002 is three
  // different books in SUDOC, Inventaire and Open Library), so only sources
  // whose title matches the best source's title, or its Series title, are
  // merged: BnF may title a Volume by its own name ("Mission start") where
  // Inventaire says "Spy × Family, Tome 2".
  // A source's Volume counts only when that source names the Series of the
  // Edition, or the best source's Series: SUDOC may read "L'abomination de
  // Dunwich, 2" as Volume 2 of a Series of that name, where Inventaire gives
  // Volume 11 of Les chefs-d'oeuvre de Lovecraft (CORE-205).
  // `record`: the BnF Series record the Edition names, which places it in an Edition Line.
  function merge(isbn: string, all: Facts[]): { edition: Edition; record: string | undefined } | undefined {
    const best = all.find((f) => f.title);
    const title = best?.title;
    if (!title) return undefined;
    const seriesTitle = best.series?.title;
    const facts = all.filter((f) => f.title && (sameBook(f.title, title) || (seriesTitle && sameBook(f.title, seriesTitle))));
    const pick = <T>(get: (f: Facts) => T | undefined) => facts.map(get).find((v) => v !== undefined && v !== '');
    const series = seriesFor(facts);
    const work = facts.find((f) => f.work)?.work;
    const ofSeries = new Set([series?.title, best.series?.title].flatMap((each) => (each ? [seriesKey(each)] : [])));
    const named = (f: Facts) => !f.series?.title || ofSeries.has(seriesKey(f.series.title));
    const volumes = pick((f) => (f.volumes?.length && named(f) ? f.volumes : undefined)) ?? [];
    const edition: Edition = {
      isbn,
      title,
      volumeTitle: pick((f) => f.volumeTitle) ?? null,
      authors: pick((f) => (f.authors?.length ? f.authors : undefined)) ?? [],
      publisher: pick((f) => f.publisher) ?? null,
      language: pick((f) => f.language) ?? null,
      format: pick((f) => f.format) ?? null,
      cover: pick((f) => f.cover) ?? null,
      work: { id: work?.id ?? editionWork(isbn), title: work?.title ?? title },
      series,
      volumes,
      volume: volumes[0] ?? null,
      year: pick((f) => f.year) ?? null,
      pages: pick((f) => f.pages) ?? null,
      releaseDay: pick((f) => f.releaseDay),
      sources: facts.map((f) => f.source),
      fetchedAt: now().toISOString(),
    };
    return { edition, record: pick((f) => f.series?.bnfId) };
  }

  // Gives the Edition as stored: its Work may be dropped (shared-works.ts).
  function store(edition: Edition, record: string | undefined, line = lineOf(edition, record)): Edition {
    write(edition, record, line);
    dropSharedWorksOf(edition.isbn);
    return toEdition(editionRow(edition.isbn)!);
  }

  // Stores the Edition with no check of shared Works: a fill checks its
  // Series once, after every Edition it adds. A refetch keeps the release day
  // when the new answer has none, the day the Catalog learned of the Edition
  // and the announcement. Only the watch sets these two (`watched`): a line
  // fill at Series Onboarding stores Volumes out long before, never New.
  function write(edition: Edition, record: string | undefined, line: string | null, watched?: { announced: boolean }): void {
    const series = edition.series && byIdentifier(edition.series.id);
    const old = db.prepare('select release_day, known_at, announced from edition where isbn = ?').get(edition.isbn) as
      | Pick<EditionRow, 'release_day' | 'known_at' | 'announced'>
      | undefined;
    db.prepare(
      `insert or replace into edition (isbn, title, volume_title, authors, publisher, language, format, cover, work_id,
        work_title, series, volume, volumes, edition_line, year, bnf_id, pages, sources, fetched_at, release_day, known_at, announced)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      edition.isbn,
      edition.title,
      edition.volumeTitle,
      JSON.stringify(edition.authors),
      edition.publisher,
      edition.language,
      edition.format,
      edition.cover,
      edition.work.id,
      edition.work.title,
      series?.n ?? null,
      edition.volume,
      JSON.stringify(edition.volumes),
      line,
      edition.year ?? null,
      record ?? null,
      edition.pages ?? null,
      JSON.stringify(edition.sources),
      edition.fetchedAt,
      edition.releaseDay ?? old?.release_day ?? null,
      old ? old.known_at : watched ? today() : null,
      watched ? Number(watched.announced) : (old?.announced ?? null),
    );
    db.prepare('delete from miss where isbn = ?').run(edition.isbn);
  }

  // One Work per Volume number, in the Series where readers see the Edition
  // (shared-works.ts): a Series Correction moves it there.
  function dropSharedWorksOf(isbn: string): void {
    const shown = db.prepare(`select series from ${shownEditions} where isbn = ?`).get(isbn) as { series: number | null } | undefined;
    if (shown?.series != null) dropSharedWorks(db, shown.series);
  }

  // The Work of an Edition that is not stored, with the rule of `store`.
  function ownWork(edition: Edition): Edition {
    const series = edition.series && byIdentifier(edition.series.id);
    return series && losesWork(db, series.n, edition) ? { ...edition, work: { id: editionWork(edition.isbn), title: edition.title } } : edition;
  }

  // A reader's choice (CORE-40) stands for an ISBN the sources still miss: they
  // are asked about it as about an unknown ISBN, once a day.
  // An expired Edition answers at once and is fetched again after the answer:
  // a screen never waits for the source queue to refresh it. With `stored`, a
  // reader's choice answers at once too, and is looked up after the answer.
  async function lookup(isbn: string, { stored = false }: { stored?: boolean } = {}): Promise<Lookup> {
    const row = editionRow(isbn);
    const chosen = row && isReader(toEdition(row));
    if (row && !chosen) {
      if (age(row.fetched_at) >= editionTtlMs(isbn)) refreshLater(isbn);
      return { found: toEdition(row) };
    }
    if (row && stored) {
      refreshLater(isbn, () => lookup(isbn));
      return { found: toEdition(row) };
    }
    const miss = db.prepare('select checked_at from miss where isbn = ?').get(isbn) as { checked_at: string } | undefined;
    if ((!row || chosen) && miss && age(miss.checked_at) < missTtlMs) return row ? { found: toEdition(row) } : { notFound: true };

    const { facts, failed } = await fetchFacts(options.fetch, isbn);
    if (failed && row) return { found: toEdition(row) };
    const merged = merge(isbn, facts);
    if (!merged) {
      if (failed) return { unavailable: true };
      db.prepare('insert or replace into miss (isbn, checked_at) values (?, ?)').run(isbn, now().toISOString());
      return row ? { found: toEdition(row) } : { notFound: true };
    }
    // An answer missing a source is not stored: the next lookup asks again.
    return { found: failed ? ownWork(merged.edition) : store(merged.edition, merged.record) };
  }

  // One refresh at a time per ISBN. A source that fails, or no longer knows
  // the ISBN, keeps the stored row; nothing is logged.
  const refreshing = new Set<string>();

  function refreshLater(isbn: string, run: (isbn: string) => Promise<unknown> = refresh): void {
    if (refreshing.has(isbn)) return;
    refreshing.add(isbn);
    setTimeout(() => {
      run(isbn)
        .catch(() => undefined)
        .finally(() => refreshing.delete(isbn));
    }, 0);
  }

  async function refresh(isbn: string): Promise<void> {
    const { facts, failed } = await fetchFacts(options.fetch, isbn, { quiet: true });
    const merged = failed ? undefined : merge(isbn, facts);
    if (merged) store(merged.edition, merged.record);
  }

  // Adds the Volumes BnF lists for the Edition Line of `anchor` (CORE-31). A
  // BnF search by Series title and publisher also finds other books (One Piece
  // Color Walk, magazines, quiz books): an Edition counts when it has a Volume
  // number, the Series title, the publisher (under either name, amendment
  // 2026-11-13), the language and the book size of the line (ADR 0010,
  // amendment 2026-11-12). The BnF Series record of the
  // line counts only when the anchor or the Edition is an omnibus: One Piece's
  // single Volumes name four records. Records that overlap are separate
  // Edition Lines (amendment 2026-11-14): the fill fills every line of the
  // key, not only the anchor's, and may move the anchor. One Edition per
  // Volume or omnibus range ("1-2" next to Volumes 1 and 2) in each line (see
  // `better` below). Like a lookup, nothing is stored when a source fails, so
  // Work identifiers stay the ones a lookup gives.
  // Calls at the same time for one Edition Line share one fill. False when a
  // source failed, now or in the rest after a failed fill.
  const filling = new Map<string, Promise<boolean>>();
  const failedAt = new Map<string, string>();

  function fillOnce(anchor: Edition & { series: Series }, line: string): Promise<boolean> {
    const running = filling.get(line) ?? fill(anchor, line).finally(() => filling.delete(line));
    filling.set(line, running);
    return running;
  }

  async function fill(anchor: Edition & { series: Series }, line: string): Promise<boolean> {
    const filled = db.prepare('select filled_at from line_fill where edition_line = ?').get(line) as { filled_at: string } | undefined;
    if ((filled && age(filled.filled_at) < fillTtlMs) || !anchor.publisher) return true;
    const failed = failedAt.get(line);
    if (failed && age(failed) < fillRetryMs) return false;
    const fail = (error: unknown) => {
      failedAt.set(line, now().toISOString());
      console.warn('Catalog source failed:', error instanceof Error ? error.message : error);
      return false;
    };
    let listed: Listed[];
    try {
      // A name of several words may be a joint imprint whose later Volumes name one of them.
      const words = publisherWords(anchor.publisher);
      listed = await bnfSearchEverySpelling(options.fetch, anchor.series.title, words.length > 1 ? words : anchor.publisher);
    } catch (error) {
      return fail(error);
    }
    const height = lineHeight(line);
    const inSeries = listed.filter(
      ({ facts }) =>
        facts.volumes?.length &&
        seriesKey(facts.series?.title ?? '') === seriesKey(anchor.series.title) &&
        samePublisher(facts.publisher ?? '', anchor.publisher ?? '') &&
        facts.language === anchor.language &&
        sameSize(bookHeight(facts.format), height),
    );
    // The BnF Series record counts for omnibus Editions: an Edition of the
    // other kind than the anchor (omnibus or single Volume) with a record is
    // in another Edition Line (amendment 2026-11-12).
    const omnibus = (volumes: number[] | undefined) => (volumes?.length ?? 0) > 1;
    const recordOf = (each: Listed) => each.facts.series?.bnfId;
    const ofKind = inSeries.filter((each) => !recordOf(each) || omnibus(each.facts.volumes) === omnibus(anchor.volumes));
    // The anchor's line, once another Series row of this Series is linked to its own.
    const at = linkSeriesOfLine(anchor, new Set(inSeries.flatMap((each) => recordOf(each) ?? []))) ? (shownLineAt(anchor.isbn) ?? line) : line;

    // Overlapping records are separate Edition Lines (amendment 2026-11-14):
    // every Edition of this key moves to the line of its record's group.
    // Editions with no record join the first group; an Edition not listed
    // keeps a line that is still a group's, else joins the first. An Edition
    // of the other kind with a record is in a line of the other kind's groups:
    // it keeps it, unless it shares the anchor's line, which this fill keys
    // again; then it goes where an Edition with no record goes.
    const groups = recordGroups(ofKind.map((each) => ({ record: recordOf(each), volumes: each.facts.volumes! })));
    const firstGroup = groups.values().next().value;
    const groupIds = new Set(groups.values());
    const prefix = at.split('|').slice(0, 3).join('|');
    const series = prefix.slice(0, prefix.indexOf('|') + 1);
    // The source data only: a Series Correction lies over it whatever the fill does.
    type KeyRow = Pick<EditionRow, 'isbn' | 'edition_line' | 'bnf_id' | 'volume' | 'volumes' | 'year'>;
    const ofKey = (db.prepare('select isbn, edition_line, bnf_id, volume, volumes, year from edition where substr(edition_line, 1, ?) = ?').all(series.length, series) as KeyRow[]).filter(
      (row) => samePrefix(row.edition_line!, prefix) && lineHeight(row.edition_line!) === height,
    );
    // A group keeps the key it has already, under either name of the publisher.
    const keyOf = new Map<string, string>();
    for (const { edition_line } of ofKey) {
      const record = lineRecord(edition_line!);
      if (record && groupIds.has(record) && !keyOf.has(record)) keyOf.set(record, edition_line!);
    }
    const lineFor = (record: string | undefined) => {
      const group = (record && groups.get(record)) || firstGroup;
      return group ? (keyOf.get(group) ?? lineKey(prefix, height, group)) : at;
    };
    const byIsbn = new Map(ofKind.map((each) => [each.isbn, each]));
    // An Edition BnF does not list and with no record (SUDOC only) joins the
    // first group only when it fits it, else a line of its own (amendment 2026-12-02).
    const firstGroupEditions = ofKind.flatMap((each) => (recordOf(each) && groups.get(recordOf(each)!) === firstGroup ? [{ volumes: each.facts.volumes!, year: each.year }] : []));
    const movedTo = (row: KeyRow, found: Listed | undefined, record: string | undefined) => {
      if (!found && !record) return fitsLine({ volumes: volumesOf(row), year: row.year }, firstGroupEditions) ? lineFor(undefined) : lineKey(prefix, height);
      const otherKind = !found && record && omnibus(volumesOf(row)) !== omnibus(anchor.volumes);
      if (otherKind) return row.edition_line === at ? lineFor(undefined) : row.edition_line!;
      const current = lineRecord(row.edition_line!);
      return found || (record && groups.has(record)) || !current || !groupIds.has(current) ? lineFor(record) : row.edition_line!;
    };
    const move = () => {
      for (const row of ofKey) {
        const found = byIsbn.get(row.isbn);
        const record = found ? recordOf(found) : (row.bnf_id ?? undefined);
        db.prepare('update edition set edition_line = ?, year = coalesce(?, year), bnf_id = coalesce(?, bnf_id) where isbn = ?').run(
          movedTo(row, found, record),
          found?.year ?? null,
          record ?? null,
          row.isbn,
        );
      }
    };

    // One Edition per Volume or omnibus range ("1-2" next to Volumes 1 and 2)
    // in each line: one in the largest record; in one record, the printing
    // nearest its median year (34338439 holds the 1994 and 2005 printings of
    // Volume 8); with no record, the latest printing.
    const counts = new Map<string, number>();
    const years = new Map<string, number[]>();
    for (const each of ofKind) {
      const record = recordOf(each);
      if (!record) continue;
      counts.set(record, (counts.get(record) ?? 0) + 1);
      if (each.year !== undefined) years.set(record, [...(years.get(record) ?? []), each.year]);
    }
    const size = (each: Listed) => counts.get(recordOf(each) ?? '') ?? 0;
    const fromMedian = (each: Listed) => {
      const record = recordOf(each);
      return record && each.year !== undefined ? Math.abs(each.year - median(years.get(record)!)) : Infinity;
    };
    const better = (a: Listed, b: Listed) =>
      size(a) !== size(b) ? size(a) > size(b) : recordOf(a) && fromMedian(a) !== fromMedian(b) ? fromMedian(a) < fromMedian(b) : (a.year ?? 0) > (b.year ?? 0);
    const picked = new Map<string, Map<string, Listed>>();
    for (const each of ofKind) {
      const target = lineFor(recordOf(each));
      const volumes = picked.get(target) ?? new Map<string, Listed>();
      picked.set(target, volumes);
      const volume = String(each.facts.volumes);
      const kept = volumes.get(volume);
      if (!kept || better(each, kept)) volumes.set(volume, each);
    }

    // One the Catalog has already wins, unless it is a printing of the same
    // record that the median year leaves out: then both stay. A Volume a
    // reader moved in counts; one moved out does not.
    // The Editions move first; nothing is stored before Inventaire answers, so
    // the moves are undone, then made again with the new Editions.
    const added = undone(() => {
      move();
      const added: { each: Listed; target: string }[] = [];
      for (const [target, volumes] of picked) {
        const stored = db.prepare(`select isbn, volume, volumes, bnf_id from ${shownEditions} where edition_line = ?`).all(target) as {
          isbn: string;
          volume: number | null;
          volumes: string | null;
          bnf_id: string | null;
        }[];
        for (const [volume, each] of volumes) {
          const claims = stored.filter(
            (row) =>
              String(volumesOf(row)) === volume &&
              !(byIsbn.has(row.isbn) && recordOf(each) && row.bnf_id === recordOf(each)),
          );
          if (!stored.some(({ isbn }) => isbn === each.isbn) && claims.length === 0) added.push({ each, target });
        }
      }
      return added;
    });
    let fromInventaire: Map<string, Facts>;
    try {
      fromInventaire = await inventaireEditions(options.fetch, added.map(({ each }) => each.isbn));
    } catch (error) {
      return fail(error);
    }
    // Merging finds or makes the Series, in a transaction of its own.
    const merged = added.map(({ each, target }) => ({
      target,
      found: merge(each.isbn, [each.facts, ...(fromInventaire.get(each.isbn) ? [fromInventaire.get(each.isbn)!] : [])]),
    }));
    inTransaction(db, () => {
      move();
      let skipped = 0;
      for (const { target, found } of merged) {
        // The Series this Catalog gives it must be the line's; the size was checked above.
        const editionPrefix = found && prefixOf(found.edition);
        if (found && editionPrefix && samePrefix(target, editionPrefix)) write(found.edition, found.record, target);
        else skipped += 1;
      }
      if (skipped > 0) console.warn(`Catalog fill of ${at} left out ${skipped} of ${merged.length} Editions: another Series, or no Series.`);
      dropSharedWorks(db, Number(series.slice(0, -1)));
      for (const each of new Set([at, ...picked.keys()]))
        db.prepare('insert or replace into line_fill (edition_line, filled_at) values (?, ?)').run(each, now().toISOString());
    });
    failedAt.delete(line);
    return true;
  }

  // One Series under two Series rows: Inventaire gives One Piece 56 the
  // Series wd:Q673 and Volume 1 wd:Q28667972, two shared identifiers, so the
  // Catalog keeps two Series (seriesFor), and the Volumes BnF lists for the
  // line of Volume 1 went to the other one. When BnF lists, in the anchor's
  // Edition Line (same Series title, publisher, language and size), a Volume
  // under the BnF Series record of another Series of that title, both are one
  // Series: they are linked as `link` does (ADR 0010, amendment 2026-11-27).
  // True when a Series was linked: the anchor's line may have moved.
  function linkSeriesOfLine(anchor: Edition & { series: Series }, records: Set<string>): boolean {
    const own = byIdentifier(anchor.series.id);
    if (!own) return false;
    const others = seriesRows('series.n in (select series from series_title where title_key = ?)', seriesKey(anchor.series.title)).filter(
      (row) => row.n !== own.n && row.bnf_id !== null && records.has(row.bnf_id),
    );
    if (others.length === 0) return false;
    inTransaction(db, () => others.reduce((kept, row) => mergeSeries(seriesRow('series.n = ?', kept)!, row), own.n));
    return true;
  }

  // A record of the watch may join a Series only when this Catalog has an
  // Edition Line of it for the record's publisher and language: by its BnF
  // Series record, else by its title, as `seriesFor` finds a Series. Read
  // only: `merge` would make a Series for an unknown one.
  function inKnownSeries(facts: Facts): boolean {
    const bnfId = facts.series?.bnfId;
    const title = facts.series?.title;
    const candidates = [
      ...(bnfId ? seriesRows('series.bnf_id = ?', bnfId) : []),
      ...(title ? seriesRows('series.n in (select series from series_title where title_key = ?)', seriesKey(title)) : []),
    ];
    return candidates.some(({ n }) => {
      const prefix = linePrefix(n, { publisher: facts.publisher ?? null, language: facts.language ?? null });
      const lines = db.prepare('select distinct edition_line as line from edition where series = ? and edition_line is not null').all(n) as { line: string }[];
      return lines.some(({ line }) => samePrefix(line, prefix));
    });
  }

  async function watched(listed: Listed[]): Promise<Edition[]> {
    const stored = (isbn: string) => db.prepare('select 1 from edition where isbn = ?').get(isbn) !== undefined;
    const known = listed.filter(({ isbn }) => stored(isbn));
    // The rule of the line fill: a Volume number, in a Series this Catalog knows.
    const added = listed.filter(({ isbn, facts }) => !stored(isbn) && facts.volumes?.length && inKnownSeries(facts));
    const fromInventaire = await inventaireEditions(options.fetch, added.map(({ isbn }) => isbn));
    // Merging finds the Series, in a transaction of its own.
    const merged = added.flatMap(({ isbn, facts }) => {
      const found = merge(isbn, [facts, ...(fromInventaire.get(isbn) ? [fromInventaire.get(isbn)!] : [])]);
      return found ? [{ ...found, announced: facts.announcement === true }] : [];
    });
    const changed: string[] = [];
    inTransaction(db, () => {
      // A legal-deposit record ends an announcement; a release day stays once known.
      for (const { isbn, facts } of known) {
        db.prepare(
          'update edition set release_day = coalesce(?, release_day), announced = iif(?, coalesce(announced, 1), 0) where isbn = ?',
        ).run(facts.releaseDay ?? null, Number(facts.announcement === true), isbn);
        changed.push(isbn);
      }
      // Into an Edition Line that holds Editions already: the watch makes none.
      const series = new Set<number>();
      for (const { edition, record, announced } of merged) {
        const line = lineOf(edition, record);
        if (!line || !db.prepare('select 1 from edition where edition_line = ?').get(line)) continue;
        write(edition, record, line, { announced });
        series.add(Number(line.slice(0, line.indexOf('|'))));
        changed.push(edition.isbn);
      }
      for (const n of series) dropSharedWorks(db, n);
    });
    return changed.flatMap((isbn) => {
      const row = editionRow(isbn);
      return row ? [toEdition(row)] : [];
    });
  }

  // What `run` gives, with every change it made to the Catalog file undone.
  function undone<T>(run: () => T): T {
    db.exec('savepoint undone');
    try {
      return run();
    } finally {
      db.exec('rollback to undone');
      db.exec('release undone');
    }
  }

  // A missing or unusable picture is not remembered: the next request asks again.
  async function cover(isbn: string): Promise<CoverLookup> {
    const result = await lookup(isbn);
    if (!('found' in result)) return result;
    const url = result.found.cover;
    if (!url || !isCoverUrl(url)) return { notFound: true };
    // A BnF cover is kept by the background check only: this request never asks the BnF.
    if (result.found.coverSource) {
      const kept = db.prepare('select type, bytes from bnf_cover where isbn = ? and bytes is not null').get(isbn) as Cover | undefined;
      return kept ? { found: kept } : { notFound: true };
    }
    // Kept for this URL only: a refreshed Edition with another cover fetches it.
    const kept = db.prepare('select type, bytes from cover where isbn = ? and url = ?').get(isbn, url) as Cover | undefined;
    if (kept) return { found: kept };
    // Open Library covers redirect to archive.org hosts: no check after a redirect here.
    const fetched = await picture(url, coverTypes, () => true);
    if ('found' in fetched) db.prepare('insert or replace into cover (isbn, url, type, bytes) values (?, ?, ?, ?)').run(isbn, url, fetched.found.type, fetched.found.bytes);
    return fetched;
  }

  // The URL comes from the stored Series, never from the request (sources.ts, logoUrl).
  async function logo(isbn: string): Promise<CoverLookup> {
    const result = await lookup(isbn);
    if (!('found' in result)) return result;
    const file = result.found.series && byIdentifier(result.found.series.id)?.logo;
    const url = file ? logoUrl(file) : undefined;
    if (!url) return { notFound: true };
    const kept = db.prepare('select bytes from series_logo where url = ?').get(url) as Pick<Cover, 'bytes'> | undefined;
    if (kept) return { found: { type: 'image/png', bytes: kept.bytes } };
    const fetched = await picture(url, ['image/png'], isLogoUrl);
    if ('found' in fetched) db.prepare('insert or replace into series_logo (url, bytes) values (?, ?)').run(url, fetched.found.bytes);
    return fetched;
  }

  // A picture of one of `types`, at most `maxCoverBytes`, from a URL `allowed`
  // also after a redirect.
  async function picture(url: string, types: string[], allowed: (url: string) => boolean): Promise<CoverLookup> {
    let found: Cover;
    try {
      const response = await options.fetch(url);
      if (response.status === 404) return { notFound: true };
      if (!response.ok) return { unavailable: true };
      if (response.url && !allowed(response.url)) return { notFound: true };
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
      if (!types.includes(type)) return { notFound: true };
      const bytes = await readAtMost(response, maxCoverBytes);
      if (!bytes) return { notFound: true };
      found = { type, bytes };
    } catch {
      return { unavailable: true };
    }
    return { found };
  }

  async function checkBnfCover(): Promise<'checked' | 'idle' | 'failed'> {
    if (!options.shrinkCover) return 'idle';
    // Inventaire covers come first. The newest Editions first: a book a reader
    // just scanned waits behind no old one.
    const next = db
      .prepare(
        `select edition.isbn from edition left join bnf_cover on bnf_cover.isbn = edition.isbn
          where (edition.cover is null or edition.cover not like 'https://inventaire.io/%')
            and (bnf_cover.isbn is null or (bnf_cover.bytes is null and bnf_cover.checked_at < ?))
          order by bnf_cover.isbn is not null, edition.fetched_at desc limit 1`,
      )
      .get(new Date(now().getTime() - bnfMissTtlMs).toISOString()) as { isbn: string } | undefined;
    if (!next) return 'idle';
    const isbn = next.isbn;
    const url = sourceUrls.bnfCover(isbn);
    let found: Cover | undefined;
    try {
      const response = await options.fetch(url);
      if (response.status !== 404 && response.status !== 500 && !response.ok) return 'failed';
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
      const allowed = response.ok && (!response.url || isCoverUrl(response.url)) && coverTypes.includes(type);
      const bytes = allowed ? await readAtMost(response, maxCoverBytes) : undefined;
      if (!allowed) await response.body?.cancel();
      found = bytes && (await options.shrinkCover(bytes));
    } catch {
      return 'failed';
    }
    db.prepare('insert or replace into bnf_cover (isbn, checked_at, type, bytes) values (?, ?, ?, ?)').run(
      isbn,
      now().toISOString(),
      found?.type ?? null,
      found?.bytes ?? null,
    );
    return 'checked';
  }

  async function search(title: string, publisher?: string): Promise<SearchFound | { unavailable: true }> {
    let listed: Listed[];
    try {
      ({ listed } = await bnfSearch(options.fetch, title, publisher, 50));
    } catch (error) {
      console.warn('Catalog source failed:', error instanceof Error ? error.message : error);
      return { unavailable: true };
    }
    const lines = new Map<string, { line: LineFound; best: Listed }>();
    const works: WorkFound[] = [];
    for (const each of listed) {
      const { facts, isbn, year } = each;
      const series = facts.series?.title;
      if (series && facts.volumes?.length) {
        const id = [series, facts.publisher ?? '', facts.language ?? ''].map(key).join('|');
        const kept = lines.get(id);
        if (!kept) {
          lines.set(id, {
            line: { anchor: isbn, series, publisher: facts.publisher ?? null, language: facts.language ?? null, volumes: [...facts.volumes] },
            best: each,
          });
          continue;
        }
        for (const volume of facts.volumes) if (!kept.line.volumes.includes(volume)) kept.line.volumes.push(volume);
        // The anchor is the last Volume, its latest printing.
        const [v, w] = [facts.volumes.at(-1)!, kept.best.facts.volumes!.at(-1)!];
        if (v > w || (v === w && (year ?? 0) > (kept.best.year ?? 0))) {
          kept.best = each;
          kept.line.anchor = isbn;
        }
      } else if (facts.title) {
        works.push({ anchor: isbn, title: facts.title, authors: facts.authors ?? [], publisher: facts.publisher ?? null, year: year ?? null });
      }
    }
    return {
      lines: [...lines.values()].slice(0, maxFound).map(({ line }) => ({ ...line, volumes: line.volumes.sort((a, b) => a - b) })),
      works: works.slice(0, maxFound),
    };
  }

  // A Search call stores its source answers only when every source answered.
  async function searched<T>(ask: (fetch: SourceFetch) => Promise<T>): Promise<T | { unavailable: true }> {
    const cache = answerCache(db, options.fetch, now);
    try {
      const found = await ask(cache.fetch);
      cache.keep();
      return found;
    } catch (error) {
      console.warn('Catalog source failed:', error instanceof Error ? error.message : error);
      return { unavailable: true };
    }
  }

  async function choose(isbn: string, choice: Choice): Promise<Chosen> {
    const known = await lookup(isbn);
    if ('unavailable' in known) return known;
    if ('found' in known && !isReader(known.found)) return { known: known.found };
    const anchored = await lookup(choice.anchor);
    if ('unavailable' in anchored) return anchored;
    if (!('found' in anchored)) return { badAnchor: 'unknown' };
    const anchor = anchored.found;
    if (choice.volume !== null && !anchor.series) return { badAnchor: 'no-series' };
    // A Work from another Edition only when sources share it (ADR 0010): an
    // `isbn:` Work is that other Edition's own.
    if (choice.volume === null && anchor.work.id === editionWork(anchor.isbn)) return { badAnchor: 'no-shared-work' };
    const edition: Edition = {
      isbn,
      title: choice.title,
      volumeTitle: null,
      authors: choice.authors.length ? choice.authors : anchor.authors,
      publisher: anchor.publisher,
      language: anchor.language,
      format: null,
      cover: null,
      work: choice.volume === null ? anchor.work : { id: editionWork(isbn), title: choice.title },
      series: choice.volume === null ? null : anchor.series,
      volumes: choice.volume === null ? [] : [choice.volume],
      volume: choice.volume,
      sources: ['reader'],
      fetchedAt: now().toISOString(),
    };
    // A chosen Volume joins the Edition Line of its anchor, whatever its size.
    store(edition, undefined, edition.series ? (shownLineAt(anchor.isbn) ?? lineOf(edition, undefined)) : null);
    // The sources are asked again a day later (lookup).
    db.prepare('insert or replace into miss (isbn, checked_at) values (?, ?)').run(isbn, edition.fetchedAt);
    return { found: edition };
  }

  type Target = { anchor: string; series: null; line: null } | { anchor: null; series: number; line: string };

  async function correct(isbn: string, correction: Correction, account: string): Promise<Corrected> {
    const known = await lookup(isbn);
    if (!('found' in known)) return known;
    // A source was down and the answer is not stored: nothing to lay the Correction over yet.
    if (!editionRow(isbn)) return { unavailable: true };
    let target: Target | undefined;
    if ('anchor' in correction) {
      const anchor = editionRow(correction.anchor);
      if (!anchor) return { badAnchor: 'unknown' };
      if (!anchor.series_id || !anchor.edition_line) return { badAnchor: 'no-series' };
      // An anchor a reader corrected is where its own Correction puts it.
      const its = db.prepare('select anchor, series, edition_line as line from series_correction where isbn = ?').get(anchor.isbn) as Target | undefined;
      target = its ?? { anchor: anchor.isbn, series: null, line: null };
    }
    inTransaction(db, () => {
      if ('newSeries' in correction) {
        const { title, height } = correction.newSeries;
        const id = mint();
        const n = Number(db.prepare('insert into series (id, title) values (?, ?)').run(id, title).lastInsertRowid);
        db.prepare('insert into series_link (id, series) values (?, ?)').run(id, n);
        addTitleKey(n, title);
        // Its first Edition Line.
        target = { anchor: null, series: n, line: lineKey(linePrefix(n, correction.newSeries), height ?? undefined) };
      }
      db.prepare(
        `insert or replace into series_correction (isbn, anchor, series, edition_line, volume, account, created_at)
          values (?, ?, ?, ?, ?, ?, ?)`,
      ).run(isbn, target!.anchor, target!.series, target!.line, correction.volume, account, now().toISOString());
      dropSharedWorksOf(isbn);
    });
    return { found: toEdition(editionRow(isbn)!) };
  }

  // Undefined for a Correction with no author (CORE-131).
  function correctionAccount(isbn: string): string | undefined {
    const row = db.prepare('select account from series_correction where isbn = ?').get(isbn) as { account: string | null } | undefined;
    return row?.account ?? undefined;
  }

  const reports = createReleaseReports(db, now);
  const sends = createCorrectionSends(db, now);

  function forgetAuthor(account: string) {
    db.prepare('update series_correction set account = null where account = ?').run(account);
    reports.forget(account);
  }

  function correctionCounts(since: Date) {
    const rows = db
      .prepare('select account, count(*) as total, sum(created_at >= ?) as recent from series_correction where account is not null group by account')
      .all(since.toISOString()) as { account: string; total: number; recent: number }[];
    return new Map(rows.map(({ account, total, recent }) => [account, { total, recent }]));
  }

  function uncorrect(isbn: string): Edition | undefined {
    inTransaction(db, () => {
      db.prepare('delete from series_correction where isbn = ?').run(isbn);
      dropSharedWorksOf(isbn);
    });
    const row = editionRow(isbn);
    return row && toEdition(row);
  }

  // Every Edition Line of Series `n`, the earliest first.
  function linesOf(n: number): LineSummary[] {
    const rows = db
      .prepare(`${selectEdition} where edition.series = ? and edition.edition_line is not null order by edition.volume is null, edition.volume, edition.isbn`)
      .all(n) as EditionRow[];
    const lines = new Map<string, EditionRow[]>();
    for (const row of rows) lines.set(row.edition_line!, [...(lines.get(row.edition_line!) ?? []), row]);
    return [...lines.values()]
      .map((each): LineSummary => ({ anchor: each[0].isbn, ...lineName(each) }))
      .sort((a, b) => (a.first ?? Infinity) - (b.first ?? Infinity) || (a.anchor < b.anchor ? -1 : 1));
  }

  // A title that is the words searched comes first. A Series with no Edition
  // Line is left out: no Edition can join it.
  function findSeries(text: string): SeriesFound[] {
    const wanted = seriesKey(text);
    if (!wanted) return [];
    const rows = db
      .prepare(
        `${selectSeries} where series.n in (select series from series_title where instr(title_key, ?) > 0)
          order by exists (select 1 from series_title t where t.series = series.n and t.title_key = ?) desc, series.n limit ?`,
      )
      .all(wanted, wanted, maxFound) as SeriesRow[];
    return rows.map((row) => ({ series: toSeries(row), lines: linesOf(row.n) })).filter(({ lines }) => lines.length > 0);
  }

  return {
    lookup,
    stored: (isbn) => {
      const row = editionRow(isbn);
      return row && toEdition(row);
    },
    cover,
    logo,
    checkBnfCover,
    watched,
    search,
    find: async (words, language) => {
      const found = await searched((fetch) => find(fetch, words, language));
      if ('unavailable' in found) return found;
      // A Series row answers to every identifier this Catalog knows for it.
      const sameAs = (id: string) => {
        const row = byIdentifier(id);
        return row ? [row.id, ...toSeries(row).sameAs].filter((each) => each !== id) : [];
      };
      return { ...found, series: found.series.map((row) => ({ ...row, sameAs: sameAs(row.id) })) };
    },
    editions: (work, asked, words) => searched((fetch) => workEditions(fetch, work, asked, words)),
    authorWorks: (author, page) => searched((fetch) => authorWorks(fetch, author, page)),
    seriesVolumes: (series, language) => searched(async (fetch) => ({ volumes: await seriesVolumes(fetch, series, language) })),
    choose,
    correct,
    uncorrect,
    sends,
    correctionAccount,
    forgetAuthor,
    reports,
    correctionCounts,
    findSeries,
    link,
    series: (id) => {
      const row = byIdentifier(id);
      return row && toSeries(row);
    },
    async volumes(edition, { fill }) {
      const line = shownLineAt(edition.isbn);
      if (!line || !edition.series) return { volumes: [edition], fillFailed: false };
      const filled = !fill || (await fillOnce({ ...edition, series: edition.series }, line));
      // The fill may move the anchor to the line of its BnF Series record.
      const rows = db
        .prepare(`${selectEdition} where edition.edition_line = ? order by edition.volume is null, edition.volume, edition.isbn`)
        .all(shownLineAt(edition.isbn) ?? line) as EditionRow[];
      return { volumes: rows.map(toEdition), fillFailed: !filled };
    },
    lines(edition) {
      const series = edition.series && byIdentifier(edition.series.id);
      return series ? linesOf(series.n) : [];
    },
    close: () => db.close(),
  };
}

// The Volumes of a stored Edition: `volumes` for an omnibus, else its one Volume, if any.
const volumesOf = (row: Pick<EditionRow, 'volume' | 'volumes'>): number[] =>
  row.volumes ? (JSON.parse(row.volumes) as number[]) : row.volume === null ? [] : [row.volume];

function toEdition(row: EditionRow): Edition {
  return {
    isbn: row.isbn,
    title: row.title,
    volumeTitle: row.volume_title,
    authors: JSON.parse(row.authors) as string[],
    publisher: row.publisher,
    language: row.language,
    format: row.format,
    // Inventaire, then the BnF, then Open Library (ATO-248).
    ...(row.bnf_cover_at && !isInventaireCover(row.cover)
      ? { cover: sourceUrls.bnfCover(row.isbn), coverSource: { source: 'BnF' as const, day: row.bnf_cover_at.slice(0, 10) } }
      : { cover: row.cover }),
    work: { id: row.work_id, title: row.work_title },
    series:
      row.series_id && row.series_title
        ? toSeries({ id: row.series_id, title: row.series_title, logo: row.series_logo, same_as: row.same_as ?? '[]' })
        : null,
    volumes: volumesOf(row),
    volume: row.volume,
    year: row.year,
    pages: row.pages,
    ...(row.release_day ? { releaseDay: row.release_day } : {}),
    ...(row.known_at ? { knownAt: row.known_at } : {}),
    ...(row.announced ? { announced: true as const } : {}),
    sources: JSON.parse(row.sources) as EditionSource[],
    fetchedAt: row.fetched_at,
    ...(row.corrected ? { corrected: true as const } : {}),
  };
}

const isReader = (edition: Pick<Edition, 'sources'>) => edition.sources.includes('reader');

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// BnF files one Series under several spellings: SUDOC's "Dragonball" finds
// BnF's Series records titled "Dragon Ball", and only "Dragon Ball" finds the
// 18 cm Volumes. Each title of the first answer that differs from `title` only
// by spaces is searched once more, with no further round (CORE-70). An ISBN
// both answers list is harmless: the fill keeps one Edition per Volume.
// One listing per ISBN: of two records of one ISBN, the one with the most
// pages, as for a lookup (unimarc.ts, recordFor).
async function bnfSearchEverySpelling(fetch: SourceFetch, title: string, publisher: Publisher): Promise<Listed[]> {
  const first = await bnfSearch(fetch, title, publisher);
  const spellings = new Map<string, string>();
  for (const each of first.titles)
    if (seriesKey(each) === seriesKey(title) && key(each) !== key(title)) spellings.set(key(each), each);
  const listed = first.listed;
  for (const spelling of spellings.values()) listed.push(...(await bnfSearch(fetch, spelling, publisher)).listed);
  const byIsbn = new Map<string, Listed>();
  for (const each of listed) {
    const kept = byIsbn.get(each.isbn);
    if (!kept || (each.facts.pages ?? 0) > (kept.facts.pages ?? 0)) byIsbn.set(each.isbn, each);
  }
  return [...byIsbn.values()];
}

// Two titles name the same book when every word of the shorter one is in the
// longer one: "One Piece" and "One Piece 56", "Spy x family" and "Spy x Family - Tome 16".
function sameBook(a: string, b: string): boolean {
  const [shorter, longer] = [key(a).split(' '), key(b).split(' ')].sort((x, y) => x.length - y.length);
  return shorter.every((word) => longer.includes(word));
}

const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function ulid(time: Date): string {
  let ms = time.getTime();
  let stamp = '';
  for (let i = 0; i < 10; i++, ms = Math.floor(ms / 32)) stamp = crockford[ms % 32] + stamp;
  const random = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => crockford[byte % 32]).join('');
  return stamp + random;
}
