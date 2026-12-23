import { DatabaseSync } from 'node:sqlite';
import { expect, test } from './test';
import { readerDid } from './readers';

// ATO-186 (ADR 0022, "At the deploy"): a reader who shared by category before the
// migration sees one notice, and Settings has no Sharing group any more.
// The migration runs when the server starts, before any journey: this spec leaves
// what it writes for a reader (the flag of their Account) by hand, as the step does.
function flagAccountOf(did: string) {
  const db = new DatabaseSync('data-e2e/library.sqlite', { timeout: 5_000 });
  try {
    db.prepare(
      "insert or ignore into account_setting (account, name) select account, 'sharing-ended-notice' from identity where kind = 'did' and value = ?",
    ).run(did);
  } finally {
    db.close();
  }
}

test('A reader who shared before Profiles sees the notice once, and Settings has no Sharing group', async ({ page, signIn }, testInfo) => {
  // Signing in makes the Account; the server alone migrates the file.
  await signIn();
  flagAccountOf(readerDid(testInfo.project.name, testInfo.file));

  await page.goto('/');
  const notice = page.getByRole('region', { name: 'Sharing by category has ended' });
  await expect(notice).toContainText('Your Library is no longer public');
  await expect(notice).toContainText('Copies others hold may stay');
  await expect(notice.getByRole('link', { name: 'Open Profile settings' })).toHaveAttribute('href', '/settings/profile');

  await page.goto('/settings/profile');
  await expect(page.getByRole('region', { name: 'Sharing' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();

  await page.goto('/');
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toBeHidden();

  // Stored on the server: it does not come back, on this device or another.
  await page.reload();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('A reader who never shared sees no notice', async ({ page, signIn }) => {
  await signIn('b');
  await page.goto('/');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sharing by category has ended' })).toHaveCount(0);
});
