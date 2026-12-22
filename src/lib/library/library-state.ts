// What the Library keeps for the way back from a Book or a Series (CORE-96):
// the search, Search in, Sort, the filters, the Cover flow move, the scroll and
// the heights of the chunks of books it was measured with (src/islands/book-window.tsx).
// The island saves it in `history.state`, so it lives in this history entry
// only: the Library tab opens a new entry, and a clean Library. Pure: a saved
// state comes from the browser, so each part is checked and a bad one is dropped.
// A Label deleted since is dropped later, by `liveQuery` (browse.ts).
// One address sets the filters too: the "Add dates" link of Statistics
// (ATO-144), for an entry with nothing saved yet.
import { allBooks, ratingFilters, searchIns, sorts, type LibraryQuery, type RatingFilter } from './browse';
import type { FlowMove } from './flow';
import { statuses, type Status } from './reading-status';
import type { StatsQuery } from './stats';

export interface LibraryState {
  query: LibraryQuery;
  flow: FlowMove | undefined;
  // Phone: the page scrolls. Desktop: the panel does (AppShell).
  scroll: { page: number; panel: number };
  window: KeptWindow | undefined;
}

// The heights of the chunks of books (src/islands/book-window.tsx), for the
// chunks of `key`, at `width` px with `columns` columns.
export interface KeptWindow {
  key: string;
  width: number;
  columns: number;
  heights: number[];
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? (value as Fields) : {});
const oneOf = <T>(choices: readonly T[], value: unknown, otherwise: T): T => (choices.includes(value as T) ? (value as T) : otherwise);
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const place = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

// The "Add dates" link of Statistics: "No date" on, under the Label and
// "owned only" of Statistics, so the Library counts the books of its foot line.
export function undatedLibraryHref({ label, ownedOnly }: Pick<StatsQuery, 'label' | 'ownedOnly'>): string {
  const params = new URLSearchParams({ filter: 'undated' });
  if (label) params.set('label', label);
  if (ownedOnly) params.set('owned', '1');
  return `/library?${params}`;
}

// `search`: the address of the page, read only when the entry saved no query.
export function savedLibraryState(saved: unknown, search = ''): LibraryState {
  const { query, flow, scroll, window } = fields(saved);
  const moved = fields(flow);
  const at = fields(scroll);
  return {
    query: typeof query === 'object' && query !== null ? savedQuery(fields(query)) : linkedQuery(search),
    flow: Number.isInteger(moved.to) && (moved.to as number) >= 0 && typeof moved.works === 'string' ? { to: moved.to as number, works: moved.works } : undefined,
    scroll: { page: place(at.page), panel: place(at.panel) },
    window: keptWindow(fields(window)),
  };
}

function linkedQuery(search: string): LibraryQuery {
  const params = new URLSearchParams(search);
  if (params.get('filter') !== 'undated') return allBooks;
  return { ...allBooks, undated: true, label: params.get('label') || null, owned: params.get('owned') === '1' || null };
}

function savedQuery(asked: Fields): LibraryQuery {
  return {
    text: typeof asked.text === 'string' ? asked.text : allBooks.text,
    searchIn: oneOf(searchIns, asked.searchIn, allBooks.searchIn),
    sort: oneOf(sorts, asked.sort, allBooks.sort),
    author: textOrNull(asked.author),
    series: textOrNull(asked.series),
    status: oneOf<Status | null>(statuses, asked.status, null),
    label: textOrNull(asked.label),
    owned: typeof asked.owned === 'boolean' ? asked.owned : null,
    undated: asked.undated === true,
    catalogKnows: asked.catalogKnows === true,
    // A state saved before ATO-239 has none: no rating filter.
    rating: oneOf<RatingFilter | null>(ratingFilters, asked.rating, null),
  };
}

function keptWindow({ key, width, columns, heights }: Fields): KeptWindow | undefined {
  const size = (each: unknown) => typeof each === 'number' && place(each) === each;
  const valid = typeof key === 'string' && size(width) && Number.isInteger(columns) && (columns as number) >= 1 && Array.isArray(heights) && heights.every(size);
  return valid ? { key, width: width as number, columns: columns as number, heights: heights as number[] } : undefined;
}
