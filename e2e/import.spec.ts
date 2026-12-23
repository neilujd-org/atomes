// Import an Atomes export into the Library (ATO-185, ADR 0022 "Import").
import { readFile } from 'node:fs/promises';
import { expect, quickAdd, test } from './test';

// La Horde du Contrevent (9782072927515) and One Piece 56 (9782723478991): recorded Catalog answers.
test('B imports the export of A into a Library with a book of their own, and sees both and the report', async ({ page, signIn }) => {
  await signIn();
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  const copiesOf = async () => ((await (await page.request.get('/api/account/export')).json()) as { records: Record<string, unknown[]> }).records['app.atomes.copy'];
  await expect.poll(async () => (await copiesOf()).length).toBe(1);
  await page.goto('/settings/data');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export my Library' }).click();
  const file = await (await download).path();
  expect(JSON.parse(await readFile(file, 'utf8'))).toHaveProperty('profile');

  await signIn('other');
  await quickAdd(page, '9782072927515');
  await expect.poll(async () => (await copiesOf()).length).toBe(1);
  // No page script is still moving the page when Settings opens.
  await page.waitForLoadState('networkidle');

  await page.goto('/settings/data');
  await page.getByLabel('Atomes export file').setInputFiles(file);
  await expect(page.getByRole('status').filter({ hasText: 'Import done' })).toContainText('1 added, 0 replaced, 0 kept, 0 skipped');
  await expect.poll(async () => (await copiesOf()).length).toBe(2);

  await page.goto('/library');
  await expect(page.getByRole('link', { name: /^One Piece Volume 56/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Contrevent/ })).toBeVisible();

  // The same file again changes nothing: the Copy is kept.
  await page.goto('/settings/data');
  await page.getByLabel('Atomes export file').setInputFiles(file);
  await expect(page.getByRole('status').filter({ hasText: 'Import done' })).toContainText('0 added, 0 replaced, 1 kept, 0 skipped');
  expect(await copiesOf()).toHaveLength(2);
});

test('A file that is not an Atomes export is refused, and the reader sees why', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/settings/data');
  await page.getByLabel('Atomes export file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(page.getByRole('alert').filter({ hasText: 'could not be imported' })).toBeVisible();
});
