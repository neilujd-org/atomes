// @vitest-environment happy-dom
// The Statistics screen (ADR 0019): the numbers of stats.ts, the period and
// the filters in the URL, the foot line and the empty state. "Today" is
// 18 November 2026 on the device.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Edition } from '../lib/catalog/catalog';
import { saveCopy } from '../lib/library/copy';
import { goalCollection, saveGoal } from '../lib/library/goal';
import { saveLabel } from '../lib/library/label';
import { memorySpace } from '../lib/library/memory-space.fake';
import { saveReadingStatus } from '../lib/library/reading-status';
import { Statistics, type Sources } from './Statistics';

const edition = (isbn: string, title: string): Edition => ({
  isbn,
  title,
  volumeTitle: null,
  authors: [],
  publisher: null,
  language: null,
  format: null,
  cover: null,
  work: { id: `wd:Q${isbn.slice(-6)}`, title },
  series: null,
  volumes: [],
  volume: null,
  sources: ['BnF'],
  fetchedAt: '2026-11-01T00:00:00.000Z',
});
const dune = { ...edition('9782266320481', 'Dune'), authors: ['Frank Herbert'], pages: 800 };
const horde = edition('9782070464234', 'La Horde du Contrevent');
const fondation = edition('9782070360536', 'Fondation');
const catalog = [dune, horde, fondation];
const day = (date: string) => `${date}T00:00:00.000Z`;

// The reader owns `owned` (got on 2 November 2026), and has read `read`
// (finished on the day given, or with no day).
// `catalog`, when given, holds the Catalog answer until it resolves.
async function statisticsScreen({
  owned = [],
  read = [],
  labels = [],
  goals = [],
  catalog: held,
}: {
  owned?: Edition[];
  read?: [Edition, string?][];
  labels?: [string, Edition[]][];
  // [year, books]
  goals?: [number, number][];
  catalog?: Promise<void>;
}) {
  const { space, stored } = memorySpace();
  for (const [year, books] of goals) await saveGoal(space, year, books, new Date('2026-01-01T10:00:00.000Z'));
  for (const each of owned) await saveCopy(space, { isbn: each.isbn, works: [each.work.id], acquiredAt: day('2026-11-02'), createdAt: '2026-11-02T10:00:00.000Z' });
  for (const [each, finished] of read) {
    await saveReadingStatus(space, { work: each.work.id, isbn: each.isbn, status: 'read', ...(finished && { finishedAt: day(finished) }), updatedAt: '2026-11-09T00:00:00.000Z' });
  }
  for (const [name, works] of labels) await saveLabel(space, { name, works: works.map(({ work }) => work.id), createdAt: '2026-01-01T00:00:00.000Z' }, `lb${name.toLowerCase()}`);
  const sources: Sources = {
    open: () => Promise.resolve(space),
    editions: async (isbns) => {
      await held;
      return new Map(catalog.filter((each) => isbns.includes(each.isbn)).map((each) => [each.isbn, each]));
    },
  };
  render(<Statistics sources={sources} />);
  return { goals: () => stored(goalCollection).map(({ rkey, value }) => [rkey, (value as { books: number }).books]) };
}

const periods = (name = 'Period') => screen.getByRole('group', { name });
// The lead number and its period, one line in two spans: "1 read in 2026".
const lead = (text: string) => screen.findByText((_, element) => element?.tagName === 'P' && element.textContent === text);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 9, 30));
  document.documentElement.lang = 'en';
  history.replaceState(null, '', '/statistics');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Statistics screen', () => {
  test('a read finished this month: the lead number of the year, its tiles, and the column of November', async () => {
    await statisticsScreen({ owned: [dune, horde], read: [[dune, '2026-11-17']] });

    await lead('1 read in 2026');
    expect(screen.getAllByRole('term').slice(0, 3).map((each) => each.textContent)).toEqual(['Added', 'Reading', 'Owned, not read yet']);
    expect(screen.getAllByRole('definition').slice(0, 3).map((each) => each.textContent)).toEqual(['2', '0', '1']);
    expect(screen.getByRole('button', { name: 'November 2026: Read 1, Added 2' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(periods()).getByRole('button', { name: '2026' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('a read with no date counts in All time and in the foot line, never in a year; All time goes in the URL', async () => {
    await statisticsScreen({ owned: [dune], read: [[dune, '2026-11-17'], [horde]] });

    await lead('1 read in 2026');
    expect(screen.getByText('1 book read has no date. It counts in the totals, not by month.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add dates' }).getAttribute('href')).toBe('/library?filter=undated');

    fireEvent.click(within(periods()).getByRole('button', { name: 'All time' }));
    await lead('2 read in all');
    expect(location.search).toBe('?period=all');
    expect(screen.getByRole('heading', { name: 'Read and added, by year' })).toBeTruthy();
  });

  test('Back puts the earlier period and Label back', async () => {
    await statisticsScreen({ owned: [dune], read: [[dune, '2026-11-17'], [fondation, '2025-03-01']], labels: [['SF', [fondation]]] });
    await lead('1 read in 2026');

    fireEvent.click(within(periods()).getByRole('button', { name: '2025' }));
    // The Label chips: in the toolbar on desktop, in the Filter sheet on the phone.
    fireEvent.click(within(screen.getAllByRole('group', { name: 'Label' })[0]).getByRole('button', { name: 'SF' }));
    expect(location.search).toBe('?period=2025&label=lbsf');
    await lead('1 read in 2025');

    history.back();
    await waitFor(() => expect(location.search).toBe('?period=2025'));
    await waitFor(() => expect(within(periods()).getByRole('button', { name: '2025' }).getAttribute('aria-pressed')).toBe('true'));
    expect(within(screen.getAllByRole('group', { name: 'Label' })[0]).getByRole('button', { name: 'SF' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('a Label keeps its books only; the Filter button says how many filters are on', async () => {
    history.replaceState(null, '', '/statistics?period=2026&label=lbsf&owned=1');
    await statisticsScreen({ owned: [dune], read: [[dune, '2026-11-17'], [horde, '2026-10-01']], labels: [['SF', [dune, horde]]] });

    // Owned only: Horde, read and not owned, is out.
    await lead('1 read in 2026');
    expect(screen.getByRole('button', { name: /Filter/ }).textContent).toContain('2');
  });

  test('the share picture says the filters on: the name of the Label and "Owned only"', async () => {
    history.replaceState(null, '', '/statistics?period=2026&label=lbsf&owned=1');
    await statisticsScreen({ owned: [dune], read: [[dune, '2026-11-17']], labels: [['SF', [dune]]] });
    await lead('1 read in 2026');

    // The preview, in the share dialog (closed: SharePicture.test.tsx opens it).
    expect(screen.getByRole('img', { hidden: true, name: /Filters: SF, Owned only\./ })).toBeTruthy();
  });

  test('nothing has a day: the totals, how to add days, and no chart by time', async () => {
    await statisticsScreen({ read: [[horde]] });

    expect(await screen.findByText(/No book read has a finish day yet/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Read and added/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Most read' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Your Library today' })).toBeTruthy();
  });

  test('no read has a day, but a Copy has: how to add days, and the columns of what was added', async () => {
    await statisticsScreen({ owned: [dune], read: [[horde]] });

    expect(await screen.findByText(/No book read has a finish day yet/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Read and added, by month' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'November 2026: Read 0, Added 1' })).toBeTruthy();
    // 2026 has no dated read: nothing to rank.
    expect(screen.queryByRole('heading', { name: 'Most read' })).toBeNull();
  });

  test('All time ranks the reads with no day too', async () => {
    await statisticsScreen({ read: [[horde]], labels: [['SF', [horde]]] });

    expect(await screen.findByText(/No book read has a finish day yet/)).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Most read' })).toBeTruthy();
  });

  test('in French: the period, the month names and the numbers follow the page language', async () => {
    document.documentElement.lang = 'fr';
    await statisticsScreen({ owned: [dune, horde], read: [[dune, '2026-11-17']] });

    await lead('1 lu en 2026');
    expect(within(periods('Période')).getByRole('button', { name: 'Depuis toujours' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'novembre 2026 : Lus 1, Ajoutés 2' })).toBeTruthy();
  });

  test('while the Catalog facts load, the numbers that need none show; Most read and Pages read come with the facts', async () => {
    let answer = () => {};
    const catalogAnswers = new Promise<void>((resolve) => (answer = resolve));
    await statisticsScreen({ owned: [dune, horde], read: [[dune, '2026-11-17']], catalog: catalogAnswers });

    await lead('1 read in 2026');
    expect(screen.getAllByRole('definition').slice(0, 3).map((each) => each.textContent)).toEqual(['2', '0', '1']);
    expect(screen.getByRole('button', { name: 'November 2026: Read 1, Added 2' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your Library today' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Loans' })).toBeTruthy();
    // A quiet placeholder in place of Most read and Pages read.
    expect(screen.getByRole('region', { name: 'Most read', busy: true })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Most read' })).toBeNull();
    expect(screen.queryByText('Pages read')).toBeNull();

    answer();
    expect(await screen.findByRole('heading', { name: 'Most read' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Most read', busy: true })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Authors' }));
    expect(screen.getByText('Frank Herbert')).toBeTruthy();
    expect(screen.getByText('Pages read')).toBeTruthy();
  });
});

// 18 November is day 322 of 365: a goal of 24 books has 21 due by today.
describe('Reading Goal (ATO-200)', () => {
  const goalLine = (text: string) => screen.findByText((_, element) => element?.classList.contains('stats-goal-line') === true && element.textContent === text);

  test('a reader with no goal sets one for the year shown, and sees the count against it', async () => {
    const { goals } = await statisticsScreen({ read: [[dune, '2026-11-17']] });
    await lead('1 read in 2026');

    fireEvent.click(screen.getByRole('button', { name: 'Set a Reading Goal' }));
    fireEvent.input(await screen.findByLabelText('Books to read in 2026'), { target: { value: '24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await goalLine('1 of 24, 20 behind plan');
    expect(screen.getByRole('heading', { name: 'Goal: 24 books' })).toBeTruthy();
    expect(goals()).toEqual([['2026', 24]]);
  });

  test('a number out of range is refused next to the field, and nothing is saved', async () => {
    const { goals } = await statisticsScreen({ read: [[dune, '2026-11-17']] });
    await lead('1 read in 2026');

    fireEvent.click(screen.getByRole('button', { name: 'Set a Reading Goal' }));
    fireEvent.input(await screen.findByLabelText('Books to read in 2026'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Type a whole number from 1 to 5,000.');
    expect(goals()).toEqual([]);
  });

  test('a Label changes the count, not the goal', async () => {
    history.replaceState(null, '', '/statistics?period=2026&label=lbsf');
    await statisticsScreen({ read: [[dune, '2026-11-17'], [horde, '2026-03-01']], labels: [['SF', [dune]]], goals: [[2026, 2]] });

    await goalLine('1 of 2, on plan');
    expect(screen.getByRole('heading', { name: 'Goal: 2 books' })).toBeTruthy();
  });

  test('a goal reached says so; clearing it leaves the quiet control', async () => {
    const { goals } = await statisticsScreen({ read: [[dune, '2026-11-17'], [horde, '2026-03-01']], goals: [[2026, 2], [2025, 10]] });
    await goalLine('Goal reached: 2 of 2');

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear the goal' }));

    expect(await screen.findByRole('button', { name: 'Set a Reading Goal' })).toBeTruthy();
    expect(goals()).toEqual([['2025', 10]]);
  });

  test('a past year keeps its goal and shows the count, with no plan line', async () => {
    history.replaceState(null, '', '/statistics?period=2025');
    await statisticsScreen({ read: [[fondation, '2025-03-01']], goals: [[2025, 12]] });

    await goalLine('1 of 12');
  });

  test('the current year and a year with a goal are offered with no read in them; All time shows no goal', async () => {
    await statisticsScreen({ read: [[fondation, '2024-03-01']], goals: [[2025, 12]] });

    // A goal for 2025 and none for 2026: the default stays All time.
    await lead('1 read in all');
    expect(within(periods()).getAllByRole('button').map((each) => each.textContent)).toEqual(['All time', '2026', '2025', '2024']);
    expect(screen.queryByRole('button', { name: 'Set a Reading Goal' })).toBeNull();

    fireEvent.click(within(periods()).getByRole('button', { name: '2025' }));
    await goalLine('0 of 12');
  });
});
