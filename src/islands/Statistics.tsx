// The Statistics screen, a Preact island (ADR 0019): the numbers of a period
// (a year, or All time) under a Label and "owned only", from the device copy
// of the Library and the Catalog facts of the device, so it opens offline.
// The period and the filters live in the URL (statistics-state.ts): each
// choice is a history entry, so Back and a reload keep them. Every number
// comes from src/lib/library/stats.ts; this file only renders them. The
// numbers that need no Catalog facts show as soon as the Library is read;
// Most read, Pages read and the owned Series wait for the facts (ATO-145).
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { openOwnSpace } from '../lib/auth/server-client';
import { onDevice } from '../lib/catalog/device';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { monthNames, pageFormat, pageLanguage, t } from '../lib/i18n/i18n';
import { dayOf } from '../lib/library/day';
import { deleteGoal, goalOf, saveGoal } from '../lib/library/goal';
import { labelsAtoZ, type Label } from '../lib/library/label';
import { savedText, sendWhenOnline } from '../lib/library/library';
import type { Saved } from '../lib/library/records';
import { undatedLibraryHref } from '../lib/library/library-state';
import { askedPeriod, offeredPeriods, readStatisticsQuery, statisticsSearch, type AskedStatistics } from '../lib/library/statistics-state';
import { volumeLine } from '../lib/library/browse';
import { bookHref } from '../lib/library/model';
import { dimensions, periodYear, statistics, type AddedCopy, type Dimension, type Period, type Statistics as Numbers, type StatsQuery } from '../lib/library/stats';
import { spaceErrorMessage, type Space } from '../lib/space/queued-store';
import { toast } from '../lib/toast';
import { Columns } from './charts/Columns';
import { RankedBars } from './charts/RankedBars';
import { ReadingGoal } from './ReadingGoal';
import { SharePicture } from './SharePicture';
import { Tile } from './charts/Tile';
import { useLibraryListing, type Listed, type ListingSources } from './library-listing';

// Where the screen reads from: the reader's Library store and the Catalog.
export type Sources = ListingSources;

const live: Sources = {
  open: async () => (await openOwnSpace())?.space,
  editions: (isbns, updated) => onDevice().editions(isbns, updated),
};

export default function StatisticsIsland() {
  return <Statistics sources={live} />;
}

export function Statistics({ sources }: { sources: Sources }) {
  const { read, message, editions, catalogReady, space, refresh } = useLibraryListing(sources, { labels: true, goals: true, waitForCatalog: false });
  const [asked, setAsked] = useState<AskedStatistics>(() => readStatisticsQuery(location.search));
  const [dimension, setDimension] = useState<Dimension>('series');

  // Back and Forward: the URL of the entry says the choice.
  useEffect(() => {
    const restore = () => setAsked(readStatisticsQuery(location.search));
    addEventListener('popstate', restore);
    return () => removeEventListener('popstate', restore);
  }, []);

  const shown = useMemo(() => {
    if (!read) return undefined;
    const language = pageLanguage();
    const today = new Date();
    // The Reading Goal of the year asked: a filter changes the count, never the goal.
    const count = (query: StatsQuery) =>
      statistics({ library: read.library, editions, labels: read.labels, query, language, today, goal: query.period === 'all' ? undefined : goalOf(read.goals, query.period)?.books });
    // A Label deleted since (on another device) is dropped.
    const label = read.labels.some(({ rkey }) => rkey === asked.label) ? asked.label : null;
    // All time first: it gives the years with a date, the default period, and the reads with a day.
    const all = count({ period: 'all', label, ownedOnly: asked.ownedOnly });
    const goalYears = read.goals.flatMap(({ value }) => (goalOf(read.goals, value.year) ? [value.year] : []));
    const offered = offeredPeriods(all, today.getFullYear(), goalYears);
    const query = { period: askedPeriod(asked.period, offered.years, offered.defaultPeriod), label, ownedOnly: asked.ownedOnly };
    return { query, all, years: offered.years, numbers: query.period === 'all' ? all : count(query) };
  }, [read, editions, asked]);

  if (message) {
    return (
      <div class="stats">
        <p class="stats-message" role="status">
          {message}
        </p>
      </div>
    );
  }
  if (!read || !shown) return <StatisticsSkeleton />;

  const { query, all, years, numbers } = shown;
  const choose = (part: Partial<StatsQuery>) => {
    const next = { ...query, ...part };
    history.pushState(history.state, '', statisticsSearch(next));
    setAsked(next);
  };
  const format = pageFormat();
  const year = periodYear(query.period);
  // No read has a day: the empty state says how to add days.
  const noDatedRead = all.read === all.undated.reads;
  // The columns show what has a day in the period: a read, or a Copy.
  const columns = numbers.columns.groups.some((group) => group.read + group.added > 0);
  // "Most read" ranks the reads of the period (in All time, the undated ones too).
  const ranked = dimensions.some((each) => numbers.mostRead[each].rows.length > 0);
  const labels = labelsAtoZ(read.labels, pageLanguage());

  return (
    <div class="stats">
      <div class="stats-filters">
        <div class="stats-periods" role="group" aria-label={t('stats.period')}>
          {(['all', ...years] as Period[]).map((period) => (
            <button key={period} class="chip" type="button" aria-pressed={period === query.period} onClick={() => choose({ period })}>
              {periodYear(period) ?? t('stats.all-time')}
            </button>
          ))}
        </div>
        <FilterSheet query={query} labels={labels} choose={choose} />
        <div class="stats-filters-wide">
          <Filters query={query} labels={labels} choose={choose} />
        </div>
      </div>

      <section class="stats-lead" aria-label={t('stats.in-short')}>
        <p class="stats-hero">
          <span class="stats-hero-value">{format(numbers.read)}</span>{' '}
          <span class="stats-hero-label">{t('stats.read-in', numbers.read, year)}</span>
        </p>
        {query.period !== 'all' && space && (
          // Keyed by the year: another year opens closed, with its own goal.
          <ReadingGoal key={query.period} year={query.period} progress={numbers.goal} save={(books) => saveReadingGoal(space, query.period as number, books, read.goals, refresh)} />
        )}
        <div class="stats-tiles">
          <Tile label={t('stats.added')} value={numbers.added} format={format} />
          <Tile label={t('stats.reading')} value={numbers.reading} format={format} />
          <Tile label={t('stats.owned-unread')} value={numbers.ownedUnread} format={format} />
          {!catalogReady && numbers.read > 0 && <div class="skeleton stats-skeleton-tile" aria-hidden="true" />}
          {catalogReady && numbers.pagesRead && (
            <Tile label={t(numbers.pagesRead.atLeast ? 'stats.pages-read-at-least' : 'stats.pages-read')} value={numbers.pagesRead.pages} format={format} />
          )}
        </div>
      </section>

      {noDatedRead && <p class="card stats-empty">{t('stats.empty')}</p>}
      {columns && (
        <Columns
          // A new period starts on its own picked group.
          key={String(query.period)}
          title={t(numbers.columns.scale === 'month' ? 'stats.by-month' : 'stats.by-year')}
          scale={numbers.columns.scale}
          groups={numbers.columns.groups.map(({ at }) => groupNames(at))}
          series={[
            { label: t('stats.read'), values: numbers.columns.groups.map((group) => group.read) },
            { label: t('stats.added'), values: numbers.columns.groups.map((group) => group.added) },
          ]}
          picked={pickedGroup(numbers, query.period)}
          format={format}
          detail={
            numbers.columns.scale === 'month'
              ? (at) => {
                  const month = numbers.columns.groups[at];
                  return month && <AddedIn month={groupNames(month.at).name} copies={numbers.addedCopies.filter(({ day }) => day.startsWith(month.at))} />;
                }
              : undefined
          }
        />
      )}

      <div class="stats-parts">
        {catalogReady ? (
          ranked && <MostRead numbers={numbers} dimension={dimension} onDimension={setDimension} />
        ) : (
          numbers.read > 0 && (
            <section aria-label={t('stats.most-read')} aria-busy="true">
              <div class="skeleton stats-skeleton-chart" aria-hidden="true" />
            </section>
          )
        )}
        <RankedBars
          title={t('stats.library-today')}
          nameHead={t('stats.status')}
          valueHead={t('stats.works')}
          rows={numbers.libraryToday.map(({ status, count }) => ({ name: t(`status.${status}`), value: count }))}
          // The line counts Series, a Catalog fact: none until the facts come.
          note={catalogReady ? t('stats.owned-line', numbers.owned.copies, numbers.owned.series, numbers.owned.readNotOwned) : undefined}
          format={format}
        />

        <Ratings ratings={numbers.ratings} />

        <section class="stats-loans" aria-labelledby="stats-loans">
          <h2 class="small-heading" id="stats-loans">
            {t('stats.loans')}
          </h2>
          <dl class="card stats-numbers">
            <div>
              <dt>{t('stats.lent-now')}</dt>
              <dd>{format(numbers.loans.lentNow)}</dd>
            </div>
            <div>
              <dt>{year ? t('stats.loans-in', year) : t('stats.loans-all')}</dt>
              <dd>{format(numbers.loans.started)}</dd>
            </div>
            <div>
              <dt>{t('stats.average-days')}</dt>
              <dd>{numbers.loans.averageDays === null ? t('stats.no-average') : format(numbers.loans.averageDays)}</dd>
            </div>
          </dl>
        </section>
      </div>

      {numbers.undated.reads + numbers.undated.copies > 0 && (
        <p class="stats-undated">
          <span>{t('stats.undated', numbers.undated.reads, numbers.undated.copies)}</span>
          <a href={undatedLibraryHref(query)}>{t('stats.add-dates')}</a>
        </p>
      )}

      {/* Share, the main action of the page: the picture of these numbers (CORE-149). */}
      <SharePicture
        numbers={numbers}
        period={query.period}
        filters={{ label: read.labels.find(({ rkey }) => rkey === query.label)?.value.name ?? null, ownedOnly: query.ownedOnly }}
      />
    </div>
  );
}

// Saves or clears (no `books`) the Reading Goal of a year, says how it went,
// and sends it later when the device is offline.
async function saveReadingGoal(space: Space, year: number, books: number | undefined, goals: Listed['goals'], refresh: () => Promise<void>) {
  try {
    const state = books === undefined ? await deleteGoal(space, year) : await saveGoal(space, year, books, new Date(), goalOf(goals, year));
    toast(await savedText(space, state), { error: state === 'refused' });
    if (state === 'waiting')
      sendWhenOnline(
        space,
        () => {
          reportNetwork(true);
          reportWaiting(0);
          toast(t('saved.sent'));
        },
        (error) => toast(spaceErrorMessage(error), { error: true }),
      );
  } catch (error) {
    toast(spaceErrorMessage(error), { error: true });
  } finally {
    await refresh();
  }
}

// The Copies added in the picked month, each with its Book page, where the
// reader corrects or removes a wrong day (ADR 0019). None: no list.
function AddedIn({ month, copies }: { month: string; copies: AddedCopy[] }) {
  if (copies.length === 0) return null;
  const date = new Intl.DateTimeFormat(pageLanguage(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <div class="chart-detail">
      <h3 class="small-heading">{t('stats.added-in', month)}</h3>
      <ul class="chart-detail-list">
        {copies.map((copy, at) => (
          <li key={at}>
            <a href={bookHref(copy.work)}>{[copy.title, volumeLine(copy)].filter(Boolean).join(', ')}</a>
            <span>{date.format(new Date(copy.day))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// "2026-11": "N" under the column, "November 2026" in the readout and the
// table; "2026": the year. Month names come from the page language (Intl).
function groupNames(at: string): { label: string; name: string } {
  return at.length === 4 ? { label: at, name: at } : monthNames(at, pageLanguage());
}

// The month of today in the current year; else the last group.
function pickedGroup(numbers: Numbers, period: Period): number {
  // "2026-11": the month of the day on the device.
  const month = dayOf(new Date()).slice(0, 7);
  const at = period === Number(month.slice(0, 4)) ? numbers.columns.groups.findIndex((group) => group.at === month) : -1;
  return at >= 0 ? at : numbers.columns.groups.length - 1;
}

function MostRead({ numbers, dimension, onDimension }: { numbers: Numbers; dimension: Dimension; onDimension: (dimension: Dimension) => void }) {
  const { rows, outside } = numbers.mostRead[dimension];
  const note = outside > 0 ? t(`stats.outside.${dimension}`, outside) : rows.length === 0 ? t('stats.most-read-none') : undefined;
  return (
    <RankedBars title={t('stats.most-read')} nameHead={t(`stats.dimension.${dimension}`)} valueHead={t('stats.read')} rows={rows} note={note} format={pageFormat()}>
      {/* One icon per choice, named for screen readers and as a tooltip; the
          name of the current one stays on the page, for a sighted reader. */}
      <div class="stats-most-read-by">
        <div class="segmented" role="radiogroup" aria-label={t('stats.most-read-by')}>
          {dimensions.map((each) => (
            <label key={each} class="segment stats-dimension" title={t(`stats.dimension.${each}`)}>
              <input type="radio" name="stats-dimension" value={each} checked={each === dimension} onChange={() => onDimension(each)} />
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {dimensionIcons[each]}
              </svg>
              <span class="visually-hidden">{t(`stats.dimension.${each}`)}</span>
            </label>
          ))}
        </div>
        <span class="stats-dimension-name" aria-hidden="true">
          {t(`stats.dimension.${dimension}`)}
        </span>
      </div>
    </RankedBars>
  );
}

// Lucide icons (https://lucide.dev, ISC): layers (as the Series of the
// Landing page), user-pen, tag (as Label in Select), building.
const dimensionIcons: Record<Dimension, ComponentChildren> = {
  series: (
    <>
      <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />
      <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />
      <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />
    </>
  ),
  authors: (
    <>
      <path d="M11.5 15H7a4 4 0 0 0-4 4v2" />
      <path d="M21.378 16.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />
      <circle cx="10" cy="7" r="4" />
    </>
  ),
  labels: (
    <>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
    </>
  ),
  publishers: (
    <>
      <path d="M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01" />
      <path d="M9 22v-3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" />
      <rect x="4" y="2" width="16" height="20" rx="2" />
    </>
  ),
};

// My ratings (ATO-239): the average and one bar per whole star of the Works
// read in the period, and how many have no rating. No rated Work: that line
// only; no read: nothing. The reader's own screen only (not the Profile).
function Ratings({ ratings: { average, stars, unrated } }: { ratings: Numbers['ratings'] }) {
  const note = unrated > 0 ? t('stats.unrated', unrated) : undefined;
  if (average === null) {
    return note ? (
      <section class="stats-ratings" aria-labelledby="stats-ratings">
        <h2 class="small-heading" id="stats-ratings">
          {t('stats.ratings')}
        </h2>
        <p class="card stats-empty">{note}</p>
      </section>
    ) : null;
  }
  return (
    <RankedBars
      title={t('stats.ratings')}
      nameHead={t('stats.rating')}
      valueHead={t('stats.works')}
      rows={stars.map(({ stars, count }) => ({ name: t('stats.rating-stars', stars), value: count }))}
      note={note}
    >
      <p class="stats-rating-average">{t('stats.ratings-average', average)}</p>
    </RankedBars>
  );
}

interface FiltersProps {
  query: StatsQuery;
  labels: Saved<Label>[];
  choose: (part: Partial<StatsQuery>) => void;
}

// One Label at a time (a second tap turns it off), and "Owned only".
function Filters({ query, labels, choose }: FiltersProps) {
  return (
    <div class="stats-filter-chips">
      {labels.length > 0 && (
        <div class="stats-chip-row" role="group" aria-label={t('stats.label')}>
          <span class="stats-filter-name" aria-hidden="true">
            {t('stats.label')}
          </span>
          {labels.map(({ rkey, value }) => (
            <button key={rkey} class="chip" type="button" aria-pressed={query.label === rkey} onClick={() => choose({ label: query.label === rkey ? null : rkey })}>
              {value.name}
            </button>
          ))}
        </div>
      )}
      <button class="chip" type="button" aria-pressed={query.ownedOnly} onClick={() => choose({ ownedOnly: !query.ownedOnly })}>
        {t('stats.owned-only')}
      </button>
    </div>
  );
}

// The phone: the filters open in a sheet from a "Filter" button that shows
// how many are on. Desktop shows them in the row (CSS).
function FilterSheet(props: FiltersProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const on = [props.query.label, props.query.ownedOnly].filter(Boolean).length;
  return (
    <>
      <button class="button stats-filter-button" type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <span>{t('stats.filter')}</span>
        {on > 0 && (
          <span class="stats-badge">
            <span aria-hidden="true">{on}</span>
            <span class="visually-hidden">{t('stats.filters-on', on)}</span>
          </span>
        )}
      </button>
      {/* A tap on the backdrop closes it, as Escape does. */}
      <dialog
        ref={dialog}
        class="stats-sheet"
        aria-label={t('stats.filter')}
        onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      >
        <Filters {...props} />
        <button class="button button-main" type="button" onClick={() => dialog.current?.close()}>
          {t('stats.done')}
        </button>
      </dialog>
    </>
  );
}

// While the Library loads; also the page's fallback before the island starts.
export function StatisticsSkeleton() {
  return (
    <div class="stats" aria-busy="true">
      <div class="skeleton stats-skeleton-hero" aria-hidden="true" />
      <div class="stats-tiles" aria-hidden="true">
        {[0, 1, 2].map((each) => (
          <div key={each} class="skeleton stats-skeleton-tile" />
        ))}
      </div>
      <div class="skeleton stats-skeleton-chart" aria-hidden="true" />
    </div>
  );
}
