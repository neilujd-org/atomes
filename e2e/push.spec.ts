import { expect, test } from './test';

// New Volume alerts (ADR 0023). This E2E server has test push keys
// (playwright.config.ts); service workers are blocked and the watch does not
// run, so no push is sent, and the page asks no host but the dev server (test.ts).
test('with push keys, Settings shows New Volume alerts: the switch, or on an iPhone browser tab the Add to Home Screen card', async ({ page, signIn, browserName }) => {
  await signIn();
  await page.goto('/settings/alerts');
  const alerts = page.getByRole('region', { name: 'New Volume alerts' });
  const toggle = alerts.getByRole('switch', { name: 'New Volume alerts on this device' });

  // Chromium gets the iPhone screen, not its user agent; WebKit is the iPhone (Safari in a tab).
  if (browserName === 'webkit') {
    await expect(alerts.getByText('Add to Home Screen', { exact: true })).toBeVisible();
    await expect(toggle).toHaveCount(0);
  } else {
    await expect(toggle).toBeVisible();
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await expect(alerts.getByText('Add to Home Screen', { exact: true })).toBeHidden();
  }
});

// An instance with no push keys: /api/push answers as such a server does
// (push-api.test.ts checks that answer), since this server has keys.
test('with no push keys, Settings shows no New Volume alerts', async ({ page, signIn }) => {
  await page.route('**/api/push', (route) => route.fulfill({ json: { publicKey: null } }));
  await signIn();
  const asked = page.waitForResponse('**/api/push');
  await page.goto('/settings/alerts');
  await asked;
  // The page has handled the answer: the script that asks also enables Delete my account.
  await expect(page.getByRole('button', { name: 'Delete my account', includeHidden: true }).first()).toBeEnabled();

  await expect(page.getByRole('region', { name: 'New Volume alerts' })).toBeHidden();
  await expect(page.getByRole('switch', { name: 'New Volume alerts on this device' })).toHaveCount(0);
  await expect(page.getByText('Add to Home Screen', { exact: true })).toBeHidden();
});
