import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Rate a Work (ATO-234), on a 390 px phone: the reader rates a book with no
// Reading Status, changes and removes the Rating, and rates it offline. A mouse
// previews a Rating before the click (ATO-255).

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('rate a book, change and remove the Rating, and rate it offline', async ({ page, context, signIn }) => {
  test.slow();
  await signIn();
  // La Horde du Contrevent: a recorded standalone novel, so no Series Onboarding.
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);
  await page.goto('/library');
  await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' }).click();
  await expect(page).toHaveURL(/\/book/);

  const rating = page.getByRole('group', { name: 'My rating' });
  const remove = page.getByRole('button', { name: 'Remove my rating' });
  const status = page.getByRole('combobox', { name: 'Reading Status' });
  await expect(remove).toBeHidden();
  // The reader taps the half star (its label): the radio inside has no size of its own.
  const half = (name: string) => rating.locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) });
  const tap = (name: string) => half(name).tap();
  // The filled half stars: what the reader sees.
  const filled = rating.locator('label[data-on]');

  // A half star is one tap; the Reading Status stays "Not yet".
  await tap('3.5 stars out of 5');
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await expect(filled).toHaveCount(7);
  await expect(status).toHaveValue('unread');
  await expect(remove).toBeVisible();

  // A mouse over a half star fills the stars up to it, and saves nothing;
  // when the mouse leaves, the saved Rating shows again.
  await half('4.5 stars out of 5').hover();
  await expect(filled).toHaveCount(9);
  await expect(rating.getByRole('radio', { name: '3.5 stars out of 5', exact: true })).toBeChecked();
  await rating.getByText('My rating', { exact: true }).hover();
  await expect(filled).toHaveCount(7);
  await page.reload();
  await expect(rating.getByRole('radio', { name: '3.5 stars out of 5', exact: true })).toBeChecked();

  // A new value replaces the old one.
  await tap('5 stars out of 5');
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await page.reload();
  await expect(rating.getByRole('radio', { name: '5 stars out of 5', exact: true })).toBeChecked();

  // Remove: no star stays checked, the Reading Status stays.
  await remove.click();
  await expect(page.getByText('Rating removed.')).toBeVisible();
  await expect(remove).toBeHidden();
  await page.reload();
  await expect(rating.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(status).toHaveValue('unread');

  // Offline: the Rating waits on this device, then goes when the server can be reached.
  await islandsLoaded(page);
  await context.setOffline(true);
  await tap('1 star out of 5');
  await expect(page.getByText(/^Waiting: saved on this device/)).toBeVisible();
  await expect(rating.getByRole('radio', { name: '1 star out of 5', exact: true })).toBeChecked();
  await context.setOffline(false);
  await expect(page.getByText('Saved to your Library.')).toBeVisible();
  await page.reload();
  await expect(rating.getByRole('radio', { name: '1 star out of 5', exact: true })).toBeChecked();
});
