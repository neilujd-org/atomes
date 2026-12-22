import { describe, expect, test } from 'vitest';
import { allBooks } from './browse';
import { savedLibraryState, undatedLibraryHref, type LibraryState } from './library-state';

const kept: LibraryState = {
  query: { text: 'one', searchIn: 'title', sort: 'added', author: 'Eiichirō Oda', series: 'One Piece', status: 'read', label: 'sci-fi', owned: false, undated: true, catalogKnows: true, rating: 4 },
  flow: { to: 11, works: 'wd:Q1 wd:Q2' },
  scroll: { page: 640, panel: 0 },
  window: { key: 'grid 3 24,24,5', width: 358, columns: 3, heights: [1880.5, 1880.5, 470] },
};

describe('savedLibraryState', () => {
  test('reads back the state the Library saved', () => {
    expect(savedLibraryState(structuredClone(kept))).toEqual(kept);
  });

  test('nothing saved (a new visit): every book, no Cover flow move, at the top', () => {
    for (const nothing of [undefined, null, 'one', 12]) {
      expect(savedLibraryState(nothing)).toEqual({ query: allBooks, flow: undefined, scroll: { page: 0, panel: 0 } });
    }
  });

  test('a part of the wrong type falls back to its default, the others stay', () => {
    const saved = {
      query: { ...kept.query, searchIn: 'isbn', status: 'lost', author: 12, sort: null, owned: 'no', undated: 'yes', catalogKnows: 1, rating: 6, extra: 'x' },
      flow: { to: -1, works: 'wd:Q1' },
      scroll: { page: Number.NaN, panel: 'top' },
      window: { ...kept.window, heights: [1880.5, -1] },
    };

    expect(savedLibraryState(saved)).toEqual({
      query: { ...kept.query, searchIn: 'all', status: null, author: null, sort: 'title', owned: null, undated: false, catalogKnows: false, rating: null },
      flow: undefined,
      scroll: { page: 0, panel: 0 },
      window: undefined,
    });
  });

  test('the rating filter: a minimum or "No rating"; anything else, or a state saved before it (ATO-239), is none', () => {
    const rating = (value: unknown) => savedLibraryState({ ...kept, query: { ...kept.query, rating: value } }).query.rating;
    const before: Record<string, unknown> = { ...kept.query };
    delete before.rating;

    expect([rating(5), rating(1), rating('none')]).toEqual([5, 1, 'none']);
    expect([rating(0), rating(4.5), rating('5'), rating(null)]).toEqual([null, null, null, null]);
    expect(savedLibraryState({ ...kept, query: before }).query).toEqual({ ...kept.query, rating: null });
  });

  test('chunk heights with a part of the wrong type: none, so the Library guesses them', () => {
    const window = kept.window!;
    for (const bad of [{ ...window, columns: 0 }, { ...window, columns: 1.5 }, { ...window, key: 3 }, { ...window, width: 'wide' }, { ...window, heights: 'tall' }, { ...window, heights: [Number.NaN] }]) {
      expect(savedLibraryState({ ...kept, window: bad }).window).toBeUndefined();
    }
  });
});

describe('the "No date" link of Statistics (ATO-144)', () => {
  test('opens the Library with "No date" on, under the Label and "owned only" of Statistics', () => {
    expect(undatedLibraryHref({ label: null, ownedOnly: false })).toBe('/library?filter=undated');
    expect(undatedLibraryHref({ label: '3lbsf', ownedOnly: true })).toBe('/library?filter=undated&label=3lbsf&owned=1');
  });

  test('with nothing saved in the history entry, the Library starts from the link', () => {
    for (const statistics of [{ label: null, ownedOnly: false }, { label: '3lbsf', ownedOnly: true }]) {
      const search = new URL(undatedLibraryHref(statistics), 'https://atomes.test').search;
      expect(savedLibraryState(undefined, search).query).toEqual({ ...allBooks, undated: true, label: statistics.label, owned: statistics.ownedOnly || null });
    }
  });

  test('a state saved in the history entry wins over the link: Back and a reload keep what the reader changed', () => {
    expect(savedLibraryState({ query: allBooks }, '?filter=undated').query).toEqual(allBooks);
  });

  test('any other address is a clean Library', () => {
    for (const search of ['', '?filter=lost', '?label=3lbsf', '?owned=1']) {
      expect(savedLibraryState(undefined, search).query).toEqual(allBooks);
    }
  });
});
