import { expect, test } from './test';

// Settings has one page per section (ATO-264): /settings lists them, and an
// address of the old single page opens the right section.
test('Settings lists its sections, opens one, goes Back to the list, and an old hash opens the right section', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Display/ }).click();
  await expect(page).toHaveURL(/\/settings\/display$/);
  await expect(page.getByRole('heading', { name: 'Display', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Display' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'About' })).toBeHidden();

  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // The old hash of a section, then one that names no section: the list stays.
  await page.goto('/settings#profile-title');
  await expect(page).toHaveURL(/\/settings\/profile$/);
  await page.goto('/settings#admin-title');
  await page.getByRole('link', { name: /^Display/ }).waitFor();
  await expect(page).toHaveURL(/\/settings#admin-title$/);

  expect((await page.goto('/settings/nothing'))!.status()).toBe(404);
});
