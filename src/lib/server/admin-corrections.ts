// The send of a Series Correction to Inventaire (ATO-202, ADR 0017 amendment
// 2026-12-22): the preview, made when the Admin asks for it, and the send,
// which makes the preview again and refuses when it changed. Everything sent
// comes from the stored Correction and what Inventaire shows, never from the
// request. Only inv: entities are written; a wd: Work is left to a person.
import type { Catalog } from '../catalog/catalog';
import type { Spot } from '../catalog/correction-sends';
import { planChange, planToken, type Edit, type Other, type Plan } from '../catalog/inventaire-change';
import { createSeries, readInventaire, searchSeries, updateClaim, type InventaireFetch, type InventaireSession } from './inventaire';

export interface CorrectionDeps {
  catalog: Pick<Catalog, 'sends' | 'stored'>;
  inventaire: InventaireFetch;
}

// `at`: the Correction as the preview saw it, taken before any await. A reader
// can change or remove it while Inventaire answers: the send records this one.
type Seen = { spot: Spot | undefined; series: string; language: string | null };
export type Preview = { plan: Plan; token: string; at: Seen } | { noCorrection: true } | { unavailable: true };

export async function previewOf(isbn: string, deps: CorrectionDeps): Promise<Preview> {
  const edition = deps.catalog.stored(isbn);
  if (!edition?.corrected || !edition.series) return { noCorrection: true };
  const { series } = edition;
  const seriesIds = [series.id, ...series.sameAs];
  const remembered = seriesIds.map((id) => deps.catalog.sends.seriesUri(id)).find(Boolean);
  const wanted = { seriesIds, title: series.title, volume: edition.volume, remembered };
  const at: Seen = { spot: deps.catalog.sends.spot(isbn), series: series.id, language: edition.language ?? null };
  try {
    const { otherIsbns, ...seen } = await readInventaire(deps.inventaire, isbn);
    const others = otherIsbns.map((other): Other => {
      const known = deps.catalog.stored(other);
      return known?.series ? { isbn: other, seriesIds: [known.series.id, ...known.series.sameAs], volume: known.volume } : { isbn: other };
    });
    const needsSeries = !remembered && !seriesIds.some((id) => /^(inv|wd):/.test(id));
    const candidates = needsSeries ? await searchSeries(deps.inventaire, series.title) : undefined;
    const plan = planChange(wanted, { ...seen, others, ...(candidates && { candidates }) });
    return { plan, token: planToken(plan), at };
  } catch {
    return { unavailable: true };
  }
}

// `series`: for a Series Inventaire does not know, 'create' or the URI of a
// candidate of the preview. `written`: the edits Inventaire took.
export type SendOutcome =
  | { sent: { uri: string; created?: string } }
  | { failed: { reason: 'session-ended' | 'refused' | 'unavailable'; written: Edit[]; created?: string } }
  | { refusal: 'NoCorrection' | 'Unavailable' | 'Changed' | 'NotSendable' | 'NeedsSeries' };

export async function sendCorrection(isbn: string, token: unknown, series: unknown, session: InventaireSession, deps: CorrectionDeps): Promise<SendOutcome> {
  const preview = await previewOf(isbn, deps);
  if ('noCorrection' in preview) return { refusal: 'NoCorrection' };
  if ('unavailable' in preview) return { refusal: 'Unavailable' };
  if (preview.token !== token) return { refusal: 'Changed' };
  const { plan, at } = preview;
  if (plan.kind !== 'send') return { refusal: 'NotSendable' };

  const edits = [...plan.edits];
  let created: string | undefined;
  if (plan.newSeries) {
    const picked = plan.newSeries.candidates.find(({ uri }) => uri === series)?.uri;
    if (!picked && series !== 'create') return { refusal: 'NeedsSeries' };
    let uri = picked;
    if (!uri) {
      const made = await createSeries(deps.inventaire, session.cookie, plan.newSeries.title, at.language);
      if (!('uri' in made)) return failed(deps, isbn, at, plan.work, made, []);
      uri = created = made.uri;
    }
    deps.catalog.sends.rememberSeries(at.series, uri);
    const p179 = edits.findIndex(({ property }) => property === 'wdt:P179');
    edits[p179] = { ...edits[p179], new: uri };
  }

  const written: Edit[] = [];
  for (const edit of edits) {
    const result = await updateClaim(deps.inventaire, session.cookie, plan.work, edit);
    if (!('ok' in result)) return failed(deps, isbn, at, plan.work, result, written, created);
    written.push(edit);
  }
  deps.catalog.sends.record(isbn, { state: 'sent', uri: plan.work, written }, at.spot);
  return { sent: { uri: plan.work, ...(created && { created }) } };
}

// A half-done send: the reason and what Inventaire took. A new try makes the
// preview again, so it sends only what still differs. `created`: a Series made
// before the failure, which the Admin Log must still name.
function failed(
  deps: CorrectionDeps,
  isbn: string,
  at: Seen,
  uri: string,
  result: { sessionEnded: true } | { refused: number } | { unavailable: true },
  written: Edit[],
  created?: string,
): SendOutcome {
  const reason = 'sessionEnded' in result ? 'session-ended' : 'refused' in result ? 'refused' : 'unavailable';
  deps.catalog.sends.record(isbn, { state: 'failed', uri, reason, written }, at.spot);
  return { failed: { reason, written, ...(created && { created }) } };
}
