// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Edition } from '../lib/catalog/catalog';
import type { ShownReport } from '../lib/catalog/release-reports';
import { deviceToday } from '../lib/library/day';
import type { ReportSent, ReportSources } from '../lib/library/report-client';
import { handOverAddedCopies, takeAddedCopies } from '../lib/library/added-copies';
import { copyCollection, saveCopy, type Copy } from '../lib/library/copy';
import { followCollection, saveFollow, type Follow } from '../lib/library/follow';
import { labelCollection, saveLabel, type Label } from '../lib/library/label';
import { memorySpace } from '../lib/library/memory-space.fake';
import { bookHref } from '../lib/library/model';
import { readingStatusCollection, saveReadingStatus, type ReadingStatus } from '../lib/library/reading-status';
import { toBuyCollection, type ToBuy } from '../lib/library/to-buy';
import { Series, type Sources } from './Series';
import type { VolumeScanSources } from './VolumeScan';

const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };

// An ISBN-13 from its first 12 digits.
const isbn = (twelve: string) => {
  const sum = [...twelve].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return `${twelve}${(10 - (sum % 10)) % 10}`;
};
// Volume n of line A (Dargaud, French) or line B (Dark Horse, English).
const volume = (n: number, line: 'A' | 'B' = 'A', change: Partial<Edition> = {}): Edition => ({
  isbn: isbn(`${line === 'A' ? '979109999' : '978150670'}${String(n).padStart(3, '0')}`),
  title: 'Blacksad',
  volumeTitle: null,
  authors: ['Juan Díaz Canales'],
  publisher: line === 'A' ? 'Dargaud' : 'Dark Horse',
  language: line === 'A' ? 'fre' : 'eng',
  format: null,
  cover: null,
  work: { id: `wd:Q${line === 'A' ? 2 : 3}00000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  year: (line === 'A' ? 2000 : 2010) + n,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});
const lineA = [1, 2, 3, 4, 5].map((n) => volume(n, 'A'));
const lineB = [1, 2, 3, 4, 5].map((n) => volume(n, 'B'));
const all = [...lineA, ...lineB];

// The reader owns Volumes 1 and 3 of line A and read Volume 1; `follow` says how they follow Blacksad,
// in a record saved under `followed`. `lines` are the Edition Lines the Catalog answers. The reader has `labels`.
// `scan`: the Catalog the sheet of an unknown Volume asks (VolumeScan).
// `markVolume`: the page opened from the Book page of Volume 3 (seriesHref).
async function seriesPage(
  follow?: Follow['status'],
  editions: Edition[] = all,
  followed = blacksad.id,
  lines = [lineA, lineB],
  labels: Label[] = [],
  scan?: VolumeScanSources,
  markVolume = false,
  reports: ReportSources = fakeReports().sources,
) {
  const { space, stored } = memorySpace();
  for (const each of labels) await saveLabel(space, each);
  if (follow) await saveFollow(space, { series: followed, anchorIsbn: lineA[0].isbn, status: follow, updatedAt: '2026-11-06T11:00:00.000Z' });
  for (const n of [1, 3]) await saveCopy(space, { isbn: lineA[n - 1].isbn, works: [lineA[n - 1].work.id], createdAt: '2026-11-06T11:00:00.000Z' });
  await saveReadingStatus(space, { work: lineA[0].work.id, isbn: lineA[0].isbn, status: 'read', updatedAt: '2026-11-07T10:00:00.000Z' });
  const sources: Sources = {
    open: () => Promise.resolve(space),
    volumes: (each) => Promise.resolve(lines.find((line) => line.some(({ isbn: one }) => one === each))),
    editions: (isbns) => Promise.resolve(new Map(editions.filter(({ isbn: one }) => isbns.includes(one)).map((each) => [each.isbn, each]))),
    lines: () =>
      Promise.resolve([
        { anchor: lineA[0].isbn, publisher: 'Dargaud', first: 2001, last: 2005 },
        { anchor: lineB[0].isbn, publisher: 'Dark Horse', first: 2011, last: 2015 },
      ]),
    scan,
    reports,
  };
  render(<Series isbn={lineA[2].isbn} markVolume={markVolume} sources={sources} />);
  await screen.findByRole('region', { name: 'Volumes' });
  return {
    follows: () => stored(followCollection).map(({ value }) => value as Follow),
    keys: () => stored(followCollection).map(({ rkey }) => rkey),
    copies: () => stored(copyCollection).map(({ value }) => value as Copy),
    statuses: () => stored(readingStatusCollection).map(({ value }) => value as ReadingStatus),
    toBuy: () => stored(toBuyCollection).map(({ value }) => value as ToBuy),
    labels: () => stored(labelCollection).map(({ value }) => value as Label),
  };
}

// The Release Reports server: `kept` are the reports the reader may see.
function fakeReports(kept: ShownReport[] = []) {
  const sent: { line: string; report: ReportSent }[] = [];
  const withdrawn: number[] = [];
  const sources: ReportSources = {
    list: (line) => Promise.resolve(kept.filter(() => line === lineA[0].isbn)),
    send: (report) => {
      sent.push({ line: report.line, report });
      const made: ShownReport = { ...report, id: 100 + sent.length, state: 'unconfirmed', mine: true, reportedAt: '2026-12-01T10:00:00.000Z' };
      kept.push(made);
      return Promise.resolve({ report: made });
    },
    withdraw: (id) => {
      withdrawn.push(id);
      kept.splice(kept.findIndex((each) => each.id === id), 1);
      return Promise.resolve(true);
    },
  };
  return { sources, sent, withdrawn };
}

const count = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
const missingList = () => within(screen.getByRole('region', { name: 'Missing Volumes' })).getAllByRole('listitem').map(({ textContent }) => textContent);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Series page', () => {
  test('shows the counts, the Missing Volume and the spine row', async () => {
    await seriesPage('following');

    expect(screen.getByText('Following')).toBeTruthy();
    expect([count('owned'), count('read'), count('missing')]).toEqual(['2', '1', '1']);
    expect(screen.queryByText('next', { selector: 'dt' })).toBeNull();
    expect(missingList()).toEqual(['2']);
    expect(screen.queryByText('not in the Catalog', { selector: 'dt' })).toBeNull();
    expect(screen.getByText('They are on your To Buy list.')).toBeTruthy();
    expect(['Volume 1: read', 'Volume 2: not owned', 'Volume 3: owned, not read', 'Volume 4: not owned'].map((name) => screen.getByText(name))).toHaveLength(4);
  });

  test.each([undefined, 'dropped'] as const)('a Series not followed (%s): no "missing" count, as Missing is only in a Followed Series (glossary)', async (follow) => {
    await seriesPage(follow);

    expect([count('owned'), count('read')]).toEqual(['2', '1']);
    expect(screen.queryByText('missing', { selector: 'dt' })).toBeNull();
    expect(document.querySelector('.series')?.getAttribute('data-tone')).toBe('not-owned');
  });

  test('an Upcoming Volume gets no spine: only New & upcoming shows it (ADR 0023)', async () => {
    const upcoming = volume(6, 'A', { releaseDay: '2999-01-01', announced: true });

    await seriesPage('following', [...all, upcoming], blacksad.id, [[...lineA, upcoming], lineB]);

    expect(screen.getByText('Volume 5: not owned')).toBeTruthy();
    expect(screen.queryByText('Volume 6: not owned')).toBeNull();
  });

  test('the Series title is the one level-1 heading: the view title of the frame', async () => {
    // AppShell's view title (src/layouts/AppShell.astro).
    document.body.insertAdjacentHTML('afterbegin', '<h1 data-view-title>Series</h1>');
    await seriesPage('following');

    expect(screen.getAllByRole('heading', { level: 1 }).map(({ textContent }) => textContent)).toEqual(['Blacksad']);
    document.body.innerHTML = '';
  });

  test('the Missing list shows runs of Volumes as ranges; a Volume the Catalog lacks stays apart, as a button', async () => {
    // The Catalog has no Volume 3; the Copy of lineA[2] is Volume 6 here. Missing: 2, 4, 5.
    const six = volume(3, 'A', { volumes: [6], volume: 6 });
    const line = [...[1, 2, 4, 5].map((n) => volume(n, 'A')), six];
    await seriesPage('following', [...line, ...lineB], blacksad.id, [line, lineB]);

    expect(missingList()).toEqual(['2', '3', '4–5']);
    expect(screen.getByRole('button', { name: 'Volume 3, not in the Catalog yet' })).toBeTruthy();
  });

  // The reader owns Volumes 1 and 3 of line A; here Volume 3 is numbered 2.
  const tone = () => document.querySelector<HTMLElement>('.series')?.dataset.tone;
  const two = volume(3, 'A', { volumes: [2], volume: 2 });

  test('the glow is green while the reader does not own every Volume the Catalog lists, even with none Missing', async () => {
    // Volumes 1 and 2 owned, 3 and 4 not: nothing is Missing (none before the latest owned), yet 3 and 4 are not owned.
    const line = [lineA[0], two, volume(4, 'A', { volumes: [3], volume: 3 }), volume(5, 'A', { volumes: [4], volume: 4 })];
    await seriesPage('following', [...line, ...lineB], blacksad.id, [line, lineB]);

    expect(count('missing')).toBe('0');
    expect(tone()).toBe('not-owned');
  });

  test('the glow is orange when the reader owns every Volume the Catalog lists', async () => {
    const line = [lineA[0], two];
    await seriesPage('following', [...line, ...lineB], blacksad.id, [line, lineB]);

    expect(tone()).toBe('owned');
  });

  test('"Stop following" drops the Series, and Follow follows it again', async () => {
    const { follows } = await seriesPage('following');

    fireEvent.click(screen.getByRole('button', { name: 'Stop following' }));
    await screen.findByText('Dropped');
    expect(follows()[0]).toMatchObject({ status: 'dropped', anchorIsbn: lineA[0].isbn });
    expect(screen.getByText('Follow the Series to see them on your To Buy list.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
    await screen.findByText('Following');
    expect(follows()[0]).toMatchObject({ status: 'following' });
  });

  test('a Series not followed yet is followed in the Edition Line of the linked Volume', async () => {
    const { follows } = await seriesPage();
    expect(screen.getByText('Not followed')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Follow' }));

    await screen.findByText('Following');
    expect(follows()).toEqual([expect.objectContaining({ series: blacksad.id, anchorIsbn: lineA[2].isbn, status: 'following' })]);
  });

  test('switching Edition Line from a Volume saves the new anchor and fromVolume; the page shows the new line from it on', async () => {
    const { follows } = await seriesPage('following');

    fireEvent.click(screen.getByRole('button', { name: 'Switch Edition Line' }));
    fireEvent.input(screen.getByLabelText('ISBN of the first Volume you collect in the new Edition Line'), { target: { value: lineB[3].isbn } });
    fireEvent.submit(screen.getByRole('button', { name: 'Switch' }).closest('form')!);

    await screen.findByText('From Volume 4');
    expect(follows()[0]).toMatchObject({ anchorIsbn: lineB[3].isbn, fromVolume: '4', status: 'following' });
    expect(screen.getByText('Dark Horse · 2011–2015')).toBeTruthy();
    // Volumes 1 to 3 stay in line A (Volume 2 still missing); 4 and 5 come from line B.
    await waitFor(() => expect([count('owned'), count('missing')]).toEqual(['2', '1']));
  });

  test('the page names the Edition Line by its publisher and years', async () => {
    await seriesPage('following');

    expect(screen.getByText('Dargaud · 2001–2005')).toBeTruthy();
  });

  test('the switch lists the other Edition Lines of the Series by name; picking one switches from its first Volume', async () => {
    const { follows } = await seriesPage('following');

    fireEvent.click(screen.getByRole('button', { name: 'Switch Edition Line' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Dark Horse · 2011–2015' }));

    await screen.findByText('Dark Horse · 2011–2015', { selector: '.series-tag' });
    expect(follows()[0]).toEqual(expect.objectContaining({ anchorIsbn: lineB[0].isbn, status: 'following' }));
    expect(follows()[0].fromVolume).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Dargaud · 2001–2005' })).toBeNull();
  });

  test('switching refuses a book of the same Edition Line, next to the field', async () => {
    const { follows } = await seriesPage('following');

    fireEvent.click(screen.getByRole('button', { name: 'Switch Edition Line' }));
    fireEvent.input(screen.getByLabelText('ISBN of the first Volume you collect in the new Edition Line'), { target: { value: lineA[3].isbn } });
    fireEvent.submit(screen.getByRole('button', { name: 'Switch' }).closest('form')!);

    expect(await screen.findByText('This book is already in your Edition Line.')).toBeTruthy();
    expect(follows()[0]).toMatchObject({ anchorIsbn: lineA[0].isbn });
  });

  test('from the Book page of a Volume, that Volume is marked; from anywhere else, none is', async () => {
    const marked = () => document.querySelectorAll('.series-spine[data-current] [aria-current="true"]');
    await seriesPage(undefined, all, blacksad.id, [lineA, lineB], [], undefined, true);
    expect([...marked()].map((spine) => spine.querySelector('[aria-hidden="true"]:not(.series-spine-bar)')?.textContent)).toEqual(['3']);

    cleanup();
    await seriesPage();
    expect(marked()).toHaveLength(0);
  });

  test('a book of no Series says so', async () => {
    const { space } = memorySpace();
    const alone = volume(1, 'A', { series: null });
    render(<Series isbn={alone.isbn} sources={{ open: () => Promise.resolve(space), volumes: () => Promise.resolve([alone]), editions: () => Promise.resolve(new Map()), lines: () => Promise.resolve([]), reports: fakeReports().sources }} />);

    expect(await screen.findByText('The Catalog knows no Series for this book.')).toBeTruthy();
  });
});

describe('Release Reports on the Series page (ADR 0023)', () => {
  const six = isbn('979109999006');
  const reportRows = () => within(screen.getByRole('list', { name: 'Upcoming and reported Volumes' })).getAllByRole('listitem');

  test('"Report a Volume" sends "It\'s out" with a typed ISBN and today as the day; the report shows "Unconfirmed", and Withdraw takes it back', async () => {
    const reports = fakeReports();
    await seriesPage('following', all, blacksad.id, [lineA, lineB], [], undefined, false, reports.sources);

    fireEvent.click(screen.getByRole('button', { name: 'Report a Volume' }));
    const sheet = screen.getByRole('dialog', { name: 'Report a Volume' });
    expect(within(sheet).getByLabelText<HTMLInputElement>('Volume number').value).toBe('6');
    expect(within(sheet).getByLabelText<HTMLInputElement>('Release day').value).toBe(deviceToday());
    fireEvent.input(within(sheet).getByLabelText('ISBN'), { target: { value: six } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Send the report' }));

    await waitFor(() => expect(reports.sent).toEqual([{ line: lineA[0].isbn, report: { line: lineA[0].isbn, kind: 'out', volume: 6, isbn: six, day: deviceToday() } }]));
    const row = await screen.findByText('Volume 6');
    const item = row.closest('li')!;
    expect(within(item).getByText('Unconfirmed')).toBeTruthy();
    fireEvent.click(within(item).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(reports.withdrawn).toEqual([101]));
    await waitFor(() => expect(screen.queryByText('Volume 6')).toBeNull());
  });

  // ui-direction, "Destructive actions": Undo in the toast, the danger colour.
  test('Withdraw offers Undo in its toast: Undo sends the same report again', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div data-toasts></div>
      <template data-toast-template>
        <div data-toast><p data-toast-text></p><button type="button" data-toast-action hidden></button><button type="button" data-toast-close></button></div>
      </template>`,
    );
    const mine: ShownReport = { id: 7, kind: 'announced', volume: 6, isbn: null, day: '2027-01-20', state: 'unconfirmed', mine: true, reportedAt: '2026-11-30T10:00:00.000Z' };
    const reports = fakeReports([mine]);
    await seriesPage('following', all, blacksad.id, [lineA, lineB], [], undefined, false, reports.sources);
    const withdraw = within((await screen.findByText('Volume 6')).closest('li')!).getByRole('button', { name: 'Withdraw' });
    expect(withdraw.classList.contains('button-danger')).toBe(true);

    fireEvent.click(withdraw);
    await waitFor(() => expect(reports.withdrawn).toEqual([7]));
    await waitFor(() => expect(screen.queryByText('Volume 6')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(reports.sent).toEqual([{ line: lineA[0].isbn, report: { line: lineA[0].isbn, kind: 'announced', volume: 6, isbn: null, day: '2027-01-20' } }]));
    expect(await screen.findByText('Volume 6')).toBeTruthy();
    document.querySelectorAll('[data-toasts], [data-toast-template]').forEach((each) => each.remove());
  });

  test('"It\'s out" needs an ISBN: with none, the sheet says so and sends nothing; "Announced" needs none', async () => {
    const reports = fakeReports();
    await seriesPage('following', all, blacksad.id, [lineA, lineB], [], undefined, false, reports.sources);

    fireEvent.click(screen.getByRole('button', { name: 'Report a Volume' }));
    const sheet = screen.getByRole('dialog', { name: 'Report a Volume' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Send the report' }));
    expect(await within(sheet).findByText('Scan or type the ISBN of the Volume that is out.')).toBeTruthy();
    expect(reports.sent).toEqual([]);

    fireEvent.click(within(sheet).getByLabelText('Announced'));
    fireEvent.input(within(sheet).getByLabelText('Release day'), { target: { value: '2027-01-20' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Send the report' }));
    await waitFor(() => expect(reports.sent.map(({ report }) => report)).toEqual([{ line: lineA[0].isbn, kind: 'announced', volume: 6, isbn: null, day: '2027-01-20' }]));
  });

  test('an Upcoming Volume has "It\'s out", which opens the sheet with its Volume and ISBN', async () => {
    const upcoming = volume(6, 'A', { releaseDay: '2999-01-01' });
    await seriesPage('following', [...all, upcoming], blacksad.id, [[...lineA, upcoming], lineB]);

    const item = screen.getByText('Volume 6').closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: "It's out" }));

    const sheet = screen.getByRole('dialog', { name: 'Report a Volume' });
    expect(within(sheet).getByLabelText<HTMLInputElement>('Volume number').value).toBe('6');
    expect(within(sheet).getByLabelText<HTMLInputElement>('ISBN').value).toBe(upcoming.isbn);
  });

  test('a confirmed report of another reader shows with no mark and no Withdraw', async () => {
    const theirs: ShownReport = { id: 7, kind: 'announced', volume: 6, isbn: null, day: '2027-01-20', state: 'confirmed', mine: false, reportedAt: '2026-11-30T10:00:00.000Z' };
    await seriesPage('following', all, blacksad.id, [lineA, lineB], [], undefined, false, fakeReports([theirs]).sources);

    const item = (await screen.findByText('Volume 6')).closest('li')!;
    expect(within(item).queryByText('Unconfirmed')).toBeNull();
    expect(within(item).queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(reportRows()).toHaveLength(2);
  });
});

describe('Series page of a follow saved under an older identifier (same_as, ADR 0010)', () => {
  // The Catalog minted this identifier first; it now answers wd:Q1000001, same as it.
  const minted = 'atomes:catalog.test:01M750SM80AX373XJ01DSVNDXC';
  const linked = { ...blacksad, sameAs: [minted] };
  const linkedLines = [lineA, lineB].map((line) => line.map((each) => ({ ...each, series: linked })));

  test('the Series shows as followed, and dropping it changes the same record', async () => {
    const { follows, keys } = await seriesPage('following', linkedLines.flat(), minted, linkedLines);

    expect(screen.getByText('Following')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop following' }));
    await screen.findByText('Dropped');

    expect(keys()).toEqual([minted]);
    expect(follows()).toEqual([expect.objectContaining({ series: minted, status: 'dropped' })]);
  });
});

describe('Labels on the Series page', () => {
  const createdAt = '2026-11-05T10:00:00.000Z';

  test('"+ Label" puts a new Label on the Series, and its chip takes it off the Series only', async () => {
    const { labels } = await seriesPage('following');

    fireEvent.click(await screen.findByRole('button', { name: 'Label' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'New Label for the Series' }), { target: { value: 'Noir' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    const remove = await screen.findByRole('button', { name: 'Remove the Label Noir from this Series' });
    expect(labels()).toEqual([expect.objectContaining({ name: 'Noir', works: [], series: [blacksad.id] })]);

    fireEvent.click(remove);
    await waitFor(() => expect(labels()).toEqual([expect.objectContaining({ name: 'Noir', works: [], series: [] })]));
  });

  test('one of the reader’s Labels goes on the Series in one tap and keeps its Works', async () => {
    const { labels } = await seriesPage('following', all, blacksad.id, [lineA, lineB], [{ name: 'Cats', works: [lineA[0].work.id], createdAt }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Label' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cats' }));

    expect(await screen.findByRole('button', { name: 'Remove the Label Cats from this Series' })).toBeTruthy();
    expect(labels()).toEqual([expect.objectContaining({ name: 'Cats', works: [lineA[0].work.id], series: [blacksad.id] })]);
  });
});

describe('Volume sheet', () => {
  const sheet = () => within(screen.getByRole('dialog'));
  const spine = (name: string) => screen.getByRole('button', { name });

  test('each spine is a button that opens the Volume sheet: the book as one link (cover, title, Volume, state), then its actions', async () => {
    await seriesPage('following');

    fireEvent.click(spine('Volume 2: not owned'));

    expect(sheet().getByRole('heading', { name: 'Blacksad' })).toBeTruthy();
    expect(sheet().getByText('Volume 2', { selector: '.series-hint > span' })).toBeTruthy();
    // The Edition Line is the page's: the sheet names it only for a Volume from another edition.
    expect(sheet().queryByText('Dargaud · 2001–2005')).toBeNull();
    expect(sheet().getByText('Not owned')).toBeTruthy();
    expect(sheet().getByRole('button', { name: 'I bought it' })).toBeTruthy();
    expect(sheet().getByRole('button', { name: 'Mark read' })).toBeTruthy();
    // The book itself is the link to its Book page.
    expect(sheet().getByRole('link').getAttribute('href')).toBe(bookHref(lineA[1].work.id));
  });

  test('"I bought it" saves one Copy of the Volume, got today, and the spine turns owned', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 18, 23, 30));
    const { copies } = await seriesPage('following');

    fireEvent.click(spine('Volume 2: not owned'));
    fireEvent.click(sheet().getByRole('button', { name: 'I bought it' }));

    await waitFor(() => expect(spine('Volume 2: owned, not read')).toBeTruthy());
    // The day on the reader's device, as Quick Add writes it (ADR 0019).
    expect(copies().filter(({ isbn: one }) => one === lineA[1].isbn)).toEqual([
      expect.objectContaining({ works: [lineA[1].work.id], acquiredAt: '2026-11-18T00:00:00.000Z' }),
    ]);
    expect(copies()).toHaveLength(3);
    // Owned now: no second Copy from the same sheet.
    expect(sheet().queryByRole('button', { name: 'I bought it' })).toBeNull();
    expect(sheet().getByText('Owned, not read')).toBeTruthy();
  });

  test('"Mark read" saves a Reading Status for the Work of the Volume, and the spine turns read', async () => {
    const { statuses } = await seriesPage('following');

    fireEvent.click(spine('Volume 3: owned, not read'));
    fireEvent.click(sheet().getByRole('button', { name: 'Mark read' }));

    await waitFor(() => expect(spine('Volume 3: read')).toBeTruthy());
    expect(statuses()).toContainEqual(expect.objectContaining({ work: lineA[2].work.id, isbn: lineA[2].isbn, status: 'read' }));
    expect(sheet().queryByRole('button', { name: 'Mark read' })).toBeNull();
  });

  test('marking a Volume of a Series not followed yet read follows it', async () => {
    const { follows } = await seriesPage();

    fireEvent.click(spine('Volume 2: not owned'));
    fireEvent.click(sheet().getByRole('button', { name: 'Mark read' }));

    await screen.findByText('Following');
    expect(follows()).toEqual([expect.objectContaining({ series: blacksad.id, anchorIsbn: lineA[1].isbn, status: 'following' })]);
  });

  test('a Volume read and not owned is outlined with the read mark, not Missing, and "Add to To Buy" puts it on To Buy by hand', async () => {
    const { toBuy } = await seriesPage('following');

    fireEvent.click(spine('Volume 2: not owned'));
    fireEvent.click(sheet().getByRole('button', { name: 'Mark read' }));

    await waitFor(() => expect(spine('Volume 2: read, not owned')).toBeTruthy());
    expect(count('missing')).toBe('0');
    expect(screen.queryByRole('heading', { name: 'Missing Volumes' })).toBeNull();
    expect(sheet().getByText('Read, not owned')).toBeTruthy();

    fireEvent.click(sheet().getByRole('button', { name: 'Add to To Buy' }));

    await waitFor(() => expect(sheet().getByText('On your To Buy list')).toBeTruthy());
    expect(toBuy()).toEqual([expect.objectContaining({ isbn: lineA[1].isbn })]);
    expect(sheet().queryByRole('button', { name: 'Add to To Buy' })).toBeNull();
  });

  test('a Volume the Catalog lacks is in the Missing list, counted apart; its ISBN typed in its sheet puts it in the Edition Line, and the Missing list counts it', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div data-toasts></div>
      <template data-toast-template>
        <div data-toast><p data-toast-text></p><button type="button" data-toast-action hidden></button><button type="button" data-toast-close></button></div>
      </template>`,
    );
    // The Catalog has no Edition of Volume 2; the reader owns 1 and 3.
    const gap = lineA.filter(({ volume: n }) => n !== 2);
    const scanned = volume(2, 'A', { isbn: '9782072927515', title: 'Blacksad 2' });
    const corrections: [string, unknown][] = [];
    const scan: VolumeScanSources = {
      lookup: (isbn) => Promise.resolve(isbn === scanned.isbn ? { found: { ...scanned, series: null, volume: null, volumes: [] } } : { notFound: true }),
      correct: (isbn, correction) => {
        corrections.push([isbn, correction]);
        gap.splice(1, 0, scanned);
        return Promise.resolve({ found: scanned });
      },
      uncorrect: () => Promise.resolve({ failed: true }),
    };
    await seriesPage('following', [...gap, ...lineB], blacksad.id, [gap, lineB], [], scan);

    expect([count('missing'), count('not in the Catalog')]).toEqual(['0', '1']);
    expect(missingList()).toEqual(['2']);
    // Not on To Buy: the Catalog has no ISBN to buy.
    expect(screen.queryByText('They are on your To Buy list.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Volume 2, not in the Catalog yet' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Add Volume 2 to the Catalog' }));
    fireEvent.input(sheet.getByLabelText('ISBN'), { target: { value: '978-2-07-292751-5' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Add Volume 2' }));

    expect(await screen.findByText('Volume 2 joins the Edition Line. Every reader sees it.')).toBeTruthy();
    expect(corrections).toEqual([[scanned.isbn, { anchor: lineA[0].isbn, volume: 2 }]]);
    await waitFor(() => expect([count('missing')]).toEqual(['1']));
    expect(screen.queryByText('not in the Catalog', { selector: 'dt' })).toBeNull();
    expect(missingList()).toEqual(['2']);
    expect(screen.queryByRole('button', { name: 'Volume 2, not in the Catalog yet' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Add Volume 2 to the Catalog' })).toBeNull();
    // Its toast offers Undo: no other test must find it.
    document.body.innerHTML = '';
  });

  // A modal <dialog>: the browser closes it on Escape (happy-dom does not; checked in a browser).
  test('the sheet is modal; Close and a tap on the backdrop close it', async () => {
    await seriesPage('following');
    const dialog = screen.getByRole<HTMLDialogElement>('dialog', { hidden: true });

    fireEvent.click(spine('Volume 2: not owned'));
    expect(dialog.open).toBe(true);
    fireEvent.click(sheet().getByRole('button', { name: 'Close' }));
    expect(dialog.open).toBe(false);

    fireEvent.click(spine('Volume 4: not owned'));
    expect(sheet().getByText('Volume 4', { selector: '.series-hint > span' })).toBeTruthy();
    fireEvent.click(dialog);
    expect(dialog.open).toBe(false);
  });
});

describe('Series page after Series Onboarding', () => {
  test('a toast says how many Copies were added, and Undo removes exactly those, once', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div data-toasts></div>
      <template data-toast-template>
        <div data-toast><p data-toast-text></p><button type="button" data-toast-action hidden></button><button type="button" data-toast-close></button></div>
      </template>`,
    );
    const { space, stored } = memorySpace();
    const copy = (n: number): Copy => ({ isbn: lineA[n - 1].isbn, works: [lineA[n - 1].work.id], createdAt: '2026-11-14T11:00:00.000Z' });
    // Quick Add saved Volume 3; Series Onboarding added Volumes 1 and 2.
    const quickAdd = await saveCopy(space, copy(3));
    const added = [await saveCopy(space, copy(1)), await saveCopy(space, copy(2))];
    handOverAddedCopies(sessionStorage, { rkeys: added.map(({ rkey }) => rkey), text: '2 Copies added.' });
    const sources: Sources = {
      open: () => Promise.resolve(space),
      volumes: () => Promise.resolve(lineA),
      editions: () => Promise.resolve(new Map()),
      lines: () => Promise.resolve([]),
      reports: fakeReports().sources,
    };
    render(<Series isbn={lineA[2].isbn} sources={sources} />);

    expect(await screen.findByText('2 Copies added.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(stored(copyCollection).map(({ rkey }) => rkey)).toEqual([quickAdd.rkey]));
    expect(takeAddedCopies(sessionStorage)).toBeUndefined();
  });
});

describe('Bulk select on the Series page', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('select spines, then set Read on their Works in one action: a tap picks a Volume, it opens no sheet', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div data-toasts></div>
      <template data-toast-template>
        <div data-toast><p data-toast-text></p><button type="button" data-toast-action hidden></button><button type="button" data-toast-close></button></div>
      </template>`,
    );
    const page = await seriesPage('following');

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Volume 2: not owned' }));
    fireEvent.click(screen.getByRole('button', { name: 'Volume 4: not owned' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volume 2: not owned' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Reading Status' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Reading Status of 2 books' })).getByRole('button', { name: 'Read' }));

    expect(await screen.findByText('Read: 2 books.')).toBeTruthy();
    expect(page.statuses().filter(({ status }) => status === 'read').map(({ work }) => work)).toEqual([lineA[0].work.id, lineA[1].work.id, lineA[3].work.id]);

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('5 selected')).toBeTruthy();
  });
});
