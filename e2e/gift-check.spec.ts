import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Gift Check (ADR 0022, ATO-183). A has One Piece 56 and La Horde du Contrevent
// (a Hidden Work) on a Public Profile with Gift Check on. A signed-out visitor
// types the ISBN of each: "Has it." for the first, "Doesn't have it." for the
// Hidden one, and a book A does not have gets the same answer. A sees the count.
// The name holds the browser: Chromium and WebKit share one server.
const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('a signed-out visitor checks a Public Profile: owned answers has it, a Hidden Work does not', async ({ page, signIn, browserName }) => {
  test.slow();
  const name = `Gwen ${browserName}`;

  await signIn();
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await quickAdd(page, '9782072927515');
  const copies = async () => ((await (await page.request.get('/api/account/export')).json()) as { records: Record<string, { value: { isbn: string; works: string[] } }[]> }).records['app.atomes.copy'] ?? [];
  await expect.poll(async () => (await copies()).length).toBe(2);
  const horde = (await copies()).find(({ value }) => value.isbn === '9782072927515')!.value;
  const hidden = await page.request.put('/api/hidden', { headers: { origin: new URL(page.url()).origin }, data: { kind: 'work', id: horde.works[0], hidden: true } });
  expect(await hidden.text()).toContain('works');

  await page.goto('/settings/profile');
  const profile = page.getByRole('region', { name: 'Profile' });
  await profile.getByLabel('Display name').fill(name);
  await profile.getByLabel('Audience').selectOption('Public');
  await profile.getByRole('switch', { name: 'Gift Check' }).check();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();
  const link = (await profile.locator('[data-profile-link]').getAttribute('href'))!;

  // Signed out.
  await page.context().clearCookies();
  await page.goto(link);
  await islandsLoaded(page);
  const gift = page.getByRole('region', { name: 'Gift Check' });
  const ask = async (isbn: string) => {
    await gift.getByLabel('ISBN', { exact: true }).fill(isbn);
    await gift.getByRole('button', { name: 'Check', exact: true }).click();
  };
  await ask('9782723478991');
  await expect(gift.getByRole('status')).toHaveText('Has it.');
  await ask('9782072927515');
  await expect(gift.getByRole('status')).toHaveText('Doesn’t have it.');
  await ask('9791099999993');
  await expect(gift.getByRole('status')).toHaveText('Doesn’t have it.');

  // A sees how many, and nothing else.
  await signIn();
  await page.goto('/settings/profile');
  await expect(page.getByRole('region', { name: 'Profile' }).locator('[data-gift-check-count]')).toHaveText('3 checks in the last 30 days');
});
