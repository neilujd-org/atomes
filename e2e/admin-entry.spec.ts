import type { Page } from '@playwright/test';
import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, test } from './test';

// The admin button (ATO-258, ADR 0020): an Admin opens the admin panel in one tap
// from any screen; another reader never gets it. The HTML is the same for every
// reader (the service worker caches it): the button comes from the page script.

// Opens a page and waits until its script has the session answer: the button
// shows then, or never.
async function openSettled(page: Page, path: string): Promise<string> {
  const session = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/session');
  const response = await page.goto(path);
  await session;
  await page.evaluate(() => new Promise((done) => setTimeout(done)));
  return response!.text();
}

test('Only an Admin gets the admin button; it opens the panel in one tap on phone and desktop', async ({ page, signIn }, testInfo) => {
  const button = page.getByRole('link', { name: 'Admin panel' });
  await signIn();

  // A reader: no button on any screen.
  for (const path of ['/', '/library', '/check', '/statistics']) {
    await openSettled(page, path);
    await expect(button, path).toHaveCount(0);
  }

  await adminRole(page.request, 'grant', readerDid(testInfo.project.name, testInfo.file));

  // The Admin: the same HTML, and the button from the script.
  const html = await openSettled(page, '/library');
  expect(html).not.toContain('href="/admin"');
  await expect(button).toBeVisible();

  // Phone: above the tab bar, which stays free.
  const tabBar = (await page.getByRole('navigation', { name: 'Main' }).last().boundingBox())!;
  const box = (await button.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tabBar.y);

  await button.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin panel' })).toBeVisible();
  // In the panel, no button: the tab bar and the sidebar are the way back.
  await openSettled(page, '/admin');
  await expect(button).toHaveCount(0);

  // Desktop: the same button, from another screen.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSettled(page, '/statistics');
  await button.click();
  await expect(page).toHaveURL(/\/admin$/);

  // The role ends: the button goes at the next page.
  await adminRole(page.request, 'revoke', readerDid(testInfo.project.name, testInfo.file));
  await openSettled(page, '/');
  await expect(button).toHaveCount(0);
});
