// The Space line of Settings "Your data" (ADR 0024). The E2E server has
// SPACE_HOST=fake (src/lib/server/space-host.fake.ts: a DID with `nospace` has
// a PDS with no Spaces, any other DID has one) and SPACES off; the dev cookie
// `atomes-dev-spaces` turns SPACES on or off for this browser (instance.ts `spacesOn`).
import type { Page } from '@playwright/test';
import { expect, test } from './test';

const copy = 'Copy to my Space';
const link = 'Link an AT Protocol Account to also keep your Library in your own Space.';

async function spaces(page: Page, baseURL: string, value: 'on' | 'off') {
  await page.context().addCookies([{ name: 'atomes-dev-spaces', value, url: baseURL }]);
}

// Opens "Your data" and waits for the answer of the Space line, so a line that
// does not show is proved absent, not only late.
async function openYourData(page: Page) {
  const answer = page.waitForResponse('**/api/account/space');
  await page.goto('/settings/data');
  expect((await answer).status()).toBe(200);
}

test('a reader whose PDS has Spaces sees "Copy to my Space", with no action yet', async ({ page, baseURL, signIn }) => {
  await signIn();
  await spaces(page, baseURL!, 'on');
  await openYourData(page);
  const line = page.locator('[data-space-line="copy"]');
  await expect(line.getByText(copy)).toBeVisible();
  await expect(line.getByRole('button')).toHaveCount(0);
  await expect(page.getByText(link)).toBeHidden();
});

test('a reader whose PDS has no Spaces sees nothing about Spaces', async ({ page, baseURL, signIn }) => {
  await signIn('nospace');
  await spaces(page, baseURL!, 'on');
  await openYourData(page);
  await expect(page.getByRole('button', { name: 'Read my BookHive library' })).toBeVisible();
  await expect(page.getByText(/Space/)).toHaveCount(0);
});

test('a reader with no linked AT Protocol Account sees one line that tells them to link one', async ({ page, baseURL, browserName }) => {
  const answer = await page.request.get(`/dev/sign-in-as?email=e2e-${browserName}-spaces@example.org`, { maxRedirects: 0 });
  expect(answer.status()).toBe(303);
  // Without Secure, as the signIn fixture does: WebKit on Linux sends no Secure cookie to http://127.0.0.1.
  const [name, value] = answer.headers()['set-cookie'].split(';')[0].split(/=(.*)/);
  await page.context().addCookies([{ name, value, url: baseURL!, httpOnly: true, sameSite: 'Lax' }]);
  await spaces(page, baseURL!, 'on');
  await openYourData(page);
  await expect(page.getByText(link)).toBeVisible();
  await expect(page.getByText(copy)).toBeHidden();
});

test('with SPACES=off, Settings says nothing about Spaces and the Space API is not there', async ({ page, baseURL, signIn }) => {
  await signIn();
  await spaces(page, baseURL!, 'off');
  await page.goto('/settings/data');
  await expect(page.getByRole('button', { name: 'Read my BookHive library' })).toBeVisible();
  await expect(page.getByText(/Space/)).toHaveCount(0);
  expect((await page.request.get('/api/account/space')).status()).toBe(404);
});
