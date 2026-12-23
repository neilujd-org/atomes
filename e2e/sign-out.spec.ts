import { expect, quickAdd, test } from './test';

test('Sign-out asks for confirmation, then the reader is signed out', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/settings/account');
  const confirm = page.getByRole('dialog', { name: 'Sign out of this device?' });

  // Cancel keeps the reader signed in.
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText('Signed in as @test.reader')).toBeVisible();

  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await confirm.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  // The session is over on the server too, not only on this screen.
  await page.goto('/library');
  await expect(page).toHaveURL(/\/sign-in/);
});

// The Editions the screens keep on the device (src/lib/catalog/edition-store.ts), counted.
const keptEditions = (page: import('@playwright/test').Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('atomes-editions', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('editions');
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const count = open.result.transaction('editions').objectStore('editions').count();
          count.onsuccess = () => {
            open.result.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error ?? new Error('count failed'));
        };
      }),
  );

test('Sign-out deletes the Editions of the Library kept on this device', async ({ page, signIn }) => {
  await signIn();
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await page.goto('/library');
  await expect(page.getByText(/Horde du Contrevent/i).first()).toBeVisible();
  await expect.poll(() => keptEditions(page)).toBeGreaterThan(0);

  await page.goto('/settings/account');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('dialog', { name: 'Sign out of this device?' }).getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  expect(await keptEditions(page)).toBe(0);
});
