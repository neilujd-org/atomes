import type { Page } from '@playwright/test';
import { expect, test } from './test';

// The days of the Book page (ADR 0019), on a 390 px phone: the reader forgot
// "Already mine", so the Copy and the read have today as their day. The clear
// button next to each day removes it (a date field on iOS cannot be emptied);
// then the book counts in All time only. The reader finds the book in the list
// of the Copies added in the month, on Statistics.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('Remove the day of the Copy and of the read on the Book page: the book counts in All time, not in this year', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/check');
  // Réglez-lui son compte !: a recorded standalone book, so no Series Onboarding.
  await page.getByLabel('ISBN', { exact: true }).fill('9782265144026');
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByRole('dialog', { name: 'Shelf Check' }).getByRole('button', { name: 'I have it' }).click();
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);

  // Statistics lists the Copies added in the picked month (this month): the
  // reader finds the book there and opens its Book page.
  await page.goto('/statistics');
  const added = page.getByRole('heading', { name: /^Added in / });
  await expect(added).toBeVisible();
  await page.getByRole('link', { name: 'Réglez-lui son compte !' }).click();

  const day = page.getByLabel('Got on, Copy with ISBN 9782265144026');
  await expect(day).not.toHaveValue('');
  await page.getByRole('button', { name: 'Remove the day, Copy with ISBN 9782265144026' }).click();
  await expect(page.getByRole('button', { name: 'Remove the day, Copy with ISBN 9782265144026' })).toBeHidden();
  await expect(day).toHaveValue('');
  await expect(day).toBeFocused();

  // Reading, then Read: Started on and Finished on get today; both clear buttons remove them.
  const status = page.getByRole('combobox', { name: 'Reading Status' });
  await status.selectOption({ label: 'Reading' });
  await expect(page.getByLabel('Started on')).not.toHaveValue('');
  await status.selectOption({ label: 'Read' });
  for (const [field, clear] of [
    ['Finished on', 'Remove the finish day'],
    ['Started on', 'Remove the start day'],
  ]) {
    await expect(page.getByLabel(field)).not.toHaveValue('');
    await page.getByRole('button', { name: clear }).click();
    await expect(page.getByLabel(field)).toHaveValue('');
    await expect(page.getByRole('button', { name: clear })).toBeHidden();
  }
  await islandsLoaded(page);

  await page.goto('/statistics');
  await expect(page.getByRole('heading', { name: /^Added in / })).toHaveCount(0);
  await expect(page.getByText('1 book read has no date. It counts in the totals, not by month.')).toBeVisible();
  await islandsLoaded(page);
});
