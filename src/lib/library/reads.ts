// The reads of a Work (ATO-235): the current read of a Reading Status
// (`startedAt`, `finishedAt`) and its earlier reads (`earlierReads`). Node
// runs it in the Docker image with type stripping alone (repair-shared-works.ts):
// no import.

// An earlier read: calendar days, as `YYYY-MM-DDT00:00:00.000Z` (day.ts); either may be absent.
export interface Read {
  startedAt?: string;
  finishedAt?: string;
}

// The fields of a Reading Status that the reads use, as saved (unknown types).
type Reads = { status?: unknown; startedAt?: unknown; finishedAt?: unknown; earlierReads?: unknown };

// The `maxLength` of `earlierReads` in the lexicon.
export const mostEarlierReads = 100;

// A read rebuilt field by field: a field added to a read later never goes through.
export function readOf(value: unknown): Read {
  const fields = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const day = (each: unknown) => (typeof each === 'string' ? each : undefined);
  const startedAt = day(fields.startedAt);
  const finishedAt = day(fields.finishedAt);
  return { ...(startedAt && { startedAt }), ...(finishedAt && { finishedAt }) };
}

// The earlier reads of a record, read field by field; none when it has no list.
export function earlierReadsOf(record: object): Read[] {
  const { earlierReads } = record as Reads;
  return Array.isArray(earlierReads) ? earlierReads.map(readOf) : [];
}

// The record with these earlier reads: no `earlierReads` when there are none, so
// a record with no earlier read stays as it was saved before ATO-235.
export function withEarlierReads<T extends object>(record: T, reads: Read[]): T {
  const rest: Reads = { ...record };
  delete rest.earlierReads;
  return (reads.length > 0 ? { ...rest, earlierReads: reads.slice(-mostEarlierReads) } : rest) as T;
}

// Two Reading Statuses of one Work meet (import, repair of a dropped Work;
// ADR 0022, amendment 2026-12-22). `kept`, the newer, gives the status and the
// current read; the earlier reads of `other` and its finished current read
// join the earlier reads of `kept`. A read with the days of one already there
// (the current read of `kept` included) counts once. Of reads with no day, the
// larger number of the two records stays, so the same file imported twice
// adds nothing. Gives `kept` itself when nothing joins.
export function joinReads<T extends object>(kept: T, other: object): T {
  const undated = (read: Read) => !read.startedAt && !read.finishedAt;
  const key = (read: Read) => `${read.startedAt ?? ''}|${read.finishedAt ?? ''}`;
  const finished = (record: object) => [...earlierReadsOf(record), ...((record as Reads).status === 'read' ? [readOf(record)] : [])];
  const reads = earlierReadsOf(kept);
  const seen = new Set([readOf(kept), ...reads].map(key));
  const joined = finished(other).filter((read) => !undated(read) && !seen.has(key(read)) && seen.add(key(read)));
  const noDay = (record: object) => finished(record).filter(undated).length;
  const missing = Math.max(0, noDay(other) - noDay(kept));
  if (joined.length === 0 && missing === 0) return kept;
  return withEarlierReads(kept, [...reads, ...joined, ...Array.from({ length: missing }, () => ({}))]);
}

// The earlier reads to show, the latest first, those with no day last; `at` is
// the place of the read in the record (Book page, Profile).
export function latestFirst(reads: Read[]): (Read & { at: number })[] {
  const day = (read: Read) => read.finishedAt ?? read.startedAt ?? '';
  return reads.map((read, at) => ({ ...read, at })).sort((a, b) => day(b).localeCompare(day(a)) || b.at - a.at);
}
