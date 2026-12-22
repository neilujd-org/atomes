import { expect, test } from './test';

// The Series page header shows the Series logo when the Catalog knows one
// (ATO-60): a picture with an empty alt, the Series title stays the heading.
// A Series with no logo, or a logo that does not load, keeps the cover.

test('the Series page shows the Series logo, and the cover when there is no logo', async ({ page, signIn }) => {
  await signIn();

  // Naruto 1, Kana: its Series has a logo on Wikidata (recorded as a PNG).
  await page.goto('/series?isbn=9782871294146');
  await expect(page.getByRole('heading', { level: 1, name: 'Naruto' })).toBeVisible();
  const logo = page.locator('.series-logo img');
  await expect(logo).toHaveAttribute('alt', '');
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(330);
  await expect(page.locator('.series-stage')).toHaveCount(0);

  // One Piece 56, Glénat: its Series has no logo, so the header shows a cover.
  await page.goto('/series?isbn=9782723478991');
  await expect(page.locator('.series-stage .series-cover')).toBeVisible();
  await expect(page.locator('.series-logo')).toHaveCount(0);
});

test('a Series logo that does not load leaves the cover in the header', async ({ page, signIn }) => {
  await signIn();
  await page.route('**/api/catalog/editions/*/logo', (route) => route.fulfill({ status: 404 }));
  await page.goto('/series?isbn=9782871294146');
  await expect(page.locator('.series-stage .series-cover')).toBeVisible();
  await expect(page.locator('.series-logo')).toHaveCount(0);
});
