import { expect, test } from './test';

// Guests of a Private Profile (ADR 0022, ATO-180). A keeps the Private
// Audience; B finds A by name, sees the display name and "Ask to see", asks and
// sees "Asked"; A sees the badge on Settings and accepts; B sees the Profile.
// The name holds the browser: Chromium and WebKit share one server.
test('A accepts the request of B to see a Private Profile', async ({ page, signIn, browserName }) => {
  test.slow();
  const name = `Grace ${browserName}`;

  await signIn();
  await page.goto('/settings');
  const profile = page.getByRole('region', { name: 'Profile' });
  await profile.getByLabel('Display name').fill(name);
  await profile.getByRole('switch', { name: 'Owned books' }).check();
  await profile.getByRole('switch', { name: 'Statistics' }).check();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();
  await expect(profile.getByLabel('Audience')).toHaveValue('private');

  await signIn('other');
  await page.goto('/settings');
  const finder = page.getByRole('region', { name: 'Profile' });
  await finder.getByLabel('Find a reader by name').fill(name);
  await finder.getByRole('button', { name: 'Find', exact: true }).click();
  await finder.getByRole('list', { name: 'Readers found' }).getByRole('link', { name }).click();

  // Not a Guest: the display name and "Ask to see", no part.
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.locator('[data-stat]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ask to see' }).click();
  await expect(page.getByText('Asked', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask to see' })).toHaveCount(0);
  const profileUrl = page.url();

  await signIn();
  await page.goto('/settings');
  await expect(page.locator('[data-guest-badge]:visible')).toHaveText('1');
  const guests = page.getByRole('region', { name: 'Guests' });
  await expect(guests.getByRole('list', { name: 'Requests to see your Profile' }).getByRole('listitem')).toHaveCount(1);
  await guests.getByRole('button', { name: 'Accept' }).click();
  await expect(guests.getByRole('list', { name: 'Guests', exact: true }).getByRole('listitem')).toHaveCount(1);
  await expect(page.locator('[data-guest-badge]:visible')).toHaveCount(0);

  await signIn('other');
  await page.goto(profileUrl);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.locator('[data-stat="owned"]')).toHaveText('0');
  // Reading Statuses are off: no number for them.
  await expect(page.locator('[data-stat="read"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask to see' })).toHaveCount(0);
});
