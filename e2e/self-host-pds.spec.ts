import { expect, test } from './test';

// The guide Host your own PDS (/self-host-pds): Markdown of src/guides, in the
// language of the reader, open with no session (openPaths).

test('A reader opens the PDS guide from Settings, jumps to a section, and the close icon takes them back to Settings', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/settings/about');
  await page.getByRole('region', { name: 'About' }).getByRole('link', { name: 'Host your own PDS' }).click();
  await expect(page).toHaveURL(/\/self-host-pds$/);
  await expect(page.getByRole('heading', { name: 'Host your own PDS', level: 1 })).toBeVisible();

  // The section link replaces the history entry once the page script has run.
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: 'Use your account in Atomes' }).click();
  await expect(page).toHaveURL(/\/self-host-pds#use-your-account-in-atomes$/);
  await expect(page.getByRole('heading', { name: 'Use your account in Atomes', level: 2 })).toBeInViewport();

  await page.getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/settings\/about$/);
});

test('A visitor reads the PDS guide in French, with no session', async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: 'atomes-language', value: 'fr', url: baseURL! }]);
  await page.goto('/self-host-pds');
  await expect(page.getByRole('heading', { name: 'Héberger votre propre PDS', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Règles et pièges', level: 2 })).toBeAttached();
  // No gate sends the visitor away once the page scripts have run.
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/self-host-pds$/);
});
