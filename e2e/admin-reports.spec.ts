import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, quickAdd, test } from './test';

// Release Reports in the admin panel (ADR 0023, CORE-216). Kaamelott 9
// (Casterman): its Edition Line is recorded, and no other spec follows it, so
// an approved report reaches no other journey. Chromium and WebKit run at the
// same time on one server: each reports Volume 10 with its own ISBN (both
// valid, unknown to every source), and finds its own row by it.
const kaamelott9 = '9782203085053';
const isbnOf = (browser: string) => (browser === 'chromium' ? '9782203255647' : '9791099999986');

test('B reports "It\'s out"; the Admin sees it with the Unconfirmed reports, approves it, and the Admin Log lists it', async ({ page, browserName, signIn }, testInfo) => {
  const isbn = isbnOf(browserName);
  await signIn();
  await quickAdd(page, kaamelott9);
  await expect(page.getByRole('switch', { name: /Tell me when a new Volume is out/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
  await page.getByRole('button', { name: 'Report a Volume' }).click();
  const sheet = page.getByRole('dialog', { name: 'Report a Volume' });
  // The sheet proposes the Volume after the last one, which the other
  // browser's approved report can move: name Volume 10.
  await sheet.getByLabel('Volume number').fill('10');
  await sheet.getByLabel('ISBN', { exact: true }).fill(isbn);
  await sheet.getByRole('button', { name: 'Send the report' }).click();
  await expect(sheet).toBeHidden();

  // The Admin: Settings counts the Unconfirmed reports on the link to the panel.
  await signIn('a');
  await adminRole(page.request, 'grant', readerDid(testInfo.project.name, testInfo.file, 'a'));
  await page.goto('/settings');
  await expect(page.getByText(/\d+ Unconfirmed Release Reports?/)).toBeVisible();
  await page.locator('[data-admin-link]').getByRole('link', { name: 'Admin panel' }).click();
  await page.getByRole('link', { name: 'Reports', exact: true }).click();

  const unconfirmed = page.getByRole('region', { name: 'Unconfirmed' });
  const row = unconfirmed.locator('tbody', { hasText: isbn });
  await expect(row).toContainText(/Kaamelott, Volume 10/i);
  await expect(row).toContainText(/A-[A-Z0-9]{6}/);
  await row.getByRole('button', { name: /^Approve the report of Kaamelott, Volume 10$/i }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Last confirmed' }).locator('tbody', { hasText: isbn })).toContainText('Approved');

  await page.getByRole('link', { name: 'Log', exact: true }).click();
  await expect(page.locator('.rows.log tbody', { hasText: 'Approved a Release Report' }).filter({ hasText: isbn })).toHaveCount(1);
});
