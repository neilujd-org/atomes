import { fakeAccount } from '../src/lib/server/inventaire.fake';
import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, test } from './test';

// Series Corrections sent to Inventaire from the admin panel (ATO-202). The
// E2E server answers with the fake Inventaire over the recorded answers
// (src/lib/server/admin-instance.ts): nothing reaches inventaire.io. Each
// browser corrects its own Lovecraft volume (Bragelonne), which no other spec
// uses, and finds its row by its ISBN: the list holds every Correction of the
// instance.
const books = {
  chromium: { isbn: '9791032713129', from: '10', to: '20' },
  webkit: { isbn: '9791032716854', from: '11', to: '21' },
};

test('the Admin links an Inventaire account, previews a Correction, sends it, and the Admin Log lists it', async ({ page, browserName, signIn }, testInfo) => {
  const { isbn, from, to } = books[browserName as keyof typeof books];
  await signIn('a');
  await page.goto('/settings');
  expect((await page.request.get(`/api/catalog/editions/${isbn}`)).ok()).toBe(true);
  // A new Series made by hand: Inventaire does not know it, so the send asks to create it.
  const newSeries = { title: `Lovecraft E2E ${browserName}`, publisher: 'Bragelonne', language: 'fre', height: null };
  const corrected = await page.evaluate(
    ([isbn, body]) => fetch(`/api/catalog/editions/${isbn}/correction`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body }).then(({ status }) => status),
    [isbn, JSON.stringify({ newSeries, volume: Number(to) })] as const,
  );
  expect(corrected).toBe(200);
  await adminRole(page.request, 'grant', readerDid(testInfo.project.name, testInfo.file, 'a'));

  await page.goto('/admin?part=corrections');
  const account = page.getByRole('region', { name: 'Inventaire account' });
  await account.getByLabel('Inventaire username').fill(fakeAccount.username);
  await account.getByLabel('Password').fill(fakeAccount.password);
  await account.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(account).toContainText(`Linked as ${fakeAccount.username}`);

  const row = page.locator(`[data-correction="${isbn}"]`);
  await expect(row).toContainText('Not sent');
  await expect(row).toContainText(`→ ${to}`);
  await row.getByRole('button', { name: 'Preview' }).click();
  await expect(row).toContainText(`Volume number: ${from} → ${to}`);
  await expect(row).toContainText('The Edition Line is not sent');

  await expect(row.getByRole('radio', { name: `Create the Series “${newSeries.title}”` })).toBeChecked();
  await row.getByRole('button', { name: 'Send to Inventaire' }).click();
  // A Series made on Inventaire is public: a second yes that names it.
  await page.getByRole('dialog', { name: `Create “${newSeries.title}” on Inventaire?` }).getByRole('button', { name: 'Create the Series' }).click();
  await expect(row.locator('.state')).toHaveText('Sent');
  await expect(row.getByRole('link', { name: 'History on Inventaire' })).toHaveAttribute('href', /^https:\/\/inventaire\.io\/entity\/inv:[0-9a-f]+\/history$/);

  await page.getByRole('link', { name: 'Log', exact: true }).click();
  await expect(page.locator('.rows.log tbody', { hasText: 'Sent a Series Correction to Inventaire' }).filter({ hasText: isbn })).toHaveCount(1);
});
