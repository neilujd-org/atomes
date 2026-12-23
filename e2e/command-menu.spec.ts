import type { Page } from '@playwright/test';
import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, test } from './test';

// The command menu (ATO-267): ⌘K or Ctrl+K, or the search icon of the sidebar (ui-direction "Command menu").
test.use({ viewport: { width: 1440, height: 900 } });

// The page script of the frame has run: it enables the sidebar toggle in the
// same run that listens for ⌘K (ui-direction "Before the scripts run").
const frameReady = (page: Page) => expect(page.getByRole('button', { name: 'Collapse the sidebar' })).toBeEnabled();

test('the command menu opens a screen, offers Search and closes', async ({ page, signIn }, testInfo) => {
  await signIn();
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await page.goto('/to-buy');
  await frameReady(page);
  const menu = page.getByRole('dialog', { name: 'Go to' });
  const words = menu.getByRole('combobox', { name: 'A screen, a book, a Series' });
  const options = menu.getByRole('option');
  // Its code waits for the first use.
  expect(asked.filter((url) => url.includes('CommandMenu'))).toEqual([]);

  // A screen, with the keyboard only; the arrows go round the ends. No Admin entry for a reader.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(words).toBeFocused();
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(words).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id'))!);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await words.fill('admin');
  await expect(options).toHaveText(['Search for “admin”']);
  await words.fill('libr');
  await expect(options.first()).toHaveText('Library');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/library$/);

  // The search icon opens it too, also over a page with a field; Escape closes
  // it and the focus goes back to the icon.
  await page.goto('/check?mode=search');
  await frameReady(page);
  const searchIcon = page.getByRole('link', { name: 'Search the Library' });
  await searchIcon.focus();
  await page.keyboard.press('Enter');
  await expect(words).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(searchIcon).toBeFocused();
  await expect(page).toHaveURL(/\/check\?mode=search$/);

  // ⌘K from inside a field. The Search row keeps the words.
  await page.locator('#search-words').focus();
  await page.keyboard.press('ControlOrMeta+k');
  await words.fill('Dune & co');
  await expect(options).toHaveText(['Search for “Dune & co”']);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/check\?mode=search&q=Dune(\+|%20)%26(\+|%20)co$/);
  await expect(page.locator('#search-words')).toHaveValue('Dune & co');

  // An Admin finds the admin panel.
  await adminRole(page.request, 'grant', readerDid(testInfo.project.name, testInfo.file));
  await page.goto('/statistics');
  await frameReady(page);
  await page.keyboard.press('ControlOrMeta+k');
  await words.fill('admin');
  await expect(options.first()).toHaveText('Admin panel');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin$/);
});
