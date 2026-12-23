import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// The Book page in two columns on desktop, one on the phone (ATO-260): Reading
// Status and Private Note in the first column, the Copies and the rest in the
// second; no width scrolls sideways, and the keyboard reads the columns in order.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);
const card = (page: Page, title: string) => page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function box(page: Page, title: string) {
  const found = await card(page, title).boundingBox();
  if (!found) throw new Error(`No box for the ${title} card`);
  return found;
}

// No sideways scroll: neither the window nor a box that scrolls (the desktop
// panel) is wider than it shows, and every card ends inside the window.
async function noSideScroll(page: Page) {
  const wide = await page.evaluate(() => {
    const scrollers = [document.documentElement, ...[...document.querySelectorAll('body *')].filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowX))];
    const tooWide = scrollers.filter((element) => element.scrollWidth > element.clientWidth + 1);
    const outside = [...document.querySelectorAll('main .card')].filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1);
    return [...tooWide, ...outside].map((element) => element.className || element.tagName);
  });
  expect(wide).toEqual([]);
}

test('two columns on desktop, one on the phone, in reading order', async ({ page, signIn, browserName }) => {
  test.slow();
  await signIn();
  // La Horde du Contrevent: a recorded standalone novel, so no Series Onboarding.
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);
  await page.goto('/library');
  await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' }).click();
  await expect(page).toHaveURL(/\/book/);
  await expect(card(page, 'Your Copies').getByRole('listitem')).toHaveCount(1);
  await islandsLoaded(page);

  // Phone: one column, the sections one under the other.
  let status = await box(page, 'Reading Status');
  let copies = await box(page, 'Your Copies');
  expect(copies.x).toBeCloseTo(status.x, 0);
  expect(copies.y).toBeGreaterThan(status.y + status.height);
  await noSideScroll(page);

  // Desktop: Reading Status and Copies side by side, at the same top.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(async () => (await box(page, 'Your Copies')).x).toBeGreaterThan(status.x + status.width);
  status = await box(page, 'Reading Status');
  copies = await box(page, 'Your Copies');
  expect(copies.y).toBeCloseTo(status.y, 0);
  expect(copies.x).toBeGreaterThanOrEqual(status.x + status.width);
  const note = await box(page, 'My note');
  expect(note.x).toBeCloseTo(status.x, 0);
  const labels = await box(page, 'Labels');
  expect(labels.x).toBeCloseTo(copies.x, 0);
  await noSideScroll(page);

  // The keyboard goes down the first column, then down the second. Tab in
  // WebKit skips buttons and links, as Safari does by default: Alt+Tab does not.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.getByRole('combobox', { name: 'Reading Status' }).focus();
  const cards: string[] = [];
  for (let step = 0; step < 40 && cards.at(-1) !== 'Labels'; step += 1) {
    const title = await page.evaluate(() => document.activeElement?.closest('section')?.querySelector('h2')?.textContent ?? '');
    if (title && title !== cards.at(-1)) cards.push(title);
    await page.keyboard.press(tab);
  }
  expect(cards).toEqual(['Reading Status', 'My note', 'Your Copies', 'Labels']);

  // Each width between: no sideways scroll.
  for (const width of [960, 1200, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await noSideScroll(page);
  }
});
