import type { Page } from '@playwright/test';
import { keepCookiesWithoutSecure } from './cookies';
import { expect, test } from './test';

// The mail to a new Guest (ADR 0022, ATO-182). A keeps a Private Profile; B has
// an email address and asks; A accepts; the dev outbox (the mail fake) holds the
// one mail to B, with the display name and the link. The file name is short on
// purpose: the reader DID names the spec file (readers.ts).

// The text of the last mail the dev server sent to `address` (/dev/outbox).
async function outbox(page: Page, address: string): Promise<string | undefined> {
  const mail = await page.request.get(`/dev/outbox?to=${encodeURIComponent(address)}`);
  return mail.status() === 200 ? mail.text() : undefined;
}

test('A accepts the request of B, who has an email address: the mail fake gets one email with the name and the link', async ({ page, signIn, browserName, baseURL }) => {
  test.slow();
  if (browserName === 'webkit') await keepCookiesWithoutSecure(page, baseURL!);
  const name = `Ada accepted ${browserName}`;
  const address = `e2e-${browserName}-accepted@example.org`;

  await signIn();
  await page.goto('/settings/profile');
  const profile = page.getByRole('region', { name: 'Profile' });
  await profile.getByLabel('Display name').fill(name);
  await profile.getByRole('switch', { name: 'Statistics' }).check();
  await profile.getByRole('button', { name: 'Save the Profile' }).click();
  await expect(profile.getByText('Profile saved.')).toBeVisible();

  // B adds an email address to their Account (a Sign-in Code from the outbox).
  await signIn('other');
  await page.goto('/settings/profile');
  const switchOfB = page.getByRole('switch', { name: 'Email me when a reader accepts my request' });
  await expect(switchOfB).toBeEnabled();
  await expect(switchOfB).toBeChecked();
  await page.goto('/settings/account');
  await page.getByRole('main').getByRole('button', { name: 'Add an email address' }).click();
  await page.getByLabel('Your email address').fill(address);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByLabel('Sign-in Code')).toBeVisible();
  const code = /\b(\d{6})\b/.exec((await outbox(page, address))!)![1];
  await page.getByLabel('Sign-in Code').fill(code);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Email address added. You can sign in with it now.')).toBeVisible();

  await page.goto('/settings/profile');
  const finder = page.getByRole('region', { name: 'Profile' });
  await finder.getByLabel('Find a reader by name').fill(name);
  await finder.getByRole('button', { name: 'Find', exact: true }).click();
  await finder.getByRole('list', { name: 'Readers found' }).getByRole('link', { name }).click();
  await page.getByRole('button', { name: 'Ask to see' }).click();
  await expect(page.getByText('Asked', { exact: true })).toBeVisible();
  const profileUrl = page.url();

  await signIn();
  await page.goto('/settings/profile');
  const guests = page.getByRole('region', { name: 'Guests' });
  await guests.getByRole('button', { name: 'Accept' }).click();
  await expect(guests.getByRole('list', { name: 'Guests', exact: true }).getByRole('listitem')).toHaveCount(1);

  await expect.poll(async () => (await outbox(page, address)) ?? '').toContain(`${name} accepted your request`);
  const mail = (await outbox(page, address))!;
  expect(mail).toContain(profileUrl);
});
