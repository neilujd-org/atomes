import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// The Reading Goal (ATO-200, ADR 0019), on a 390 px phone: the reader sets 24
// books for this year, marks a book read today, and the count goes up by one.
// Offline, a change of the goal shows at once and is sent when the server can
// be reached again. (Pages cannot load offline here: the service worker runs
// only in a built server.)

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);
const goalLine = (page: Page) => page.locator('.stats-goal-line');
// La Horde du Contrevent: a recorded Catalog answer.
const horde = '9782072927515';

test('set a goal of 24, a book read today counts against it, and a change made offline is sent later', async ({ page, context, signIn }) => {
  test.slow();
  await signIn();
  await quickAdd(page, horde);
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);
  const year = await page.evaluate(() => String(new Date().getFullYear()));

  await page.goto('/statistics');
  await page.getByRole('button', { name: 'Set a Reading Goal' }).click();
  await page.getByLabel(`Books to read in ${year}`).fill('24');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Goal: 24 books' })).toBeVisible();
  await expect(goalLine(page)).toHaveText(/^0 of 24\b/);
  await islandsLoaded(page);

  // Read today, on the Book page.
  await page.goto('/library');
  await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' }).click();
  await expect(page).toHaveURL(/\/book/);
  await page.getByRole('combobox', { name: 'Reading Status' }).selectOption({ label: 'Read' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await islandsLoaded(page);

  await page.goto('/statistics');
  await expect(goalLine(page)).toHaveText(/^1 of 24\b/);
  await islandsLoaded(page);

  // Offline: the goal changes on the device at once, and goes to the Library once online.
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel(`Books to read in ${year}`).fill('30');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Waiting: saved on this device/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Goal: 30 books' })).toBeVisible();
  await expect(goalLine(page)).toHaveText(/^1 of 30\b/);

  await context.setOffline(false);
  await expect(page.getByText('Saved to your Library.')).toBeVisible({ timeout: 15_000 });
  // The server has it: the record of the year, for this Account.
  const stored = await page.request.get(`/api/library/app.atomes.goal/${year}`);
  expect(await stored.json()).toMatchObject({ rkey: year, value: { year: Number(year), books: 30 } });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Goal: 30 books' })).toBeVisible();
  await expect(goalLine(page)).toHaveText(/^1 of 30\b/);
  await islandsLoaded(page);
});
