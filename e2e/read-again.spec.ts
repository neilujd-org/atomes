import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Read again (ATO-235, ADR 0019 amendment 2026-12-22), on a 390 px phone: a
// book read once is read again; the read before stays as an Earlier Read with
// its days, and Statistics counts both reads. The reader corrects the day of
// the Earlier Read, which moves it out of this year, then removes it.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);
// The lead number and its period, one line: "2 read in 2026".
const lead = (page: Page) => page.getByRole('region', { name: 'In short' }).locator('p').first();

test('read a book again: the earlier read keeps its days, counts in Statistics, and can be corrected or removed', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // La Horde du Contrevent: a recorded standalone novel, so no Series Onboarding.
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);
  const year = await page.evaluate(() => String(new Date().getFullYear()));

  await page.goto('/library');
  await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' }).click();
  await expect(page).toHaveURL(/\/book/);
  const status = page.getByRole('combobox', { name: 'Reading Status' });
  const readAgain = page.getByRole('button', { name: 'Read again' });
  // Read again shows only on a book read.
  await expect(readAgain).toBeHidden();
  await status.selectOption({ label: 'Read' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();

  // The read before becomes Earlier read 1, with its finish day (today).
  await readAgain.click();
  await expect(page.getByText('New read started.')).toBeVisible();
  await expect(status).toHaveValue('reading');
  const earlierFinished = page.getByLabel('Finished on, earlier read 1');
  await expect(earlierFinished).not.toHaveValue('');
  await expect(page.getByLabel('Started on', { exact: true })).not.toHaveValue('');

  await status.selectOption({ label: 'Read' });
  await expect(readAgain).toBeVisible();
  await islandsLoaded(page);

  // Each read counts as one book read, in the period of its finish day.
  await page.goto('/statistics');
  await expect(lead(page)).toHaveText(`2 read in ${year}`);
  await islandsLoaded(page);

  // The Earlier Read gets its real day, 2 May 2024 (it has no start day: the
  // book went from "Not yet" to Read). It leaves this year.
  await page.goBack();
  await expect(earlierFinished).not.toHaveValue('');
  await expect(page.getByLabel('Started on, earlier read 1')).toHaveValue('');
  await earlierFinished.fill('2024-05-02');
  await expect(earlierFinished).toHaveValue('2024-05-02');
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await islandsLoaded(page);
  await page.goto('/statistics');
  await expect(lead(page)).toHaveText(`1 read in ${year}`);
  await islandsLoaded(page);

  // Remove takes it out; its toast offers Undo.
  await page.goBack();
  await page.getByRole('button', { name: 'Remove earlier read 1' }).click();
  await expect(page.getByText('Earlier read removed.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Earlier reads' })).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(earlierFinished).toHaveValue('2024-05-02');
  await islandsLoaded(page);
});
