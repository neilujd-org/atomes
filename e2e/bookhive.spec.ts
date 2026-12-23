// Import from BookHive (ATO-196, ADR 0022 "Import from other apps"): the dev
// server reads a fake AT Protocol Account (BOOKHIVE_SOURCE=recorded,
// src/lib/server/bookhive.fake.ts) and a recorded Catalog. One Piece 56 is
// known; 9791099999993 is unknown to every source; the third book has no ISBN.
import { expect, test } from './test';

type Exported = { records: Record<string, { value: Record<string, unknown> }[] | undefined> };

test('a reader imports their BookHive library, sees the report, and a second run changes nothing', async ({ page, signIn }) => {
  await signIn();
  const recordsOf = async (collection: string) => ((await (await page.request.get('/api/account/export')).json()) as Exported).records[collection] ?? [];
  await page.goto('/settings/data');
  const status = page.getByRole('status').filter({ hasText: /books|Import finished/ });

  await page.getByRole('button', { name: 'Read my BookHive library' }).click();
  await expect(status).toContainText('3 books: 1 found in the Catalog, 2 not found, 0 not checked.');
  await page.getByRole('button', { name: 'Import into my Library' }).click();
  await expect(status).toContainText('Import finished: 1 added, 0 updated, 0 kept.');
  await expect(status).toContainText('1 Copy added.');
  await expect(status).toContainText('1 review added as a Private Note.');
  await expect(status).toContainText('1 review not added: its book is not in the Catalog.');
  await expect(page.getByRole('link', { name: 'Le Petit Prince & <friends>' })).toHaveAttribute('href', '/check?mode=search&q=Le%20Petit%20Prince%20%26%20%3Cfriends%3E');

  const [reading] = await recordsOf('app.atomes.readingStatus');
  expect(reading?.value).toMatchObject({
    isbn: '9782723478991',
    status: 'read',
    startedAt: '2026-03-01T00:00:00.000Z',
    finishedAt: '2026-03-04T00:00:00.000Z',
    earlierReads: [{ finishedAt: '2024-07-14T00:00:00.000Z' }],
    rating: 8,
  });
  expect(await recordsOf('app.atomes.copy')).toHaveLength(1);
  const [note] = await recordsOf('app.atomes.note');
  expect(note?.value).toMatchObject({ isbn: '9782723478991', text: 'A long arc.\n<b>Worth it.</b>' });

  await page.goto('/library');
  await expect(page.getByRole('link', { name: /^One Piece Volume 56/ })).toBeVisible();

  await page.goto('/settings/data');
  await page.getByRole('button', { name: 'Read my BookHive library' }).click();
  await page.getByRole('button', { name: 'Import into my Library' }).click();
  await expect(status).toContainText('Import finished: 0 added, 0 updated, 1 kept.');
  await expect(status).not.toContainText('as a Private Note');
  await expect(status).not.toContainText('Reviews not added');
  expect(await recordsOf('app.atomes.copy')).toHaveLength(1);
  expect(await recordsOf('app.atomes.note')).toHaveLength(1);
});
