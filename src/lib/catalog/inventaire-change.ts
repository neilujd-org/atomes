// The change a Series Correction makes on Inventaire (ATO-202, ADR 0017
// amendment 2026-12-22): a pure function of the Correction and what
// Inventaire shows, so the preview and the send compute the same thing.
// Only the Work changes: Inventaire keeps the Series (wdt:P179) and the
// Volume number (wdt:P1545) on works, never on editions. The Edition Line
// has no equal there and is never sent.
import { createHash } from 'node:crypto';

export type Property = 'wdt:P179' | 'wdt:P1545';

// The Series and Volume number the Correction gives the Edition. `seriesIds`:
// the identifier of the Series and its same_as ones (ADR 0010); `remembered`:
// the inv: URI of the Series an Admin made on Inventaire for it before.
export interface Wanted {
  seriesIds: string[];
  title: string;
  volume: number | null;
  remembered?: string;
}

// Another Edition of the Work: `seriesIds` and `volume` as this Catalog shows
// it, none when it does not know the Edition.
export interface Other {
  isbn: string | null;
  seriesIds?: string[];
  volume?: number | null;
}

export interface Candidate {
  uri: string;
  label: string;
}

// What Inventaire shows: no `edition` when it does not know the ISBN.
export interface Seen {
  edition?: { uri: string; works: string[] };
  work?: { uri: string; series: string[]; ordinal: string[] };
  others: Other[];
  // Series of Inventaire with the title of a Series it does not know yet.
  candidates?: Candidate[];
}

// `new: null` on wdt:P179: the Series is made on Inventaire, or picked among
// `newSeries.candidates`, at the send.
export interface Edit {
  property: Property;
  old: string | null;
  new: string | null;
}

export type Plan =
  | { kind: 'unknown' }
  | { kind: 'no-work' }
  | { kind: 'several'; property: Property }
  | { kind: 'shared'; isbns: string[] }
  | { kind: 'same'; work: string }
  | { kind: 'wikidata'; work: string; page: string; edits: Edit[] }
  | { kind: 'send'; work: string; edits: Edit[]; newSeries?: { title: string; candidates: Candidate[] }; unknownOthers: number };

const onInventaire = (id: string) => id.startsWith('inv:') || id.startsWith('wd:');

export function planChange(wanted: Wanted, seen: Seen): Plan {
  if (!seen.edition) return { kind: 'unknown' };
  if (seen.edition.works.length !== 1 || !seen.work) return { kind: 'no-work' };
  const { work } = seen;
  if (work.series.length > 1) return { kind: 'several', property: 'wdt:P179' };
  if (work.ordinal.length > 1) return { kind: 'several', property: 'wdt:P1545' };

  const series = wanted.seriesIds.find(onInventaire) ?? wanted.remembered;
  const elsewhere = seen.others.filter(
    (other) => other.seriesIds && (other.volume !== wanted.volume || !other.seriesIds.some((id) => wanted.seriesIds.includes(id) || id === series)),
  );
  if (elsewhere.length) return { kind: 'shared', isbns: elsewhere.map(({ isbn }) => isbn ?? '') };

  const edits: Edit[] = [];
  const [oldSeries = null] = work.series;
  if (!oldSeries || !(wanted.seriesIds.includes(oldSeries) || oldSeries === series)) edits.push({ property: 'wdt:P179', old: oldSeries, new: series ?? null });
  const [oldOrdinal = null] = work.ordinal;
  if (wanted.volume !== null && Number(oldOrdinal) !== wanted.volume) edits.push({ property: 'wdt:P1545', old: oldOrdinal, new: String(wanted.volume) });

  if (!edits.length) return { kind: 'same', work: work.uri };
  if (work.uri.startsWith('wd:')) return { kind: 'wikidata', work: work.uri, page: `https://www.wikidata.org/wiki/${work.uri.slice(3)}`, edits };
  return {
    kind: 'send',
    work: work.uri,
    edits,
    ...(series ? {} : { newSeries: { title: wanted.title, candidates: seen.candidates ?? [] } }),
    unknownOthers: seen.others.filter((other) => !other.seriesIds).length,
  };
}

// The send computes the plan again and refuses when its token differs from
// the preview's: Inventaire or the Correction changed in between.
export const planToken = (plan: Plan) => createHash('sha256').update(JSON.stringify(plan)).digest('base64url');
