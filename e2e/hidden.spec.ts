import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Hidden (ADR 0022, ATO-179). A has One Piece 56 on a Shared Profile with Owned
// books and Statistics, and a Label on the Series. B sees the book and the
// count. A hides the Label from the Library filter: B sees neither. A shows it
// again from Profile settings: B sees both. The name holds the browser, so the
// Chromium and WebKit runs, which share one server, never find each other's Profile.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('A hides a Label: B no longer sees its Works, and the Statistics count drops', async ({ page, signIn, browserName }) => {
  test.slow();
  const name = `Hedy ${browserName}`;

  await signIn();
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
  await page.getByRole('main').getByRole('link', { name: 'One Piece', exact: true }).click();
  await page.getByRole('button', { name: 'Label', exact: true }).click();
  await page.getByRole('textbox', { name: 'New Label for the Series' }).fill('Shōnen');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove the Label Shōnen from this Series' })).toBeVisible();
  await islandsLoaded(page);

  // The Copy and the Label reached the server (the device sends its write queue there).
  const saved = async (collection: string) => ((await (await page.request.get('/api/account/export')).json()) as { records: Record<string, unknown[]> }).records[collection];
  await expect.poll(async () => (await saved('app.atomes.copy')).length).toBe(1);
  await expect.poll(async () => (await saved('app.atomes.label')).length).toBe(1);

  await page.goto('/settings/profile');
  const profile = page.getByRole('region', { name: 'Profile' });
  await profile.getByLabel('Display name').fill(name);
  await profile.getByLabel('Audience').selectOption('Shared');
  await profile.getByRole('switch', { name: 'Owned books' }).check();
  await profile.getByRole('switch', { name: 'Statistics' }).check();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();
  const link = (await profile.locator('[data-profile-link]').getAttribute('href'))!;
  // The long link stays inside the phone: a wider page zooms out, and taps miss their button.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await expect(profile.getByText('Nothing is Hidden.')).toBeVisible();

  const seenByB = async () => {
    await signIn('other');
    await page.goto(link);
    return page.getByRole('region', { name: 'Owned books' }).getByRole('listitem');
  };
  await expect(await seenByB()).toHaveCount(1);
  await expect(page.locator('[data-stat="owned"]')).toHaveText('1');

  // A hides the Label from the Library filter.
  await signIn();
  await page.goto('/library');
  await page.getByRole('button', { name: 'Sort and filter' }).click();
  await page.getByRole('button', { name: /^Shōnen/ }).click();
  await page.getByRole('switch', { name: 'Hide this Label from your Profile' }).click();
  await expect(page.getByRole('switch', { name: 'Hide this Label from your Profile' })).toBeChecked();

  await expect(await seenByB()).toHaveCount(0);
  await expect(page.locator('[data-stat="owned"]')).toHaveText('0');

  // A sees what is Hidden in Profile settings and shows it again.
  await signIn();
  await page.goto('/settings/profile');
  const hidden = page.getByRole('region', { name: 'Profile' }).getByRole('list', { name: 'Hidden' });
  await expect(hidden.getByRole('listitem')).toContainText('Shōnen');
  await hidden.getByRole('button', { name: 'Show Shōnen again' }).click();
  await expect(page.getByText('Nothing is Hidden.')).toBeVisible();

  await expect(await seenByB()).toHaveCount(1);
  await expect(page.locator('[data-stat="owned"]')).toHaveText('1');
});
