// The Series page, a Preact island (ADR 0014): where the reader stands in one
// Series, and follow, switch Edition Line, stop following (glossary: Followed
// Series, Dropped Series, Edition Line). Each spine opens a Volume sheet: I
// bought it, Mark read, Open. "Select" starts bulk select
// (src/islands/Selection.tsx): a tap on a spine picks its Volume. A tap on a
// Volume the Catalog lacks opens the sheet that scans its ISBN (VolumeScan.tsx).
// After the last Volume: the Upcoming Volumes, with "It's out", the Release
// Reports the reader may see (their own Unconfirmed ones marked, with
// Withdraw), and "Report a Volume" (ReportVolume.tsx, ADR 0023).
// A Volume not owned can count a Copy from another edition, and a counted one
// can stop counting (glossary: Volume from another edition, CORE-227).
// The rules are in src/lib/library/series.ts; this file only renders and saves.
import { useEffect, useRef, useState } from 'preact/hooks';
import { openOwnSpace } from '../lib/auth/server-client';
import type { Edition, LineSummary } from '../lib/catalog/catalog';
import { coverUrl, lookupVolumes, seriesLogoUrl } from '../lib/catalog/client';
import { onDevice } from '../lib/catalog/device';
import { inShops, isUpcoming } from '../lib/catalog/release';
import type { ReportKind, ShownReport } from '../lib/catalog/release-reports';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { takeAddedCopies } from '../lib/library/added-copies';
import { deleteCopy, saveCopy } from '../lib/library/copy';
import { deviceToday, releaseDayText } from '../lib/library/day';
import { saveFollow, type Follow } from '../lib/library/follow';
import { isSeries, readIsbn } from '../lib/library/ids';
import { loadLibrary, savedText, sendWhenOnline, waitingCount, worstState } from '../lib/library/library';
import { lineName } from '../lib/catalog/lines';
import { bookHref, coverOf, lineLabel, statusChange, type Library } from '../lib/library/model';
import { followOnRead } from '../lib/library/onboarding';
import { loadPhotos } from '../lib/library/cover-photo';
import { liveReports, type ReportSources } from '../lib/library/report-client';
import { saveReadingStatus } from '../lib/library/reading-status';
import {
  askCollected,
  askOtherEditions,
  collectedVolumes,
  countOtherEdition,
  dropSeries,
  followSeries,
  latestOwned,
  missingRanges,
  otherEditionChoices,
  otherEditionVolumes,
  seriesCover,
  seriesStanding,
  switchLine,
  uncountOtherEdition,
  type CatalogAsk,
  type Spine,
} from '../lib/library/series';
import { bought, deleteToBuy, handAdd, saveToBuy } from '../lib/library/to-buy';
import { isNetworkFailure } from '../lib/network';
import { freshListing } from '../lib/space/fresh-listing';
import { spaceErrorMessage, type Space, type WriteState } from '../lib/space/queued-store';
import { toast } from '../lib/toast';
import { Cover } from './Cover';
import { liveSelection, SelectionBar, type SelectionSources } from './Selection';
import { HiddenSwitch } from './Hidden';
import { SeriesLabels } from './SeriesLabels';
import { ReportVolume } from './ReportVolume';
import { liveVolumeScan, VolumeScan, type VolumeScanSources } from './VolumeScan';

export interface Sources extends CatalogAsk {
  // Undefined when signed out.
  open(): Promise<Space | undefined>;
  // Every Edition Line of the Series of `isbn`, named; undefined when the Catalog cannot say.
  lines(isbn: string): Promise<LineSummary[] | undefined>;
  selection?: SelectionSources;
  scan?: VolumeScanSources;
  reports?: ReportSources;
}

const live: Sources = {
  open: async () => (await openOwnSpace())?.space,
  volumes: async (isbn) => (await lookupVolumes(isbn))?.volumes,
  editions: (isbns) => onDevice().editions(isbns),
  lines: async (isbn) => (await lookupVolumes(isbn))?.lines,
  selection: liveSelection,
  scan: liveVolumeScan,
  reports: liveReports,
};

// `isbn`: an Edition of the Series, from the link (`seriesHref`). `markVolume`:
// the link came from the Book page of that Edition, so its Volume is marked.
export default function SeriesIsland({ isbn, markVolume }: { isbn: string; markVolume: boolean }) {
  return <Series isbn={isbn} markVolume={markVolume} sources={live} />;
}

export function Series({ isbn, markVolume = false, sources }: { isbn: string; markVolume?: boolean; sources: Sources }) {
  const [library, setLibrary] = useState<Library>();
  // In place of the page when there is nothing to show.
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  // The Edition Lines of the Series, to switch to by name.
  const [seriesLines, setSeriesLines] = useState<LineSummary[]>([]);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  // The Volume whose sheet is open, and the one whose cover shows above its spine (mouse hover).
  const [chosen, setChosen] = useState<number>();
  const [peek, setPeek] = useState<{ volume: number; align: PeekAlign }>();
  const sheet = useRef<HTMLDialogElement>(null);
  // Bulk select: on or off, and the Volumes picked, in the order of the taps.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  // The Volume the Catalog lacks whose sheet is open.
  const [scanning, setScanning] = useState<number>();
  // The Release Reports of the Edition Line the reader may see, and the report sheet when open.
  const [reports, setReports] = useState<ShownReport[]>([]);
  const [reporting, setReporting] = useState<{ kind: ReportKind; volume: number; isbn?: string; last?: number }>();
  const reportSources = sources.reports ?? liveReports;
  // "I have it in another edition": the reader's Copies that can count as
  // this Volume; undefined while the Catalog is asked.
  const [choosing, setChoosing] = useState<{ volume: number; found?: Edition[] }>();

  const space = useRef<Space | undefined>(undefined);
  const listing = useRef<{ refresh: () => Promise<void> } | undefined>(undefined);
  // Catalog answers kept for this visit: Edition Lines by anchor ISBN, Editions by ISBN.
  const lines = useRef(new Map<string, Edition[]>());
  const editions = useRef(new Map<string, Edition>());
  const loaded = useRef(false);
  const sending = useRef(false);
  // The toast of a change still waiting for the network; replaced when it is sent.
  const closeWaiting = useRef<() => void>(() => undefined);

  useEffect(() => {
    // No network: the connection status says it, and the listing tries again.
    function fail(error: unknown) {
      const network = isNetworkFailure(error);
      if (network) reportNetwork(false);
      if (!loaded.current) setMessage(spaceErrorMessage(error));
      else if (!network) toast(spaceErrorMessage(error), { error: true });
    }

    async function start() {
      if (!('isbn' in readIsbn(isbn))) return setMessage(t('series.bad-link'));
      const own = await sources.open();
      // No session: the gate (AppShell) is sending the visitor to the sign-in screen.
      if (!own) return;
      space.current = own;
      offerUndo();
      listing.current = freshListing(
        async () => {
          const [read, photos] = await Promise.all([loadLibrary(own), loadPhotos()]);
          read.library.photos = photos;
          await askCatalog(read.library);
          return { ...read, waiting: await waitingCount(own) };
        },
        (read) => {
          reportNetwork(!read.stale);
          reportWaiting(read.waiting);
          loaded.current = true;
          setMessage(undefined);
          setLibrary(read.library);
        },
        fail,
      );
      await listing.current.refresh();
    }

    // Series Onboarding opened this page: say what it added, with Undo for the
    // Copies it added (only those: their record keys came with them).
    function offerUndo() {
      const added = takeAddedCopies(sessionStorage);
      if (!added) return;
      const undo = () =>
        void save(async (own) => {
          const states: WriteState[] = [];
          for (const rkey of added.rkeys) states.push(await deleteCopy(own, rkey));
          return worstState(states);
        });
      toast(added.text, added.rkeys.length > 0 ? { action: { label: t('common.undo'), run: undo } } : {});
    }

    // The Edition Line of the linked Edition, then the lines the reader
    // collects, then the Volumes from another edition and their lines (the
    // Volume sheet names them).
    async function askCatalog(read: Library) {
      if (!lines.current.has(isbn)) {
        const volumes = await sources.volumes(isbn).catch(() => undefined);
        if (volumes) lines.current.set(isbn, volumes);
      }
      const follow = followOf(read, linked(lines.current, isbn));
      if (follow) await askCollected([follow], read, lines.current, editions.current, sources);
      const volumes = (follow && collectedVolumes(follow, read, lines.current, editions.current)) ?? lines.current.get(isbn) ?? [];
      await askOtherEditions(volumes, follow, read, editions.current, sources).catch(() => undefined);
      await askLinesOf([...otherEditionVolumes(volumes, follow, read, editions.current).values()]);
      // Offline the reports shown stay.
      const found = await reportSources.list(follow?.anchorIsbn ?? isbn).catch(() => undefined);
      if (found) setReports(found);
    }

    start().catch(fail);
  }, [isbn, sources]);

  // The Edition Line of each Edition, asked once for each line.
  async function askLinesOf(found: Edition[]) {
    for (const each of found) {
      if ([...lines.current.values()].some((line) => line.some(({ isbn: one }) => one === each.isbn))) continue;
      const volumes = await sources.volumes(each.isbn).catch(() => undefined);
      if (volumes) lines.current.set(each.isbn, volumes);
    }
  }

  // One change at a time; the page shows what is saved once it is done.
  // `text` comes before the saved state; `undo` puts Undo in the toast.
  async function save(change: (own: Space) => Promise<WriteState>, { text, undo }: { text?: string; undo?: () => void } = {}) {
    const own = space.current;
    if (!own || saving) return;
    setSaving(true);
    try {
      const state = await change(own);
      closeWaiting.current();
      const action = undo && state !== 'refused' ? { label: t('common.undo'), run: undo } : undefined;
      const close = toast([text, await savedText(own, state)].filter(Boolean).join(' '), { error: state === 'refused', action });
      if (state === 'waiting') {
        closeWaiting.current = close;
        sendLater(own);
      }
    } catch (error) {
      toast(spaceErrorMessage(error), { error: true });
    } finally {
      // Busy until the page shows the save: a second tap cannot save twice.
      await listing.current?.refresh();
      setSaving(false);
    }
  }

  function sendLater(own: Space) {
    if (sending.current) return;
    sending.current = true;
    sendWhenOnline(
      own,
      () => {
        sending.current = false;
        reportNetwork(true);
        reportWaiting(0);
        closeWaiting.current();
        toast(t('saved.sent'));
      },
      (error) => toast(spaceErrorMessage(error), { error: true }),
    );
  }

  function saveChange(follow: Follow) {
    void save((own) => saveFollow(own, follow));
  }

  // The same save as "I bought it" on To Buy: the Copy, and the hand-added record goes.
  function buy({ edition }: Spine) {
    const byHand = library?.toBuy.some(({ value }) => value.isbn === edition.isbn) ?? false;
    void save(async (own) => {
      const { copy, remove } = bought({ isbn: edition.isbn, work: edition.work.id, byHand }, new Date());
      const states = [(await saveCopy(own, copy)).state];
      if (remove) states.push(await deleteToBuy(own, remove));
      return worstState(states);
    });
  }

  // A Volume read and not owned is not on To Buy (glossary): the reader puts it there by hand.
  function addToBuy({ edition }: Spine) {
    if (!library) return;
    const added = handAdd(edition.isbn, library, editions.current, new Date());
    if ('toBuy' in added) void save((own) => saveToBuy(own, added.toBuy));
  }

  // As on the Book page: marking a Volume read follows its Series.
  function markRead({ edition }: Spine) {
    if (!library) return;
    const now = new Date();
    const change = statusChange(edition.work.id, edition.isbn, 'read', library, now, { dated: true });
    if (!change) return;
    const follow = followOnRead(edition, 'read', library, now);
    void save(async (own) => {
      const state = await saveReadingStatus(own, change);
      return follow ? worstState([state, await saveFollow(own, follow)]) : state;
    });
  }

  // A destructive action offers Undo in its toast (ui-direction): Undo sends
  // the same report again, in the Edition Line of `line`.
  async function withdraw(report: ShownReport, line: string) {
    const done = await reportSources.withdraw(report.id).catch(() => false);
    if (!done) return toast(t('report.withdraw-failed'), { error: true });
    setReports((shown) => shown.filter(({ id }) => id !== report.id));
    const undo = async () => {
      const answer = await reportSources.send({ line, kind: report.kind, volume: report.volume, isbn: report.isbn, day: report.day }).catch(() => ({ failed: true }) as const);
      if (!('report' in answer)) return toast(t('signedOut' in answer ? 'auth.session-ended' : 'report.failed'), { error: true });
      setReports((shown) => [...shown, answer.report].sort((a, b) => a.volume - b.volume));
    };
    toast(t('report.withdrawn'), { action: { label: t('common.undo'), run: () => void undo() } });
  }

  // "I have it in another edition": the Copies of this Volume number from the
  // other Edition Lines of the Series (asked once each), and any other
  // Edition of a Copy the page already knows.
  async function findOtherEditions(volume: number, follow: Follow, volumes: Edition[]) {
    if (!library) return;
    setChoosing({ volume });
    const seriesLines = (await sources.lines(follow.anchorIsbn).catch(() => undefined)) ?? [];
    for (const line of seriesLines) {
      if (lines.current.has(line.anchor)) continue;
      const found = await sources.volumes(line.anchor).catch(() => undefined);
      if (found) lines.current.set(line.anchor, found);
    }
    const found = otherEditionChoices(volume, volumes, follow, library, knownEditions());
    // The reader may have closed the sheet, or opened another Volume, meanwhile.
    setChoosing((shown) => (shown?.volume === volume ? { volume, found } : shown));
  }

  // Every Catalog Edition this visit knows: of the Edition Lines and of the Copies.
  function knownEditions(): Map<string, Edition> {
    const known = new Map<string, Edition>();
    for (const line of lines.current.values()) for (const each of line) known.set(each.isbn, each);
    for (const [one, each] of editions.current) known.set(one, each);
    return known;
  }

  function count(edition: Edition, follow: Follow, volume: number) {
    setChoosing(undefined);
    const change = countOtherEdition(follow, edition, knownEditions(), new Date());
    void save((own) => saveFollow(own, change), { text: t('series.counted', volume) });
  }

  // "Do not count it", with Undo: the follow as it was. The sheet closes, so
  // the toast and its Undo are not under it.
  function uncount(isbn: string, follow: Follow, volume: number) {
    sheet.current?.close();
    const again = () => void save((own) => saveFollow(own, { ...follow, updatedAt: new Date().toISOString() }), { text: t('series.counted', volume) });
    void save((own) => saveFollow(own, uncountOtherEdition(follow, isbn, new Date())), { text: t('series.uncounted', volume), undo: again });
  }

  function open(volume: number) {
    setPeek(undefined);
    setChoosing(undefined);
    setChosen(volume);
    sheet.current?.showModal();
  }

  function openSwitch(follow: Follow) {
    setSwitching(!switching);
    if (switching) return;
    sources
      .lines(follow.anchorIsbn)
      .then((found) => setSeriesLines(found ?? []))
      .catch(() => setSeriesLines([]));
  }

  async function switchTo(event: Event, follow: Follow) {
    event.preventDefault();
    const read = readIsbn(typed);
    if ('problem' in read) return setProblem(t(`isbn.${read.problem}`));
    await switchFrom(read.isbn, follow);
  }

  // A named line switches from its first Volume, a typed ISBN from its Volume.
  async function switchFrom(isbn: string, follow: Follow) {
    const edition = (await sources.editions([isbn]).catch(() => new Map<string, Edition>())).get(isbn);
    const result = switchLine(follow, edition, lines.current.get(follow.anchorIsbn) ?? [], new Date());
    if ('problem' in result) return setProblem(t(`series.switch-${result.problem}`));
    setProblem(undefined);
    setTyped('');
    setSwitching(false);
    saveChange(result.follow);
  }

  if (message) {
    return (
      <div class="series">
        <p class="series-message" role="status">
          {message}
        </p>
      </div>
    );
  }
  if (!library) return <SeriesSkeleton />;

  const edition = linked(lines.current, isbn);
  if (!edition) return <Message text={t('series.unavailable')} />;
  if (!edition.series) return <Message text={t('series.no-series')} />;

  const follow = followOf(library, edition);
  const today = deviceToday();
  const known = (follow && collectedVolumes(follow, library, lines.current, editions.current)) ?? lines.current.get(isbn) ?? [];
  // Upcoming Volumes are not in shops: no spine, not Missing (glossary: To Buy).
  const volumes = inShops(known, today);
  // After the last spine: the Upcoming Volumes no report is about, then the reports.
  const upcoming = known.filter((each) => each.volume !== null && isUpcoming(each, today) && !reports.some(({ volume }) => volume === each.volume));
  const nextVolume = Math.max(0, ...known.flatMap((each) => each.volumes), ...reports.map(({ volume }) => volume)) + 1;
  const dayText = (day: string) => releaseDayText(day, pageLanguage());
  const anchor = follow ? (lines.current.get(follow.anchorIsbn)?.find((each) => each.isbn === follow.anchorIsbn) ?? edition) : edition;
  const anchorLine = lines.current.get(anchor.isbn) ?? volumes;
  const otherLines = seriesLines.filter((line) => !anchorLine.some(({ isbn: one }) => one === line.anchor));
  // The Edition Line a printing is in, by name (the Volume sheet): after a switch, Volumes come from two lines.
  const lineOf = (printing: Edition) => lineLabel(lineName([...lines.current.values()].find((line) => line.some(({ isbn: one }) => one === printing.isbn)) ?? [printing]));
  // Volumes from another edition: owned, each with the cover and line of its Edition.
  const others = otherEditionVolumes(volumes, follow, library, editions.current);
  const standing = seriesStanding(volumes, library, others);
  const following = follow?.status === 'following';
  const from = Number(follow?.fromVolume);
  // The latest Volume the reader owns; none owned, the Series cover (as in Library Series mode).
  const cover = latestOwned(volumes, library, others) ?? seriesCover(volumes) ?? anchor;
  // The tone of the glow (Q9): orange when the reader owns every Volume the
  // Catalog lists (owned or read and owned) and none is Missing; green otherwise.
  const ownsAll = standing.spines.length > 0 && standing.unknown.length === 0 && standing.spines.every(({ state }) => state === 'owned' || state === 'read');
  const tone = ownsAll ? 'owned' : 'not-owned';
  const missing = new Set(standing.missing.map(({ volume }) => volume));
  // One spine width for the whole Series: room for the widest number (series.css).
  const digits = String(standing.spines.at(-1)?.volume ?? 0).length;
  const spine = standing.spines.find(({ volume }) => volume === chosen);
  // The Volume of the Book the reader came from: in colour, with a glow (Q10).
  const isMarked = (volume: number) => markVolume && edition.volumes.includes(volume);
  const onToBuy = spine !== undefined && library.toBuy.some(({ value }) => value.isbn === spine.edition.isbn);
  const fromOther = spine !== undefined && others.get(spine.volume)?.isbn === spine.edition.isbn;
  const counted = fromOther && (follow?.otherEditions?.includes(spine.edition.isbn) ?? false);
  const notOwned = spine?.state === 'not-owned' || spine?.state === 'read-not-owned';
  const seriesTitle = edition.series.title;
  const pick = (volume: number) => setSelected(selected.includes(volume) ? selected.filter((each) => each !== volume) : [...selected, volume]);
  const picked = standing.spines
    .filter(({ volume }) => selected.includes(volume))
    .map(({ edition: printing }) => ({ work: printing.work.id, isbn: printing.isbn, edition: printing }));
  // After a Series Correction the Edition Lines changed: the page asks the Catalog again.
  const afterCorrection = async () => {
    lines.current.clear();
    editions.current.clear();
    await listing.current?.refresh();
  };
  const afterSave = async (moved: Edition[] = []) => {
    if (moved.length === 0) return listing.current?.refresh();
    setSelected([]);
    await afterCorrection();
  };
  // The Series title is the page heading: the view title of the frame, as on the Book page (one h1).
  document.title = `${edition.series.title} · Atomes`;
  const viewTitle = document.querySelector('[data-view-title]');
  if (viewTitle) viewTitle.textContent = seriesTitle;

  return (
    <div class="series" data-tone={tone}>
      <div class="glow series-glow" aria-hidden="true">
        <span class="glow-blob glow-b1 series-b1" />
        <span class="glow-blob glow-b2 series-b2" />
        <span class="glow-blob glow-b3 series-b3" />
      </div>
      <div class="series-head">
        <SeriesPicture logo={seriesLogoUrl(edition)} cover={cover} series={seriesTitle} library={library} />
        <div class="series-text">
          <p class="series-tags">
            <span class="chip series-tag">{following ? t('series.following') : follow ? t('series.dropped') : t('series.not-followed')}</span>
            <span class="chip series-tag">{lineLabel(lineName(anchorLine), pageLanguage())}</span>
            {following && Number.isInteger(from) && from > 1 && <span class="chip series-tag">{t('series.from-volume', from)}</span>}
          </p>
          <p class="series-title" aria-hidden="true">
            {seriesTitle}
          </p>
          <p class="series-authors">{anchor.authors.join(', ')}</p>

          <section class="card series-standing" aria-labelledby="series-standing-title">
            <h2 class="small-heading" id="series-standing-title">
              {t('series.standing')}
            </h2>
            <dl class="series-counts">
              <Count value={standing.owned} label={t('series.owned')} tone="owned" />
              <Count value={standing.read} label={t('series.read')} />
              {/* Missing only in a Followed Series (glossary). */}
              {following && <Count value={standing.missing.length} label={t('series.missing')} tone="not-owned" />}
              {standing.unknown.length > 0 && <Count value={standing.unknown.length} label={t('series.unknown')} />}
            </dl>
          </section>

          <div class="series-actions">
            {following && follow ? (
              <>
                <button class="button" type="button" disabled={saving} aria-expanded={switching} onClick={() => openSwitch(follow)}>
                  {t('series.switch')}
                </button>
                <button class="button button-quiet" type="button" disabled={saving} onClick={() => saveChange(dropSeries(follow, new Date()))}>
                  {t('series.stop-following')}
                </button>
              </>
            ) : (
              <button
                class="button button-main"
                type="button"
                disabled={saving}
                onClick={() => {
                  const change = followSeries(anchor, follow, new Date());
                  if (change) saveChange(change);
                }}
              >
                {t('series.follow')}
              </button>
            )}
          </div>
          <SeriesLabels series={edition.series} sources={sources} />
          <HiddenSwitch kind="series" id={edition.series.id} name={() => edition.series?.title ?? ''} />
        </div>
      </div>

      {switching && follow && (
        <form class="card series-switch" onSubmit={(event) => void switchTo(event, follow)} noValidate>
          {otherLines.length > 0 && (
            <fieldset class="series-lines">
              <legend class="series-label">{t('series.switch-lines')}</legend>
              <div class="series-switch-row">
                {otherLines.map((line) => (
                  <button key={line.anchor} class="button" type="button" disabled={saving} onClick={() => void switchFrom(line.anchor, follow)}>
                    {lineLabel(line)}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <label class="series-label" for="series-isbn">
            {t('series.switch-label')}
          </label>
          <div class="series-switch-row">
            <input
              class="field"
              id="series-isbn"
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              aria-invalid={problem ? 'true' : undefined}
              aria-describedby="series-isbn-hint"
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
            <button class="button button-main" type="submit" disabled={saving}>
              {t('series.switch-save')}
            </button>
            <button class="button button-quiet" type="button" onClick={() => setSwitching(false)}>
              {t('series.cancel')}
            </button>
          </div>
          <p class="series-hint" id="series-isbn-hint" data-error={problem ? '' : undefined}>
            {problem ?? t('series.switch-hint')}
          </p>
        </form>
      )}

      {(standing.missing.length > 0 || standing.unknown.length > 0) && (
        <section class="card series-missing" aria-labelledby="series-missing-title">
          <h2 class="small-heading" id="series-missing-title">
            {t('series.missing-title')}
          </h2>
          <ul class="series-missing-list">
            {missingRanges(standing).map(({ first, last, unknown }) => (
              <li key={first}>
                {unknown ? (
                  <button
                    class="series-missing-unknown"
                    type="button"
                    data-volume={first}
                    aria-haspopup="dialog"
                    aria-label={t('series.unknown-volume', first)}
                    onClick={() => setScanning(first)}
                  >
                    {first}
                  </button>
                ) : first === last ? (
                  first
                ) : (
                  `${first}–${last}`
                )}
              </li>
            ))}
          </ul>
          {standing.missing.length > 0 && (
            <p class="series-hint">
              {following ? (
                <>
                  {t('series.missing-on-to-buy')} <a href="/to-buy">{t('nav.to-buy')}</a>
                </>
              ) : (
                t('series.missing-follow')
              )}
            </p>
          )}
        </section>
      )}

      <section class="series-volumes" aria-labelledby="series-volumes">
        <div class="series-group-head">
          <h2 class="small-heading" id="series-volumes">
            {t('series.volumes')}
          </h2>
          {!selecting && (
            <button class="button button-quiet" type="button" onClick={() => setSelecting(true)}>
              {t('select.start')}
            </button>
          )}
        </div>
        <ol class="series-spines" style={`--spine-digits: ${digits}`}>
          {standing.spines.map(({ volume, state, edition: printing }) => (
            <li
              key={volume}
              class="series-spine"
              data-state={state}
              data-missing={missing.has(volume) ? '' : undefined}
              data-current={isMarked(volume) ? '' : undefined}
            >
              {/* Desktop: the cover above the spine while the mouse is on it. A tap only opens the sheet. */}
              {peek?.volume === volume && (
                <div class="series-peek" data-align={peek.align}>
                  <EditionCover library={library} class="series-peek-cover" edition={printing} series={seriesTitle} />
                </div>
              )}
              <button
                class="series-spine-button"
                type="button"
                aria-haspopup={selecting ? undefined : 'dialog'}
                aria-pressed={selecting ? selected.includes(volume) : undefined}
                aria-current={isMarked(volume) ? 'true' : undefined}
                onClick={() => (selecting ? pick(volume) : open(volume))}
                onPointerEnter={(event) => event.pointerType === 'mouse' && setPeek({ volume, align: peekAlign(event.currentTarget) })}
                onPointerLeave={() => setPeek(undefined)}
              >
                <span class="series-spine-bar" aria-hidden="true" />
                <span aria-hidden="true">{volume}</span>
                <span class="visually-hidden">{t('series.spine', volume, state)}</span>
              </button>
            </li>
          ))}
        </ol>
        <ul class="series-reports" aria-label={t('report.list')}>
          {upcoming.map((each) => (
            <li key={each.isbn} class="series-report">
              <span class="series-report-text" id={`series-upcoming-${each.isbn}`}>
                <span class="series-report-volume">{t('book.volume', each.volume!)}</span>
                <span class="series-hint">{t('report.upcoming', each.releaseDay ? dayText(each.releaseDay) : t('new.date-not-known'))}</span>
              </span>
              <button
                class="button"
                type="button"
                aria-haspopup="dialog"
                aria-describedby={`series-upcoming-${each.isbn}`}
                onClick={() => setReporting({ kind: 'out', volume: each.volume!, isbn: each.isbn })}
              >
                {t('report.its-out')}
              </button>
            </li>
          ))}
          {reports.map((report) => (
            <li key={report.id} class="series-report">
              <span class="series-report-text" id={`series-report-${report.id}`}>
                <span class="series-report-volume">{t('book.volume', report.volume)}</span>
                <span class="series-hint">{t('report.line', t(report.kind === 'out' ? 'report.its-out' : 'report.announced'), dayText(report.day))}</span>
              </span>
              {report.state === 'unconfirmed' && <span class="chip">{t('report.unconfirmed')}</span>}
              {report.mine && (
                <button
                  class="button button-quiet button-danger"
                  type="button"
                  aria-describedby={`series-report-${report.id}`}
                  onClick={() => void withdraw(report, anchor.isbn)}
                >
                  {t('report.withdraw')}
                </button>
              )}
            </li>
          ))}
          <li class="series-report">
            <button class="button series-report-new" type="button" aria-haspopup="dialog" onClick={() => setReporting({ kind: 'out', volume: nextVolume, last: nextVolume - 1 })}>
              {t('report.new')}
            </button>
          </li>
        </ul>
      </section>

      {reporting && (
        <ReportVolume
          line={anchor.isbn}
          kind={reporting.kind}
          volume={reporting.volume}
          isbn={reporting.isbn}
          inShops={inShops(anchorLine, today).flatMap((each) => each.volumes)}
          last={reporting.last}
          onSent={(report) =>
            setReports((shown) => [...shown.filter((each) => !(each.mine && each.volume === report.volume)), report].sort((a, b) => a.volume - b.volume))
          }
          onClose={() => setReporting(undefined)}
          sources={reportSources}
        />
      )}

      {selecting && space.current && (
        <SelectionBar
          picked={picked}
          onAll={() => setSelected(standing.spines.map(({ volume }) => volume))}
          onDone={() => {
            setSelecting(false);
            setSelected([]);
          }}
          space={space.current}
          library={library}
          onSaved={afterSave}
          sources={sources.selection ?? liveSelection}
          owned
        />
      )}

      {scanning !== undefined && (
        <VolumeScan
          volume={scanning}
          anchor={anchor.isbn}
          onChanged={afterCorrection}
          onClose={() => setScanning(undefined)}
          sources={sources.scan ?? liveVolumeScan}
        />
      )}

      {/* Escape closes it, as a tap on the backdrop does. */}
      <dialog
        ref={sheet}
        class="series-sheet"
        aria-labelledby="series-sheet-title"
        onClose={() => {
          setChosen(undefined);
          setChoosing(undefined);
        }}
        onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      >
        {spine && (
          // The body fills the sheet: a tap inside never reaches the dialog itself.
          <div class="series-sheet-body">
            {/* First, so the sheet opens with focus on Close, not on a save. */}
            <button class="series-sheet-close" type="button" aria-label={t('common.close')} title={t('common.close')} onClick={() => sheet.current?.close()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
            {/* The book: one tap opens its Book page. */}
            <a class="series-sheet-book" href={bookHref(spine.edition.work.id)}>
              <EditionCover library={library} class="series-sheet-cover" edition={spine.edition} series={seriesTitle} />
              <span class="series-sheet-text">
                <h2 class="series-sheet-title" id="series-sheet-title">
                  {spine.edition.volumeTitle ?? spine.edition.title}
                </h2>
                <span class="series-hint">
                  <span>{t('book.volume', spine.volume)}</span> · <span>{t('series.state', spine.state)}</span>
                </span>
                {fromOther && <span class="series-hint">{`${t('series.other-edition')} · ${lineOf(spine.edition)}`}</span>}
                {spine.state === 'read-not-owned' && onToBuy && <span class="series-hint">{t('series.on-to-buy')}</span>}
              </span>
              <svg class="series-sheet-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </a>
            <div class="series-sheet-actions">
              {spine.state === 'read-not-owned' && !onToBuy && (
                <button class="button button-main" type="button" disabled={saving} aria-busy={saving ? 'true' : undefined} onClick={() => addToBuy(spine)}>
                  {t('series.add-to-buy')}
                </button>
              )}
              {spine.state === 'not-owned' && (
                <button class="button button-main" type="button" disabled={saving} aria-busy={saving ? 'true' : undefined} onClick={() => buy(spine)}>
                  {t('tobuy.bought')}
                </button>
              )}
              {spine.state !== 'read' && spine.state !== 'read-not-owned' && (
                <button class="button" type="button" disabled={saving} onClick={() => markRead(spine)}>
                  {t('series.mark-read')}
                </button>
              )}
            </div>
            {follow && ((notOwned && choosing?.volume !== spine.volume) || counted) && (
              <div class="series-sheet-more">
                {notOwned && choosing?.volume !== spine.volume && (
                  <button class="button button-quiet" type="button" disabled={saving} onClick={() => void findOtherEditions(spine.volume, follow, volumes)}>
                    {t('series.other-edition-add')}
                  </button>
                )}
                {counted && (
                  <button class="button button-quiet" type="button" disabled={saving} onClick={() => uncount(spine.edition.isbn, follow, spine.volume)}>
                    {t('series.uncount')}
                  </button>
                )}
              </div>
            )}
            {follow && notOwned && choosing?.volume === spine.volume && (
              <OtherEditionChoices
                volume={spine.volume}
                found={choosing.found}
                lineOf={lineOf}
                saving={saving}
                onPick={(edition) => count(edition, follow, spine.volume)}
              />
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}

// "I have it in another edition": one button per Copy that can count as the
// Volume, named by its Edition Line; while the Catalog is asked, a line that says so.
function OtherEditionChoices({
  volume,
  found,
  lineOf,
  saving,
  onPick,
}: {
  volume: number;
  found: Edition[] | undefined;
  lineOf: (edition: Edition) => string;
  saving: boolean;
  onPick: (edition: Edition) => void;
}) {
  if (!found) {
    return (
      <p class="series-hint" role="status" aria-busy="true">
        {t('series.other-edition-loading')}
      </p>
    );
  }
  if (found.length === 0) {
    return (
      <p class="series-hint" role="status">
        {t('series.other-edition-none', volume)}
      </p>
    );
  }
  return (
    <fieldset class="series-lines series-other-editions">
      <legend class="series-label">{t('series.other-edition-pick', volume)}</legend>
      <div class="series-switch-row">
        {found.map((edition) => {
          const name = lineOf(edition);
          // Two printings of one line: the ISBN tells them apart.
          const twice = found.some((other) => other !== edition && lineOf(other) === name);
          return (
            <button key={edition.isbn} class="button" type="button" disabled={saving} onClick={() => onPick(edition)}>
              {twice ? `${name} · ${t('book.isbn', edition.isbn)}` : name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

// The header picture: the Series logo when Wikidata has one (ATO-60), also in
// place of the latest Volume the reader owns; else, or when the logo does not
// load, the cover (the reader's Cover Photo first), with its halo and rings. The title stays text: the logo is decorative.
function SeriesPicture({ logo, cover, series, library }: { logo: string | null; cover: Edition; series: string; library: Library }) {
  const [failed, setFailed] = useState<string>();
  if (logo && failed !== logo) {
    return (
      <div class="series-logo">
        <img src={logo} alt="" decoding="async" onError={() => setFailed(logo)} />
      </div>
    );
  }
  return (
    <div class="series-stage">
      <span class="glow-halo" aria-hidden="true" />
      <span class="glow-ring glow-r1" aria-hidden="true" />
      <span class="glow-ring glow-r2" aria-hidden="true" />
      <span class="glow-ring glow-r3" aria-hidden="true" />
      <EditionCover library={library} class="series-cover" edition={cover} series={series} />
    </div>
  );
}

// The cover of one Edition (header, spine hover, Volume sheet); the default cover when it has none.
// The reader's Cover Photo shows in front of the Catalog cover (coverOf).
function EditionCover({ class: name, edition, series, library }: { class: string; edition: Edition; series: string; library: Library | undefined }) {
  return (
    <Cover
      class={name}
      src={library ? coverOf(edition, library) : coverUrl(edition)}
      title={edition.title}
      series={series}
      volumeTitle={edition.volumeTitle}
      volume={edition.volumes.length > 0 ? t('book.volumes', edition.volumes) : ''}
    />
  );
}

type PeekAlign = 'start' | 'center' | 'end';

// The cover shows centred above its spine, unless that puts it past an end of
// the spine row: then it lines up with that end, so the panel never cuts it.
function peekAlign(spine: HTMLElement): PeekAlign {
  const row = spine.closest('ol')!.getBoundingClientRect();
  const { left, right } = spine.getBoundingClientRect();
  const middle = (left + right) / 2;
  const half = peekWidth / 2;
  return middle - half < row.left ? 'start' : middle + half > row.right ? 'end' : 'center';
}

// The width of `.series-peek` (--series-thumb, theme.css).
const peekWidth = 96;

// The linked Edition, as its Edition Line lists it; undefined until the Catalog answers.
function linked(lines: Map<string, Edition[]>, isbn: string): Edition | undefined {
  return lines.get(isbn)?.find((each) => each.isbn === isbn);
}

function followOf(library: Library, edition: Edition | undefined): Follow | undefined {
  const series = edition?.series;
  return library.follows.find(({ rkey }) => isSeries(series, rkey))?.value;
}

// `tone`: the colour of ownership the number takes (Q8).
function Count({ value, label, tone }: { value: number; label: string; tone?: 'owned' | 'not-owned' }) {
  return (
    // The number shows above its label (CSS); a `dl` group keeps the term first.
    <div class="series-count" data-tone={tone}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Message({ text }: { text: string }) {
  return (
    <div class="series">
      <p class="series-message" role="status">
        {text}
      </p>
    </div>
  );
}

// While the Library loads; also the page's fallback before the island starts.
export function SeriesSkeleton() {
  return (
    <div class="series" aria-busy="true">
      <div class="series-head" aria-hidden="true">
        <div class="series-stage">
          <div class="book-cover series-cover skeleton" />
        </div>
        <div class="series-text">
          <div class="skeleton series-skeleton-title" />
          <div class="skeleton series-skeleton-line" />
        </div>
      </div>
    </div>
  );
}
