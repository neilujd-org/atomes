import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Settings → Experimental (ADR 0023, CORE-217). Naruto 1 (Dargaud Bénélux-Kana):
// its Edition Line is recorded, and no other spec follows it or reports in it.
// Chromium and WebKit run at the same time on one server: each B reports the
// same Volume with the same ISBN (valid, unknown to every source), so the A of
// either browser may see both reports, as one Volume.
const naruto1 = '9782871294146';
const reportedIsbn = '9791099999993';

// Follows Naruto through Series Onboarding; lands on its Series page.
async function followNaruto(page: Page) {
  await quickAdd(page, naruto1);
  await expect(page.getByRole('switch', { name: /Tell me when a new Volume is out/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
}

test('A turns on "Show Unconfirmed Release Reports" and sees the Unconfirmed report of B on New & upcoming and on the Series page', async ({ page, signIn }) => {
  // Two readers each follow a Series: longer than one journey.
  test.slow();
  // B reports "It's out" for the next Volume.
  await signIn('b');
  await followNaruto(page);
  await page.getByRole('button', { name: 'Report a Volume' }).click();
  const sheet = page.getByRole('dialog', { name: 'Report a Volume' });
  await expect(sheet.getByLabel('Volume number')).toHaveValue(/^\d+$/);
  const volume = await sheet.getByLabel('Volume number').inputValue();
  await sheet.getByLabel('ISBN', { exact: true }).fill(reportedIsbn);
  await sheet.getByRole('button', { name: 'Send the report' }).click();
  await expect(sheet).toBeHidden();

  // A follows Naruto too: with the switch off, B's report does not show.
  await signIn();
  await followNaruto(page);
  await expect(page.getByRole('button', { name: 'Report a Volume' })).toBeVisible();
  const reported = page.getByRole('list', { name: 'Upcoming and reported Volumes' }).getByRole('listitem').filter({ hasText: `Volume ${volume}` });
  await expect(reported).toHaveCount(0);
  const seriesPage = page.url();
  await page.goto('/new');
  await expect(page.getByText(/No New or Upcoming Volume/)).toBeVisible();

  await page.goto('/settings/experimental');
  const experimental = page.getByRole('region', { name: 'Experimental' });
  const toggle = experimental.getByRole('switch', { name: 'Show Unconfirmed Release Reports' });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();

  await page.goto('/new');
  const fresh = page.getByRole('region', { name: 'New' });
  await expect(fresh.getByRole('link', { name: new RegExp(`Naruto.*Volume ${volume}.*Unconfirmed`, 'i') })).toBeVisible();

  // The Series page lists it, marked, with no Withdraw: it is B's.
  await page.goto(seriesPage);
  await expect(reported.first().getByText('Unconfirmed')).toBeVisible();
  await expect(reported.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
});
