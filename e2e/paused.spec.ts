import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('Paused: the book leaves Reading now, the Library filter "Paused" finds it, and reading again keeps the start day', async ({ page, signIn }) => {
  await signIn();
  // La Horde du Contrevent: a recorded standalone novel, so no Series Onboarding.
  await quickAdd(page, '9782072927515');
  await page.getByRole('link', { name: 'Open its Book page' }).click();
  await expect(page).toHaveURL(/\/book/);
  const bookUrl = page.url();

  const status = page.getByRole('combobox', { name: 'Reading Status' });
  const started = page.getByLabel('Started on');
  await status.selectOption({ label: 'Reading' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  // A start day in the past, so "keeps the start day" cannot pass by chance on today.
  await started.fill('2026-01-05');
  await expect(page.locator('[data-book]')).not.toHaveAttribute('inert');

  await page.goto('/');
  const readingNow = page.getByRole('region', { name: 'Reading now' });
  await expect(readingNow.getByRole('link', { name: /La Horde du Contrevent/i })).toBeVisible();

  // Paused keeps the start day and shows no finish day.
  await page.goto(bookUrl);
  await status.selectOption({ label: 'Paused' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await page.reload();
  await expect(status).toHaveValue('paused');
  await expect(started).toHaveValue('2026-01-05');
  await expect(page.getByLabel('Finished on')).toBeHidden();

  // Not read now, and not Owned-Unread either: Home lists it nowhere.
  await page.goto('/');
  await islandsLoaded(page);
  await expect(page.getByRole('main').getByRole('link', { name: /^Statistics \d{4}/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Reading now' })).toHaveCount(0);

  await page.goto('/library');
  await islandsLoaded(page);
  await page.getByRole('button', { name: 'Sort and filter' }).click();
  await page.getByRole('button', { name: /^Paused/ }).click();
  await page.getByRole('button', { name: 'Show 1 book' }).click();
  await expect(page.getByRole('main').getByRole('list').getByRole('link', { name: /La Horde du Contrevent/i })).toBeVisible();

  // Reading again keeps the start day.
  await page.goto(bookUrl);
  await status.selectOption({ label: 'Reading' });
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await page.reload();
  await expect(status).toHaveValue('reading');
  await expect(started).toHaveValue('2026-01-05');
});
