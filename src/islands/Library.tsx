// The Library screen, a Preact island (ADR 0014): every book in Grid, List
// (LibraryList.tsx) or Cover flow (LibraryCoverFlow.tsx), under one toolbar
// (search, Search in, Sort, filters, count, Clear all, the Books / Series
// switch and the mode switch, one icon on the phone).
// The filters open in a sheet: from the bottom on the phone, from the right on
// desktop (ATO-257); the filters on show as chips under the toolbar. "Select" starts bulk select
// (src/islands/Selection.tsx): a tap picks a book instead of opening it.
// The rules are in src/lib/library/browse.ts; this file only renders them.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { openOwnSpace } from '../lib/auth/server-client';
import { onDevice } from '../lib/catalog/device';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { browse, clearAll, libraryBooks, liveQuery, searchIns, sorts, volumeLine, type Browsed, type LibraryBook, type LibraryQuery, type SearchIn, type SortBy } from '../lib/library/browse';
import type { FlowMove } from '../lib/library/flow';
import { letterGroups } from '../lib/library/letters';
import { savedLibraryState, type KeptWindow, type LibraryState } from '../lib/library/library-state';
import { groupings, modes, readGrouping, readMode, saveGrouping, saveMode, type Grouping, type Mode } from '../lib/library/mode';
import { bookHref, bookIsbns, coverOf, workEdition, type Library as LibraryRecords } from '../lib/library/model';
import { seriesHref } from '../lib/library/series';
import { librarySeries, seriesCards, type LibrarySeries } from '../lib/library/series-mode';
import { Chunks, useBookWindow, type WindowKeep } from './book-window';
import { Cover } from './Cover';
import { EmptyState } from './EmptyState';
import { HiddenSwitch } from './Hidden';
import { LibraryCoverFlow } from './LibraryCoverFlow';
import { useLibraryListing, type ListingSources } from './library-listing';
import { LetterIndex, LibraryList } from './LibraryList';
import { NotOwnedChip } from './NotOwnedChip';
import { liveSelection, SelectionBar, type PickedBook, type SelectionSources } from './Selection';

// Where the screen reads from: the reader's Library store and the Catalog.
export interface Sources extends ListingSources {
  selection?: SelectionSources;
}

const live: Sources = {
  open: async () => (await openOwnSpace())?.space,
  editions: (isbns, updated) => onDevice().editions(isbns, updated),
  selection: liveSelection,
};

export default function LibraryIsland() {
  return <Library sources={live} />;
}

// The phone frame ends at 960 px (docs/design/ui-direction.md).
const desktop = '(min-width: 960px)';

// The Library state of this history entry (src/lib/library/library-state.ts),
// so the way back from a Book or a Series finds the Library as it was. Other
// keys of the entry stay.
const entry = (): Record<string, unknown> => (typeof history.state === 'object' && history.state !== null ? (history.state as Record<string, unknown>) : {});
// A new entry starts from its address: the "Add dates" link of Statistics sets "No date".
const savedState = () => savedLibraryState(entry().library, location.search);
const remember = (part: Partial<LibraryState>) => history.replaceState({ ...entry(), library: { ...savedState(), ...part } }, '');
// Phone: the page scrolls. Desktop: the panel of AppShell does.
const panel = () => document.querySelector('[data-frame="panel"]');

export function Library({ sources }: { sources: Sources }) {
  // The Labels too: the Library shows and filters by them.
  const { read, message, editions, space, refresh } = useLibraryListing(sources, { labels: true });
  const [saved] = useState(savedState);
  const [asked, setQuery] = useState<LibraryQuery>(saved.query);
  // Where the reader moved the Cover flow to (src/lib/library/flow.ts).
  const [moved, setMoved] = useState<FlowMove | undefined>(saved.flow);
  const [grouping, setGrouping] = useState<Grouping>(readGrouping);
  const [mode, setMode] = useState<Mode>(readMode);
  const wide = useMedia(desktop);
  // Bulk select: on or off, and the Works picked, in the order of the taps.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  // Phone: the search field opens from an icon, so the row keeps room for its
  // buttons. Open at the start when the history entry has a search.
  const [searchOpen, setSearchOpen] = useState(saved.query.text !== '');
  const searchField = useRef<HTMLInputElement>(null);
  // A tap opened the field: focus it in the same task as the tap, so the phone keyboard opens.
  const openedByTap = useRef(false);
  useLayoutEffect(() => {
    if (!searchOpen || !openedByTap.current) return;
    openedByTap.current = false;
    searchField.current?.focus();
  }, [searchOpen]);

  useEffect(() => remember({ query: asked, flow: moved }), [asked, moved]);

  // The heights of the chunks of books now, kept with the scroll; the saved ones for the way back.
  const heights = useRef<KeptWindow | undefined>(undefined);
  const bookWindow: WindowKeep = { kept: heights, saved: saved.window };

  // The scroll is the island's to put back, once the books are drawn.
  // Kept as the page goes: at `pageswap` where there is one, since Chrome makes
  // the page shorter by `pagehide` during a page transition, which cuts the
  // scroll; at `pagehide` in a browser with no `pageswap`.
  useEffect(() => {
    history.scrollRestoration = 'manual';
    let kept = false;
    const keep = () => {
      if (kept) return;
      kept = true;
      remember({ scroll: { page: scrollY, panel: panel()?.scrollTop ?? 0 }, window: heights.current });
    };
    // Back from the back/forward cache: the next departure keeps the scroll again.
    const shown = () => (kept = false);
    addEventListener('pageswap', keep);
    addEventListener('pagehide', keep);
    addEventListener('pageshow', shown);
    return () => {
      removeEventListener('pageswap', keep);
      removeEventListener('pagehide', keep);
      removeEventListener('pageshow', shown);
    };
  }, []);
  // Before the first paint with the books: the cover of a Book flying home
  // (src/lib/page-transition.ts) lands in its slot only if the slot is in sight.
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    if (!read || scrolled.current) return;
    scrolled.current = true;
    scrollTo(0, saved.scroll.page);
    panel()?.scrollTo(0, saved.scroll.panel);
  }, [read, saved]);

  const books = useMemo(() => read && libraryBooks(read.library, editions, read.labels), [read, editions]);
  const series = useMemo(() => read && books && librarySeries(books, read.library, editions), [read, books, editions]);

  if (message) {
    return (
      <div class="library">
        <p class="library-message" role="status">
          {message}
        </p>
      </div>
    );
  }
  if (!read || !books || !series) return <LibrarySkeleton />;
  if (books.length === 0) {
    return (
      <div class="library">
        <EmptyState text={t('library.empty')} action={t('book.add-a-book')} href="/check" />
      </div>
    );
  }

  // What the reader asked for, less a Label deleted since: the badge, the chips and the books read one query.
  const query = liveQuery(asked, read.labels);
  const found = browse(books, read.labels, query, pageLanguage());
  // Grid, List or Cover flow is for Books. Series show as a grid of cards, with
  // no mode switch and no letter index; the mode is kept for the way back.
  const byBooks = grouping === 'books';
  const listed = byBooks && mode === 'list' ? letterGroups(found.books, query.sort, pageLanguage()) : undefined;
  const choose = (chosen: Mode) => {
    saveMode(chosen);
    setMode(chosen);
  };
  // Desktop: a switch with the three words. Phone: one icon (CORE-110).
  const modeSwitch =
    byBooks &&
    (wide ? (
      <Segmented name="library-mode" label={t('library.mode')} choices={modes} chosen={mode} text={(each) => t(`library.mode.${each}`)} onChange={choose} />
    ) : (
      <ModeMenu mode={mode} onChange={choose} />
    ));
  const change = (part: Partial<LibraryQuery>) => setQuery({ ...query, ...part });
  const clear = () => setQuery(clearAll(query));
  // Phone: closing the field also clears its text, so no search stays on out of sight.
  const toggleSearch = () => {
    if (searchOpen) change({ text: '' });
    openedByTap.current = !searchOpen;
    setSearchOpen(!searchOpen);
  };
  // Series mode counts its cards, out of the Series of the whole Library (CORE-116).
  const cards = grouping === 'series' && seriesCards(found.books, series, query.sort, pageLanguage());
  const shown = cards ? cards.length : found.books.length;
  // The count shows only while a search or a filter is on (CORE-110). Its live
  // region stays, empty and hidden, so a screen reader hears the first count.
  const count = (
    <p class={found.filtered ? 'library-count' : 'visually-hidden'} role="status">
      {found.filtered && (cards ? t('library.count-series', shown, new Set(series.values()).size, true) : t('library.count', shown, found.total, true))}
    </p>
  );
  const on = filtersOn(query, found);
  const anyOn = found.filtered || on.length > 0;
  const clearButton = anyOn && (
    <button class="button button-quiet library-clear" type="button" onClick={clear}>
      {t('library.clear-all')}
    </button>
  );
  // Books / Series: kept on the device, so the Library opens the way the reader left it.
  const group = (chosen: Grouping) => {
    saveGrouping(chosen);
    setGrouping(chosen);
  };
  const groupingSwitch = <Segmented name="library-grouping" label={t('library.grouping')} choices={groupings} chosen={grouping} text={(each) => t(`library.grouping.${each}`)} onChange={group} />;
  const pick = (work: string) => setSelected(selected.includes(work) ? selected.filter((each) => each !== work) : [...selected, work]);
  const picked = selected.map((work): PickedBook => ({ work, isbn: bookIsbns(work, read.library)[0] ?? '', edition: workEdition(work, read.library, editions) }));
  // Phone: an icon, as the search and the mode, so the row fits a 360 px screen in French.
  const selectButton =
    !selecting &&
    (wide ? (
      <button class="button button-quiet" type="button" onClick={() => setSelecting(true)}>
        {t('select.start')}
      </button>
    ) : (
      <button class="icon-button library-select-start" type="button" aria-label={t('select.start')} onClick={() => setSelecting(true)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          {selectIcon}
        </svg>
      </button>
    ));

  const searchInput = (
    <div class="library-search">
      <label class="visually-hidden" for="library-search">
        {t('library.search')}
      </label>
      <input
        ref={searchField}
        class="field"
        id="library-search"
        type="search"
        autoComplete="off"
        placeholder={t('library.search-placeholder')}
        value={query.text}
        onInput={(event) => change({ text: event.currentTarget.value })}
        onKeyDown={(event) => !wide && event.key === 'Escape' && toggleSearch()}
      />
    </div>
  );

  return (
    <div class="library">
      <div class="library-toolbar">
        {/* Cobalt blobs behind the top of the screen, never behind the books (ui-direction Q9). */}
        <div class="glow library-glow" aria-hidden="true">
          <span class="glow-blob glow-b1 library-b1" />
          <span class="glow-blob glow-b2 library-b2" />
          <span class="glow-blob glow-b3 library-b3" />
        </div>
        {!wide && groupingSwitch}
        <div class="library-search-row">
          {wide ? (
            <>
              {searchInput}
              {groupingSwitch}
              <SortSelect query={query} change={change} quiet />
            </>
          ) : (
            <button class="icon-button library-search-toggle" type="button" aria-label={t(searchOpen ? 'library.search-close' : 'library.search-open')} onClick={toggleSearch}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {searchOpen ? closeIcon : searchIcon}
              </svg>
            </button>
          )}
          <Sheet query={query} found={found} change={change} on={on.length} wide={wide} show={cards ? t('library.show-series', shown) : t('library.show', shown)} />
          {modeSwitch}
          {selectButton}
        </div>
        {!wide && searchOpen && searchInput}
        {/* The filters on, each a chip that removes it, then the count and Clear all: only while one is on. */}
        <div class={anyOn ? 'library-count-row' : 'visually-hidden'}>
          {on.map(({ name, off }) => (
            <button key={Object.keys(off)[0]} class="chip library-on" type="button" aria-label={t('library.remove-filter', name)} onClick={() => change(off)}>
              <span class="library-chip-name">{name}</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {closeIcon}
              </svg>
            </button>
          ))}
          {count}
          {clearButton}
        </div>
        {listed && <LetterIndex index={listed.index} />}
      </div>

      {shown === 0 && !found.filtered ? (
        // Series mode with no book in a Series: nothing to clear.
        <p class="library-message">{t('library.no-series')}</p>
      ) : shown === 0 ? (
        <div class="library-no-match">
          <p>{t(cards ? 'library.no-series-match' : 'library.no-match')}</p>
          <button class="button" type="button" onClick={clear}>
            {t('library.clear-all')}
          </button>
        </div>
      ) : selecting ? (
        // Bulk select: the books the filter shows, in a grid whatever the mode, each a toggle.
        <BookGrid name="select" books={found.books} keep={bookWindow}>
          {(book) => <Book key={book.work} book={book} picked={selected.includes(book.work)} onPick={() => pick(book.work)} />}
        </BookGrid>
      ) : cards ? (
        <ul class="library-grid">
          {cards.map((each) => (
            <SeriesCard key={`series ${each.cover.isbn}`} series={each} library={read.library} />
          ))}
        </ul>
      ) : listed ? (
        <LibraryList groups={listed.groups} sort={query.sort} keep={bookWindow} />
      ) : mode === 'flow' ? (
        <LibraryCoverFlow books={found.books} moved={moved} onMove={setMoved} wide={wide} />
      ) : (
        <BookGrid name="grid" books={found.books} keep={bookWindow}>
          {(book) => <Book key={book.work} book={book} />}
        </BookGrid>
      )}
      {selecting && space && (
        <SelectionBar
          picked={picked}
          onAll={() => setSelected([...new Set([...selected, ...found.books.map(({ work }) => work)])])}
          onDone={() => {
            setSelecting(false);
            setSelected([]);
          }}
          space={space}
          library={read.library}
          // After Move to Series: the Catalog's new answers, so the books show their new Series.
          onSaved={refresh}
          sources={sources.selection ?? liveSelection}
        />
      )}
    </div>
  );
}

interface ControlsProps {
  query: LibraryQuery;
  found: Browsed;
  change: (part: Partial<LibraryQuery>) => void;
}

// The filters on, in the order of the sheet: each its name and what turns it off.
// Sort is not one: it never hides a book.
interface FilterOn {
  name: string;
  off: Partial<LibraryQuery>;
}
function filtersOn(query: LibraryQuery, found: Browsed): FilterOn[] {
  const { searchIn, author, series, status, owned, label, rating, undated, catalogKnows } = query;
  const each: (FilterOn | false)[] = [
    searchIn !== 'all' && { name: t('library.search-in-on', t(`library.search-in.${searchIn}`)), off: { searchIn: 'all' } },
    author !== null && { name: author, off: { author: null } },
    series !== null && { name: series, off: { series: null } },
    status !== null && { name: t(`status.${status}`), off: { status: null } },
    owned !== null && { name: t(owned ? 'library.owned' : 'library.not-owned'), off: { owned: null } },
    label !== null && { name: found.labels.find((each) => each.label === label)?.name ?? '', off: { label: null } },
    rating !== null && { name: rating === 'none' ? t('library.no-rating') : t('library.rating-at-least', rating), off: { rating: null } },
    undated && { name: t('library.undated'), off: { undated: false } },
    catalogKnows && { name: t('library.catalog-knows'), off: { catalogKnows: false } },
  ];
  return each.filter((filter) => filter !== false);
}

// Search in, Sort (on the phone only: desktop keeps it in the toolbar), the
// author and Series filters, and the chips: in the sheet.
function Controls({ query, found, change, sort }: ControlsProps & { sort: boolean }) {
  // With no search or filter on, each count is the Library itself: none shows (CORE-110).
  const shown = (count: number) => (found.filtered ? count : undefined);
  return (
    <div class="library-controls">
      <div class="library-selects">
        <Select id="library-search-in" label={t('library.search-in')} value={query.searchIn} onChange={(value) => change({ searchIn: value as SearchIn })}>
          {searchIns.map((each) => (
            <option key={each} value={each}>
              {t(`library.search-in.${each}`)}
            </option>
          ))}
        </Select>
        {sort && <SortSelect query={query} change={change} />}
        <Select id="library-author" label={t('library.author')} value={query.author ?? ''} onChange={(value) => change({ author: value || null })}>
          <option value="">{t('library.any-author')}</option>
          {found.authors.map((each) => (
            <option key={each} value={each}>
              {each}
            </option>
          ))}
        </Select>
        <Select id="library-series" label={t('library.series')} value={query.series ?? ''} onChange={(value) => change({ series: value || null })}>
          <option value="">{t('library.any-series')}</option>
          {found.series.map((each) => (
            <option key={each} value={each}>
              {each}
            </option>
          ))}
        </Select>
      </div>
      <div class="library-chips" role="group" aria-label={t('library.status')}>
        {found.statuses.map(({ status, count }) => (
          <Chip key={status ?? 'all'} name={status ? t(`status.${status}`) : t('library.all-statuses')} count={shown(count)} pressed={query.status === status} onClick={() => change({ status })} />
        ))}
      </div>
      <div class="library-chips" role="group" aria-label={t('library.ownership')}>
        {found.owned.map(({ owned, count }) => (
          <Chip
            key={String(owned)}
            name={owned === null ? t('library.all-owned') : t(owned ? 'library.owned' : 'library.not-owned')}
            count={shown(count)}
            pressed={query.owned === owned}
            onClick={() => change({ owned })}
          />
        ))}
      </div>
      {/* Labels are made on the Book page (CORE-35); with none, no row. */}
      {found.labels.length > 1 && (
        <div class="library-chips" role="group" aria-label={t('library.label')}>
          {found.labels.map(({ label, name, count }) => (
            <Chip key={label ?? 'all'} name={label ? name : t('library.all-labels')} count={shown(count)} pressed={query.label === label} onClick={() => change({ label })} />
          ))}
        </div>
      )}
      {/* My rating (ATO-239): a minimum of whole stars, or the books read with no rating. With no rated book the other filters leave, no row, as "No date". */}
      {(found.ratings.some(({ rating, count }) => rating === 1 && count > 0) || query.rating !== null) && (
        <div class="library-chips" role="group" aria-label={t('library.rating')}>
          {found.ratings.map(({ rating, count }) => (
            <Chip
              key={String(rating)}
              name={rating === null ? t('library.any-rating') : rating === 'none' ? t('library.no-rating') : t('library.rating-at-least', rating)}
              count={shown(count)}
              pressed={query.rating === rating}
              onClick={() => change({ rating })}
            />
          ))}
        </div>
      )}
      {/* "No date" (ATO-144): its count shows even with no filter on, as it is not the Library itself; with none to date, no row. */}
      {(found.undated > 0 || query.undated) && (
        <div class="library-chips" role="group" aria-label={t('library.dates')}>
          <Chip name={t('library.undated')} count={found.undated} pressed={query.undated} onClick={() => change({ undated: !query.undated })} />
        </div>
      )}
      {/* "Catalog knows" (ATO-35): typed books the Catalog knows now, each moved from its Book page; with none, no row. */}
      {(found.catalogKnows > 0 || query.catalogKnows) && (
        <div class="library-chips" role="group" aria-label={t('library.catalog')}>
          <Chip name={t('library.catalog-knows')} count={found.catalogKnows} pressed={query.catalogKnows} onClick={() => change({ catalogKnows: !query.catalogKnows })} />
        </div>
      )}
      {query.label && <HiddenSwitch kind="label" id={query.label} name={() => found.labels.find(({ label }) => label === query.label)?.name ?? ''} />}
    </div>
  );
}

function SortSelect({ query, change, quiet = false }: Pick<ControlsProps, 'query' | 'change'> & { quiet?: boolean }) {
  return (
    <Select id={quiet ? 'library-sort-bar' : 'library-sort'} label={t('library.sort')} quiet={quiet} value={query.sort} onChange={(value) => change({ sort: value as SortBy })}>
      {sorts.map((each) => (
        <option key={each} value={each}>
          {t(`library.sort.${each}`)}
        </option>
      ))}
    </Select>
  );
}

// One button opens the controls in a sheet; its badge counts the filters on (`on`).
// Phone: an icon, as the other buttons of the row; the sheet comes from the bottom.
// Desktop: the icon and "Filters" (Sort stays in the toolbar); the sheet comes from the right.
// `show`: its button, which says how many books or Series show.
function Sheet({ query, found, change, on, wide, show }: ControlsProps & { on: number; wide: boolean; show: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const name = t(wide ? 'library.more-filters' : 'library.filters');
  return (
    <>
      <button class={wide ? 'button button-quiet library-filters' : 'icon-button library-filters'} type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          {filtersIcon}
        </svg>
        <span class={wide ? undefined : 'visually-hidden'}>{name}</span>
        {on > 0 && (
          <span class="library-badge">
            <span aria-hidden="true">{on}</span>
            <span class="visually-hidden">{t('library.filters-on', on)}</span>
          </span>
        )}
      </button>
      {/* A tap on the backdrop closes it, as Escape does. */}
      <dialog
        ref={dialog}
        class="library-sheet"
        aria-label={name}
        onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      >
        <Controls query={query} found={found} change={change} sort={!wide} />
        <button class="button button-main library-show" type="button" onClick={() => dialog.current?.close()}>
          {show}
        </button>
      </dialog>
    </>
  );
}

// `quiet`: the label for screen readers only, so the select fits a toolbar row.
function Select({ id, label, quiet = false, value, onChange, children }: { id: string; label: string; quiet?: boolean; value: string; onChange: (value: string) => void; children: ComponentChildren }) {
  return (
    <div class="library-select">
      <label class={quiet ? 'visually-hidden' : undefined} for={id}>
        {label}
      </label>
      <select class="field" id={id} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {children}
      </select>
    </div>
  );
}

function Chip({ name, count, pressed, onClick }: { name: string; count: number | undefined; pressed: boolean; onClick: () => void }) {
  return (
    <button class="chip library-chip" type="button" aria-pressed={pressed} onClick={onClick}>
      <span class="library-chip-name">{name}</span>
      {count !== undefined && <span class="library-chip-count">{count}</span>}
    </button>
  );
}

// One choice among a few: the Books / Series switch and, on desktop, the Grid /
// List / Cover flow switch. Desktop: in the search row. Phone: Books / Series
// is a row of its own.
function Segmented<Choice extends string>({
  name,
  label,
  choices,
  chosen,
  text,
  onChange,
}: {
  name: string;
  label: string;
  choices: readonly Choice[];
  chosen: Choice;
  text: (choice: Choice) => string;
  onChange: (choice: Choice) => void;
}) {
  return (
    <div class="segmented library-switch" role="radiogroup" aria-label={label}>
      {choices.map((each) => (
        <label key={each} class="segment">
          <input type="radio" name={name} value={each} checked={chosen === each} onChange={() => onChange(each)} />
          <span>{text(each)}</span>
        </label>
      ))}
    </div>
  );
}

// The phone: Grid / List / Cover flow in the search row, as one icon, the
// mode's own. A tap opens the system menu of a native select, as the Reading
// Status chip does (CORE-105); a screen reader hears "View, Grid".
function ModeMenu({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <span class="icon-button library-view">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {modeIcons[mode]}
      </svg>
      <select
        aria-label={t('library.mode')}
        value={mode}
        onChange={(event) => {
          const chosen = modes.find((each) => each === event.currentTarget.value);
          if (chosen) onChange(chosen);
        }}
      >
        {modes.map((each) => (
          <option key={each} value={each}>
            {t(`library.mode.${each}`)}
          </option>
        ))}
      </select>
    </span>
  );
}

// Lucide's search and x (https://lucide.dev, ISC): the phone's search toggle; x also removes a filter on.
const searchIcon = (
  <>
    <path d="m21 21-4.34-4.34" />
    <circle cx="11" cy="11" r="8" />
  </>
);
const closeIcon = <path d="M18 6 6 18M6 6l12 12" />;
// Lucide's sliders-horizontal (https://lucide.dev, ISC): Sort and filter, Filters on desktop.
const filtersIcon = <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />;
// Lucide's square-check-big (https://lucide.dev, ISC): the phone's Select.
const selectIcon = (
  <>
    <path d="M21 10.656V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12.344" />
    <path d="m9 11 3 3L22 4" />
  </>
);

// Lucide's layout-grid, list and gallery-horizontal (https://lucide.dev, ISC),
// drawn here: an island cannot use the Astro icons of src/components/icons.ts.
const modeIcons: Record<Mode, ComponentChildren> = {
  grid: (
    <>
      <rect width="7" height="7" x="3" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="14" rx="1" />
      <rect width="7" height="7" x="3" y="14" rx="1" />
    </>
  ),
  list: <path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13" />,
  flow: (
    <>
      <path d="M2 3v18M22 3v18" />
      <rect width="12" height="18" x="6" y="3" rx="2" />
    </>
  ),
};

// Grid, and bulk select: the covers near the screen only (book-window.tsx).
function BookGrid({ name, books, keep, children }: { name: string; books: LibraryBook[]; keep: WindowKeep; children: (book: LibraryBook) => ComponentChildren }) {
  const { root, groups } = useBookWindow(name, [books], { rows: 8, guess: 240, ...keep });
  return (
    <div class="library-chunks" ref={root}>
      <Chunks chunks={groups[0] ?? []} class="library-grid" item={children} />
    </div>
  );
}

// In bulk select (`onPick`), a toggle that picks the book instead of a link to it.
function Book({ book, picked, onPick }: { book: LibraryBook; picked?: boolean; onPick?: () => void }) {
  const volume = volumeLine(book);
  const line = [volume, book.authors.join(', ')].filter(Boolean).join(' · ');
  // Read with no Copy: a grey cover and the mark in the "not owned" colour (CORE-100, Q8).
  const name = book.owned ? 'library-book' : 'library-book library-not-owned';
  const content = (
    <>
      <Cover class="library-cover" src={book.cover} title={book.title} series={book.series} volumeTitle={book.volumeTitle} volume={volume} />
      <span class="library-book-title">{book.title}</span>
      {line && <span class="library-book-line">{line}</span>}
      {!book.owned && <NotOwnedChip class="library-book-mark" label={t('library.not-owned')} />}
    </>
  );
  return (
    <li>
      {onPick ? (
        <button class={`${name} library-pick`} type="button" aria-pressed={picked} onClick={onPick}>
          {content}
        </button>
      ) : (
        <a class={name} href={bookHref(book.work)}>
          {content}
        </a>
      )}
    </li>
  );
}

// Series mode: the Series in place of its books, as a card; it opens the Series page.
function SeriesCard({ series, library }: { series: LibrarySeries; library: LibraryRecords }) {
  const { cover } = series;
  return (
    <li>
      <a class="library-book library-series card" href={seriesHref(cover.isbn)}>
        <Cover
          class="library-cover"
          src={coverOf(cover, library)}
          title={cover.title}
          series={series.title}
          volumeTitle={cover.volumeTitle}
          volume={cover.volumes.length > 0 ? t('book.volumes', cover.volumes) : ''}
        />
        <span class="library-book-title">{series.title}</span>
        <span class="library-book-line">{t('library.series-counts', series.owned, series.read)}</span>
      </a>
    </li>
  );
}

// Follows a media query, so the toolbar and the sheet swap when the window crosses it.
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    list.addEventListener('change', update);
    update();
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

// While the Library loads; also the page's fallback before the island starts.
export function LibrarySkeleton() {
  return (
    <div class="library" aria-busy="true">
      <ul class="library-grid" aria-hidden="true">
        {Array.from({ length: 12 }, (_, each) => (
          <li key={each}>
            <div class="book-cover library-cover skeleton" />
          </li>
        ))}
      </ul>
    </div>
  );
}
