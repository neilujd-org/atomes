import { expect, quickAdd, test } from './test';

// Profiles (ADR 0022, ATO-178). A sets a display name, turns on Owned books and
// Statistics and picks Shared; B finds A by name and sees the book and the
// numbers. The name holds the browser, so the Chromium and WebKit runs, which
// share one server, never find each other's Profile.
test('A shares a Profile with Owned books and Statistics, and B finds it by name', async ({ page, signIn, browserName }) => {
  test.slow();
  const name = `Ada ${browserName}`;

  await signIn();
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  // The Copy reached the server (the device sends its write queue there).
  const copies = async () => ((await (await page.request.get('/api/account/export')).json()) as { records: Record<string, unknown[]> }).records['app.atomes.copy'];
  await expect.poll(async () => (await copies()).length).toBe(1);

  await page.goto('/settings/profile');
  const profile = page.getByRole('region', { name: 'Profile' });
  await profile.getByLabel('Display name').fill(name);
  await profile.getByLabel('Audience').selectOption('Shared');
  await profile.getByRole('switch', { name: 'Owned books' }).check();
  await profile.getByRole('switch', { name: 'Statistics' }).check();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();
  await expect(profile.locator('[data-profile-link]')).toBeVisible();

  // B finds A by name: B has no books and no Profile.
  await signIn('other');
  await page.goto('/settings/profile');
  const finder = page.getByRole('region', { name: 'Profile' });
  await finder.getByLabel('Find a reader by name').fill(name);
  await finder.getByRole('button', { name: 'Find', exact: true }).click();
  await finder.getByRole('list', { name: 'Readers found' }).getByRole('link', { name }).click();

  await expect(page).toHaveURL(/\/profile\//);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Owned books' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Owned books' }).getByRole('listitem')).toContainText('One Piece');
  await expect(page.locator('[data-stat="owned"]')).toHaveText('1');
  // Parts left off do not show.
  await expect(page.getByRole('region', { name: 'Loans' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Reading Statuses and ratings' })).toHaveCount(0);

  // A tile names its Volume, and the find field is a plain form (ATO-244).
  const owned = page.getByRole('region', { name: 'Owned books' });
  await expect(owned.getByRole('listitem')).toContainText('Volume 56');
  await owned.getByLabel('Find a title or a Series').fill('no such book');
  await owned.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(owned.getByText('No book found.')).toBeVisible();
  const profileUrl = page.url().replace(/[?#].*$/, '');

  // Statistics count the whole Library: with Owned books off, the number stays.
  await signIn();
  await page.goto('/settings/profile');
  await profile.getByRole('switch', { name: 'Owned books' }).uncheck();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();
  await signIn('other');
  await page.goto(profileUrl);
  await expect(page.locator('[data-stat="owned"]')).toHaveText('1');
  await expect(page.getByRole('region', { name: 'Owned books' })).toHaveCount(0);
});
