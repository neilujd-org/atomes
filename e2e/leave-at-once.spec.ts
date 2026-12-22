import { expect, test } from './test';

// A reader who leaves a screen during its session check reaches the screen
// they chose, never the sign-in screen (ATO-66). The risk is on a device with
// no saved account yet, the first screen after a sign-in: WebKit cuts the
// check with the same TypeError as offline. signIn() opens no page, so this
// device has no saved account.

test('leaving the first screen during its session check reaches the next screen', async ({ page, signIn }) => {
  await signIn();
  // The check waits 1 s, so the reader always leaves while it waits.
  await page.route('**/api/session', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue().catch(() => {});
  });
  const asked = page.waitForRequest('**/api/session');
  await page.goto('/library');
  await asked;
  await page.goto('/check');
  await expect(page.getByLabel('ISBN', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/check$/);
});

test('offline with no saved account, a screen still opens the sign-in screen (ADR 0002, ADR 0013)', async ({ page, signIn }) => {
  await signIn();
  await page.route('**/api/session', (route) => route.abort('internetdisconnected'));
  await page.goto('/library');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Flibrary$/);
});
