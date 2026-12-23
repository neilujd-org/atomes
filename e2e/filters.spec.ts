import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// The desktop Library keeps one compact row (ATO-257): search, Books / Series,
// Sort, Filters and the mode. Filters opens the other filters in a sheet from
// the right, by mouse or keyboard; each filter on is a chip under the row that
// removes it, and the Filters badge counts them. The way back from a Book keeps them.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('desktop: Filters opens the sheet, a filter on shows as a chip and on the badge, and the chip removes it', async ({ page, signIn }) => {
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn();
  // One Piece 56, Glénat: read. La Horde du Contrevent: not read yet, no Series Onboarding.
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
  await page.getByRole('combobox', { name: 'Reading Status' }).selectOption({ label: 'Read' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();

  await page.goto('/library');
  const books = page.getByRole('main').getByRole('list').getByRole('link');
  await expect(books).toHaveCount(2);
  const search = page.getByRole('searchbox', { name: 'Search your Library' });
  const filters = page.getByRole('button', { name: /^Filters/ });
  const sort = page.getByRole('combobox', { name: 'Sort by' });
  // One row: the search, Sort, Filters and the mode switch share a line, and no filter shows in the toolbar.
  const top = async (locator: typeof search) => Math.round((await locator.boundingBox())!.y + (await locator.boundingBox())!.height / 2);
  const row = await top(search);
  expect([await top(sort), await top(filters), await top(page.getByRole('radiogroup', { name: 'View' }))]).toEqual([row, row, row]);
  await expect(page.getByRole('group', { name: 'Reading Status' })).toBeHidden();
  await expect(page.getByRole('button', { name: /^Remove filter/ })).toHaveCount(0);

  // Keyboard: Filters opens the sheet, Space presses a chip, Escape closes it.
  await filters.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('group', { name: 'Reading Status' }).getByRole('button', { name: 'Read', exact: true }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await expect(books).toHaveCount(1);
  await expect(filters).toHaveAccessibleName(/1 filter on/);
  const chip = page.getByRole('button', { name: 'Remove filter: Read' });
  await expect(chip).toBeVisible();
  await expect(page.getByText('1 of 2 books', { exact: true })).toBeVisible();

  // To the Book and back: the filter is still on.
  await books.first().click();
  await expect(page).toHaveURL(/\/book\?work=/);
  await islandsLoaded(page);
  await page.goBack();
  await expect(chip).toBeVisible();
  await expect(books).toHaveCount(1);

  // The mouse: the chip removes its filter.
  await chip.click();
  await expect(books).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^Remove filter/ })).toHaveCount(0);
  await expect(filters).toHaveAccessibleName('Filters');
});
