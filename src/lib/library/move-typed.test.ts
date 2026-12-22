import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import { copyCollection, type Copy } from './copy';
import { withoutHidden } from './hidden';
import { labelCollection, type Label } from './label';
import { libraryBooks } from './browse';
import { bookPage, type Library } from './model';
import { memorySpace } from './memory-space.fake';
import { noteCollection, type Note } from './note';
import { catalogWorkOf, planMove, saveMove } from './move-typed';
import { readingStatusCollection, type ReadingStatus } from './reading-status';
import type { Saved } from './records';

const isbn = '9782723478991';
const typedWork = `isbn:${isbn}`;
const catalogWork = 'inv:ce9131dff9916ae2e619de81800be29a';
const onePiece56: Edition = {
  isbn,
  title: 'One Piece',
  volumeTitle: 'Merci pour tout',
  authors: ['Eiichirō Oda'],
  publisher: 'Glénat',
  language: 'fre',
  format: null,
  cover: null,
  work: { id: catalogWork, title: 'Merci pour tout' },
  series: { id: 'wd:Q673', title: 'One Piece', sameAs: [] },
  volumes: [56],
  volume: 56,
  sources: ['BnF'],
  fetchedAt: '2026-12-22T10:00:00.000Z',
};
const knows = new Map([[isbn, onePiece56]]);

describe('the Catalog knows a typed book now', () => {
  test('an `isbn:` Work whose ISBN the Catalog gives another Work moves to that Work', () => {
    expect(catalogWorkOf(typedWork, knows)).toBe(catalogWork);
  });

  test('no move while the Catalog does not answer for the ISBN', () => {
    expect(catalogWorkOf(typedWork, new Map())).toBeUndefined();
  });

  test('no move when the Catalog itself gives the Work `isbn:<isbn>` (one Work per Volume, ADR 0010)', () => {
    expect(catalogWorkOf(typedWork, new Map([[isbn, { ...onePiece56, work: { id: typedWork, title: 'One Piece' } }]]))).toBeUndefined();
  });

  test('a Catalog Work has nothing to move', () => {
    expect(catalogWorkOf(catalogWork, knows)).toBeUndefined();
  });
});

const library = (change: Partial<Library> = {}): Library => ({ copies: [], readingStatuses: [], follows: [], loans: [], toBuy: [], ...change });
const copy = (rkey: string, change: Partial<Copy> = {}): Saved<Copy> => ({
  rkey,
  value: { isbn, works: [typedWork], details: { title: 'One Piece, mon tome préféré' }, createdAt: '2026-11-05T10:00:00.000Z', ...change },
});
const status = (work: string, change: Partial<ReadingStatus> = {}): Saved<ReadingStatus> => ({
  rkey: work,
  value: { work, isbn, status: 'read', finishedAt: '2026-11-06T00:00:00.000Z', updatedAt: '2026-11-06T10:00:00.000Z', ...change },
});
const label = (rkey: string, works: string[]): Saved<Label> => ({ rkey, value: { name: rkey, works, createdAt: '2026-11-01T10:00:00.000Z' } });

// What the Library is once the plan is saved.
function applied(before: Library, labels: Saved<Label>[], plan: ReturnType<typeof planMove>): { library: Library; labels: Saved<Label>[] } {
  const swap = <T>(list: Saved<T>[], changed: Saved<T>[]) => list.map((each) => changed.find(({ rkey }) => rkey === each.rkey) ?? each);
  const statuses = before.readingStatuses.filter(({ rkey }) => rkey !== plan.readingStatus?.work && !(plan.deleteStatus && rkey === typedWork));
  return {
    library: { ...before, copies: swap(before.copies, plan.copies), readingStatuses: [...statuses, ...(plan.readingStatus ? [{ rkey: plan.readingStatus.work, value: plan.readingStatus }] : [])] },
    labels: swap(labels, plan.labels),
  };
}

describe('the move of a typed book to its Catalog Work', () => {
  // The Cover Photo is kept by ISBN (ATO-34), and the move keeps the ISBN of each Copy.
  test('a Cover Photo stays with its Copy: the Book page of the Catalog Work, the Library and Home show it', () => {
    const before = library({ copies: [copy('3m2a')], photos: new Map([[isbn, 'a1b2']]) });
    const after = applied(before, [], planMove(typedWork, catalogWork, before, [])).library;
    const photo = `/api/photos/${isbn}?v=a1b2`;

    expect(bookPage(catalogWork, after, knows)?.photo).toEqual({ isbn, url: photo });
    expect(libraryBooks(after, knows, []).map(({ work, cover }) => [work, cover])).toEqual([[catalogWork, photo]]);
  });

  test('each Copy of the `isbn:` Work names the Catalog Work: same record key, typed details kept, other Works kept', () => {
    const before = library({
      copies: [copy('3m2a'), copy('3m2b', { works: [typedWork, 'wd:Q1'] }), copy('3m2c', { works: [typedWork, catalogWork] }), copy('3m2d', { isbn: '9782344025437', works: ['wd:Q2'] })],
    });

    expect(planMove(typedWork, catalogWork, before, []).copies).toEqual([
      copy('3m2a', { works: [catalogWork] }),
      copy('3m2b', { works: [catalogWork, 'wd:Q1'] }),
      copy('3m2c', { works: [catalogWork] }),
    ]);
  });

  test('the Reading Status goes to the Catalog Work with its status and days, and the one on `isbn:` is deleted', () => {
    const plan = planMove(typedWork, catalogWork, library({ readingStatuses: [status(typedWork)] }), []);

    expect(plan.readingStatus).toEqual({ ...status(typedWork).value, work: catalogWork });
    expect(plan.deleteStatus).toBe(true);
  });

  test('a newer Reading Status already on the Catalog Work stays, and the read of the moved one joins its earlier reads', () => {
    const there = status(catalogWork, { isbn: '9782344025437', status: 'reading', finishedAt: undefined, startedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' });
    const plan = planMove(typedWork, catalogWork, library({ readingStatuses: [status(typedWork), there] }), []);

    expect(plan.readingStatus).toEqual({ ...there.value, earlierReads: [{ finishedAt: '2026-11-06T00:00:00.000Z' }] });
    expect(plan.deleteStatus).toBe(true);
  });

  test('an older Reading Status on the Catalog Work gives way to the moved one, and its read joins', () => {
    const there = status(catalogWork, { isbn: '9782344025437', finishedAt: '2026-01-10T00:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' });
    const plan = planMove(typedWork, catalogWork, library({ readingStatuses: [status(typedWork), there] }), []);

    expect(plan.readingStatus).toEqual({ ...status(typedWork).value, work: catalogWork, earlierReads: [{ finishedAt: '2026-01-10T00:00:00.000Z' }] });
  });

  // The Rating is one per Work, and the Reading Status on `isbn:` is deleted: a Rating the plan drops is lost (ATO-234).
  test.each([
    ['of the moved one, the newer, goes with it', 8, undefined, false, 8],
    ['of the moved one stays when the newer one there has none', 8, undefined, true, 8],
    ['of the newer one there wins', 8, 3, true, 3],
    ['of the older one there stays when the moved one has none', undefined, 3, false, 3],
  ])('the Rating %s', (_, moved, there, thereIsNewer, kept) => {
    const onCatalog = status(catalogWork, { ...(there && { rating: there }), updatedAt: thereIsNewer ? '2026-12-01T10:00:00.000Z' : '2026-01-10T10:00:00.000Z' });
    const before = library({ readingStatuses: [status(typedWork, moved ? { rating: moved } : {}), onCatalog] });
    const after = applied(before, [], planMove(typedWork, catalogWork, before, [])).library;

    expect(after.readingStatuses.map(({ rkey, value }) => [rkey, value.rating])).toEqual([[catalogWork, kept]]);
  });

  test('each Label of the `isbn:` Work names the Catalog Work once', () => {
    const labels = [label('manga', [typedWork, 'wd:Q1']), label('twice', [catalogWork, typedWork]), label('other', ['wd:Q1'])];

    expect(planMove(typedWork, catalogWork, library({ copies: [copy('3m2a')] }), labels).labels).toEqual([label('manga', [catalogWork, 'wd:Q1']), label('twice', [catalogWork])]);
  });

  test('nothing is left on the `isbn:` Work, and a second run changes nothing', () => {
    const before = library({ copies: [copy('3m2a')], readingStatuses: [status(typedWork)] });
    const labels = [label('manga', [typedWork])];
    const after = applied(before, labels, planMove(typedWork, catalogWork, before, labels));

    expect(after.library.copies.some(({ value }) => value.works.includes(typedWork))).toBe(false);
    expect(after.library.readingStatuses.map(({ rkey }) => rkey)).toEqual([catalogWork]);
    expect(after.labels.some(({ value }) => value.works.includes(typedWork))).toBe(false);
    expect(planMove(typedWork, catalogWork, after.library, after.labels)).toEqual({ readingStatus: undefined, copies: [], labels: [], deleteStatus: false });
  });

  test('a move stopped before the delete finishes at the next tap with the delete only', () => {
    const moved = { ...status(typedWork).value, work: catalogWork };
    const halfway = library({ copies: [copy('3m2a', { works: [catalogWork] })], readingStatuses: [status(typedWork), { rkey: catalogWork, value: moved }] });

    expect(planMove(typedWork, catalogWork, halfway, [])).toEqual({ readingStatus: undefined, copies: [], labels: [], deleteStatus: true });
  });
});

// ATO-238: the Private Note follows the typed book, and no text is lost.
describe('the Private Note of a typed book', () => {
  const note = (work: string, text: string, updatedAt = '2026-11-06T10:00:00.000Z'): Saved<Note> => ({
    rkey: work,
    value: { work, isbn, text, createdAt: '2026-11-05T10:00:00.000Z', updatedAt },
  });

  test('moves to the Catalog Work, and the one on `isbn:` is deleted last', async () => {
    const plan = planMove(typedWork, catalogWork, library(), [], [note(typedWork, 'Mine')]);
    expect(plan.note).toEqual({ put: note(catalogWork, 'Mine').value });

    const { space, stored } = memorySpace();
    await space.put(noteCollection, typedWork, { $type: noteCollection, ...note(typedWork, 'Mine').value });
    await saveMove(space, typedWork, plan);
    expect(stored(noteCollection)).toEqual([{ rkey: catalogWork, value: { $type: noteCollection, ...note(catalogWork, 'Mine').value } }]);
  });

  test('joins a note already on the Catalog Work, with the newer date; a second run changes nothing', () => {
    const there = note(catalogWork, 'There', '2026-11-04T10:00:00.000Z');
    const plan = planMove(typedWork, catalogWork, library(), [], [note(typedWork, 'Typed'), there]);
    expect(plan.note).toEqual({ put: { ...there.value, text: 'There\n\nTyped', updatedAt: '2026-11-06T10:00:00.000Z' } });

    // Stopped before the delete: the next tap deletes only.
    const halfway = [note(typedWork, 'Typed'), note(catalogWork, 'There\n\nTyped')];
    expect(planMove(typedWork, catalogWork, library(), [], halfway).note).toEqual({});
    expect(planMove(typedWork, catalogWork, library(), [], [note(catalogWork, 'There\n\nTyped')]).note).toBeUndefined();
  });

  test('two notes over 10,000 characters together stay apart: the typed one is not deleted', () => {
    const plan = planMove(typedWork, catalogWork, library(), [], [note(typedWork, 'x'.repeat(6000)), note(catalogWork, 'y'.repeat(6000))]);
    expect(plan.note).toBeUndefined();
  });
});

// Privacy (ADR 0022): the Book page moves a Hidden mark of the `isbn:` Work to
// the Catalog Work before it saves the move (src/islands/Hidden.tsx, moveHiddenMark).
describe('a Hidden typed book after the move', () => {
  const other = '9782344025437';
  const editions = new Map([
    [isbn, onePiece56],
    [other, { ...onePiece56, isbn: other }],
  ]);
  const before = library({
    copies: [copy('3m2a'), copy('3m2b', { isbn: other, works: [catalogWork] })],
    readingStatuses: [status(typedWork), status(catalogWork, { isbn: other, updatedAt: '2026-12-01T10:00:00.000Z' })],
  });
  const after = applied(before, [], planMove(typedWork, catalogWork, before, [])).library;

  test('with the mark on the Catalog Work, no record of the book shows: Copies of other Editions and a joined Reading Status that names another ISBN included', () => {
    expect(withoutHidden(after, { works: [catalogWork], series: [], labels: [] }, [], editions)).toEqual(library());
  });

  test('with the mark moved and the records not yet moved (the move stops halfway), no record of the book shows either', () => {
    expect(withoutHidden(before, { works: [catalogWork], series: [], labels: [] }, [], editions)).toEqual(library());
  });

  test('a mark left on the `isbn:` Work alone would show the other Edition: so the mark moves first', () => {
    const shown = withoutHidden(after, { works: [typedWork], series: [], labels: [] }, [], editions);

    expect(shown.copies.map(({ rkey }) => rkey)).toEqual(['3m2b']);
    expect(shown.readingStatuses.map(({ value }) => value.isbn)).toEqual([other]);
  });
});

// A Hidden Label hides the Works it names (ADR 0022). Its rkey stays, so its
// mark does not move: the Label itself must name the Catalog Work before a
// record there can show.
describe('a typed book in a Hidden Label, write by write', () => {
  const other = '9782344025437';
  const editions = new Map([
    [isbn, onePiece56],
    [other, { ...onePiece56, isbn: other }],
  ]);
  const hiddenLabel = { works: [], series: [], labels: ['secret'] };
  const seeded = () => {
    const { space, stored } = memorySpace();
    const records: [string, Saved<object>[]][] = [
      [copyCollection, [copy('3m2a')]],
      [readingStatusCollection, [status(typedWork)]],
      [labelCollection, [label('secret', [typedWork])]],
    ];
    for (const [collection, list] of records) for (const { rkey, value } of list) void space.put(collection, rkey, value as Record<string, unknown>);
    const shown = () =>
      withoutHidden(
        library({ copies: stored(copyCollection) as Saved<Copy>[], readingStatuses: stored(readingStatusCollection) as Saved<ReadingStatus>[] }),
        hiddenLabel,
        stored(labelCollection) as Saved<Label>[],
        editions,
      );
    return { space, stored, shown };
  };

  test('no record of the book shows after any write, even a newer Reading Status of another ISBN on the Catalog Work', async () => {
    const { space, stored, shown } = seeded();
    const before = library({ copies: [copy('3m2a')], readingStatuses: [status(typedWork), status(catalogWork, { isbn: other, status: 'reading', finishedAt: undefined, startedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' })] });
    const plan = planMove(typedWork, catalogWork, before, [label('secret', [typedWork])]);
    expect(plan.readingStatus?.isbn).toBe(other);
    const seen: Library[] = [];
    const watched = { ...space, put: async (...put: Parameters<typeof space.put>) => { const state = await space.put(...put); seen.push(shown()); return state; } };

    await saveMove(watched, typedWork, plan);

    expect(stored(labelCollection)[0].value).toMatchObject({ works: [catalogWork] });
    expect(seen.every((each) => each.copies.length === 0 && each.readingStatuses.length === 0)).toBe(true);
  });

  test('a refused Label write moves no record', async () => {
    const { space, stored } = seeded();
    const before = library({ copies: [copy('3m2a')], readingStatuses: [status(typedWork)] });
    const refusing = { ...space, put: (collection: string, rkey: string, value: Record<string, unknown>) => (collection === labelCollection ? Promise.resolve('refused' as const) : space.put(collection, rkey, value)) };

    expect(await saveMove(refusing, typedWork, planMove(typedWork, catalogWork, before, [label('secret', [typedWork])]))).toBe('refused');
    expect(stored(readingStatusCollection).map(({ rkey }) => rkey)).toEqual([typedWork]);
    expect(stored(copyCollection)[0].value).toMatchObject({ works: [typedWork] });
  });
});

describe('a typed book in a Hidden Label, offline', () => {
  test('a Label write that waits moves no record yet: it could still be refused', async () => {
    const { space, stored } = memorySpace();
    const before = library({ copies: [copy('3m2a')], readingStatuses: [status(typedWork)] });
    const waiting = { ...space, put: (collection: string, rkey: string, value: Record<string, unknown>) => (collection === labelCollection ? Promise.resolve('waiting' as const) : space.put(collection, rkey, value)) };

    expect(await saveMove(waiting, typedWork, planMove(typedWork, catalogWork, before, [label('secret', [typedWork])]))).toBe('waiting');
    expect(stored(readingStatusCollection)).toEqual([]);
    expect(stored(copyCollection)).toEqual([]);
  });

  test('a second tap moves no record while the first Label write still waits on this device', async () => {
    const { space, stored } = memorySpace();
    const before = library({ copies: [copy('3m2a')], readingStatuses: [status(typedWork)] });
    const queued = { ...space, pending: () => Promise.resolve([{ collection: labelCollection, rkey: 'secret', record: label('secret', [catalogWork]).value as unknown as Record<string, unknown> }]) };

    expect(await saveMove(queued, typedWork, planMove(typedWork, catalogWork, before, [label('secret', [catalogWork])]))).toBe('waiting');
    expect(stored(readingStatusCollection)).toEqual([]);
    expect(stored(copyCollection)).toEqual([]);
  });
});
