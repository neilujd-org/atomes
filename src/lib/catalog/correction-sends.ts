// The Series Corrections of the admin panel and what an Admin did with each
// (ATO-202, ADR 0017 amendment 2026-12-22): sent to Inventaire, dismissed,
// done by hand on Wikidata, or failed. A state holds for the Series, Edition
// Line and Volume number the Correction gave when the Admin acted: a changed
// Correction shows again as not sent. A sent one that "Back to the sources"
// removed stays listed: the edit is still on Inventaire. No row names the
// Account that made the Correction.
import type { DatabaseSync } from 'node:sqlite';
import type { Edit } from './inventaire-change.ts';
import { lineName, type LineName } from './lines.ts';
import { shownEditions } from './shown.ts';

export type SendState = 'sent' | 'dismissed' | 'done' | 'failed';
export type RowState = 'not-sent' | SendState | 'removed';

// Where an Edition is: its Series, Edition Line and Volume number.
export interface Place {
  series: { id: string; title: string } | null;
  line: LineName | null;
  volume: number | null;
}

export interface Send {
  state: SendState;
  at: string;
  // The Work on Inventaire or Wikidata the Admin changed.
  uri: string | null;
  // failed: a code, never a text from Inventaire.
  reason: string | null;
  written: Edit[];
}

export interface CorrectionRow {
  isbn: string;
  title: string;
  // When the Correction was made; a removed one has none.
  at: string | null;
  before: Place;
  after: Place | null;
  state: RowState;
  send?: Send;
  // A send of an earlier version of the Correction.
  earlier?: { at: string; uri: string | null };
}

export interface CorrectionSends {
  list(): CorrectionRow[];
  // For the Correction as it is now.
  // Where the Correction puts the Edition now: take it before an await, and give it to `record`.
  spot(isbn: string): Spot | undefined;
  // `spot`: the one the Admin saw in the preview; by default, the one shown now.
  record(isbn: string, send: { state: SendState; uri?: string | null; reason?: string | null; written?: Edit[] }, spot?: Spot): void;
  seriesUri(series: string): string | undefined;
  rememberSeries(series: string, uri: string): void;
}

export type Spot = { series: number | null; edition_line: string | null; volume: number | null };
type Joined = {
  isbn: string;
  title: string;
  created_at: string | null;
  // The source values, then the shown ones.
  src_series: number | null;
  src_line: string | null;
  src_volume: number | null;
  series: number | null;
  edition_line: string | null;
  volume: number | null;
  state: SendState | null;
  sent_series: number | null;
  sent_line: string | null;
  sent_volume: number | null;
  sent_at: string | null;
  uri: string | null;
  reason: string | null;
  written: string | null;
};

export function createCorrectionSends(db: DatabaseSync, now: () => Date): CorrectionSends {
  const seriesOf = db.prepare('select id, title from series where n = ?');
  const lineOf = db.prepare(`select publisher, year from ${shownEditions} where series = ? and edition_line = ?`);

  function place(series: number | null, line: string | null, volume: number | null): Place {
    const found = series === null ? undefined : (seriesOf.get(series) as { id: string; title: string } | undefined);
    const editions = series !== null && line !== null ? (lineOf.all(series, line) as { publisher: string | null; year: number | null }[]) : [];
    return { series: found ? { id: found.id, title: found.title } : null, line: editions.length ? lineName(editions) : null, volume };
  }

  const same = (a: Spot, b: Spot) => a.series === b.series && a.edition_line === b.edition_line && a.volume === b.volume;

  function list(): CorrectionRow[] {
    const rows = db
      .prepare(
        `select e.isbn, e.title, c.created_at, e.series as src_series, e.edition_line as src_line, e.volume as src_volume,
            s.series, s.edition_line, s.volume,
            d.state, d.series as sent_series, d.edition_line as sent_line, d.volume as sent_volume, d.at as sent_at, d.uri, d.reason, d.written
          from edition e
            left join series_correction c on c.isbn = e.isbn
            left join ${shownEditions} s on s.isbn = e.isbn and c.isbn is not null
            left join correction_send d on d.isbn = e.isbn
          where c.isbn is not null or d.state in ('sent', 'done')
          order by coalesce(c.created_at, d.at) desc, e.isbn`,
      )
      .all() as Joined[];
    return rows.map((row): CorrectionRow => {
      const before = place(row.src_series, row.src_line, row.src_volume);
      const send: Send | undefined = row.state
        ? { state: row.state, at: row.sent_at!, uri: row.uri, reason: row.reason, written: JSON.parse(row.written ?? '[]') as Edit[] }
        : undefined;
      const base = { isbn: row.isbn, title: row.title, at: row.created_at, before };
      if (row.created_at === null) return { ...base, after: null, state: 'removed', send };
      const after = place(row.series, row.edition_line, row.volume);
      if (!send) return { ...base, after, state: 'not-sent' };
      if (same(row, { series: row.sent_series, edition_line: row.sent_line, volume: row.sent_volume })) return { ...base, after, state: send.state, send };
      return { ...base, after, state: 'not-sent', ...(send.state === 'sent' || send.state === 'done' ? { earlier: { at: send.at, uri: send.uri } } : {}) };
    });
  }

  const spotOf = (isbn: string) => db.prepare(`select series, edition_line, volume from ${shownEditions} where isbn = ?`).get(isbn) as Spot | undefined;

  function record(isbn: string, send: { state: SendState; uri?: string | null; reason?: string | null; written?: Edit[] }, spot = spotOf(isbn)) {
    db.prepare(
      `insert or replace into correction_send (isbn, state, series, edition_line, volume, at, uri, reason, written)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(isbn, send.state, spot?.series ?? null, spot?.edition_line ?? null, spot?.volume ?? null, now().toISOString(), send.uri ?? null, send.reason ?? null, JSON.stringify(send.written ?? []));
  }

  return {
    list,
    spot: spotOf,
    record,
    seriesUri: (series) => (db.prepare('select uri from inventaire_series where series = ?').get(series) as { uri: string } | undefined)?.uri,
    rememberSeries: (series, uri) => void db.prepare('insert or replace into inventaire_series (series, uri) values (?, ?)').run(series, uri),
  };
}
