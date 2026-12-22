import type { Page } from '@playwright/test';
import { expect, test } from './test';

// Already mine before the add (ADR 0019), on a 390 px phone: the reader
// chooses it on the Shelf Check result, above the adds. The Copy and the read
// get no day, so the book counts in All time, not in this year, and the toast
// offers no "Already mine" after the add.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('Already mine, then Add and mark as read: the book counts in All time, not in this year', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/check');
  // La Horde du Contrevent: a recorded standalone novel, so no Series Onboarding.
  await page.getByLabel('ISBN', { exact: true }).fill('9782072927515');
  await page.getByRole('button', { name: 'Look up' }).click();
  const result = page.getByRole('dialog', { name: 'Shelf Check' });
  const when = result.getByRole('radiogroup', { name: 'When did you get it?' });
  await expect(when.getByRole('radio', { name: 'Got today' })).toBeChecked();
  await when.getByRole('radio', { name: 'Already mine' }).check();
  await result.getByRole('button', { name: 'Add and mark as read' }).click();
  await expect(page.getByText(/is in your Library\. It has no date: it counts in All time/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Already mine' })).toHaveCount(0);
  await islandsLoaded(page);

  await page.goto('/statistics');
  await expect(page.getByRole('group', { name: 'Period' }).getByRole('button')).toHaveText(['All time', String(new Date().getFullYear())]);
  await expect(page.getByText('1 book read has no date. It counts in the totals, not by month.')).toBeVisible();
  await islandsLoaded(page);
});
