import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Books / Series does not move the Library (ATO-263): the switch, the search,
// Select and the start of the list keep their place, on the phone and on
// desktop, also when Books scrolls and Series is too short to scroll.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

// Where each part is, in CSS pixels. The first card keeps its place and width;
// its height follows its text.
const places = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) => {
      const found = document.querySelector(selector);
      if (!found) return `${selector}: none`;
      const { x, y, width, height } = found.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join(' ');
    };
    const { x, y, width } = document.querySelector('main .library-grid li')!.getBoundingClientRect();
    return {
      switch: box('[role="radiogroup"][aria-label="Show"]'),
      search: box('#library-search, .library-search-toggle'),
      select: box('.library-search-row > button:last-child'),
      first: [x, y, width].map(Math.round).join(' '),
    };
  });

test('Books / Series keeps the switch, the search, Select and the start of the list in place', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // One Piece 56, Glénat: Series Onboarding adds Volumes 1 to 56, so Books
  // scrolls and Series shows one card.
  await quickAdd(page, '9782723478991');
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/, { timeout: 30_000 });
  await islandsLoaded(page);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/library');
    const books = page.getByRole('main').getByRole('list').getByRole('link');
    await expect(books.first()).toBeVisible();
    // A classic scrollbar, which takes room, as on Windows or a Mac with a mouse:
    // WebKit draws it; headless Chromium draws none.
    await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px; } ::-webkit-scrollbar-thumb { background: gray; }' });
    const switchTo = (name: string) => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name }).check();

    const inBooks = await places(page);
    await switchTo('Series');
    await expect(books).toHaveCount(1);
    expect(await places(page), `${width} px, Series`).toEqual(inBooks);
    await switchTo('Books');
    await expect(books.first()).toHaveAttribute('href', /\/book\?work=/);
    expect(await places(page), `${width} px, back to Books`).toEqual(inBooks);
  }
});
