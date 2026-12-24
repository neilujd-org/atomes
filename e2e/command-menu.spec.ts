import type { Page } from '@playwright/test';
import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, quickAdd, test } from './test';

// The command menu (ATO-267): ⌘K or Ctrl+K, a Search icon of the sidebar or of
// the phone header (ui-direction "Command menu").
const desktop = { viewport: { width: 1440, height: 900 } };

// The page script of the frame has run: it enables the sidebar toggle in the
// same run that listens for ⌘K (ui-direction "Before the scripts run").
const frameReady = (page: Page) => expect(page.getByRole('button', { name: 'Collapse the sidebar' })).toBeEnabled();

test('the command menu opens a screen, offers Search and closes', async ({ page, signIn }, testInfo) => {
  await page.setViewportSize(desktop.viewport);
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

  // ⌘K from inside a field; Escape closes it and the focus goes back to the field.
  await page.goto('/check?mode=search');
  await frameReady(page);
  const field = page.locator('#search-words');
  await field.focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(words).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/check\?mode=search$/);

  // The Search row keeps the words.
  await page.keyboard.press('ControlOrMeta+k');
  await words.fill('Dune & co');
  await expect(options).toHaveText(['Search for “Dune & co”']);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/check\?mode=search&q=Dune(\+|%20)%26(\+|%20)co$/);
  await expect(field).toHaveValue('Dune & co');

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

test('the command menu finds a Series and a book; the sidebar icon opens it', async ({ page, signIn }) => {
  await page.setViewportSize(desktop.viewport);
  await signIn();
  await quickAdd(page, '9782723478991');
  // The first book opens the onboarding.
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  await page.goto('/to-buy');
  await frameReady(page);
  const menu = page.getByRole('dialog', { name: 'Go to' });
  const words = menu.getByRole('combobox', { name: 'A screen, a book, a Series' });
  const options = menu.getByRole('option');

  // A click on the icon opens the menu, and so does Enter; Escape gives the focus
  // back to the icon (WebKit does not focus a clicked link).
  const icon = page.locator('.sidebar').getByRole('link', { name: 'Search' });
  await icon.click();
  await expect(words).toBeFocused();
  await page.keyboard.press('Escape');
  await icon.focus();
  await page.keyboard.press('Enter');
  await expect(words).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(icon).toBeFocused();
  await expect(page).toHaveURL(/\/to-buy$/);

  // By Series, then by author and Volume, with the keyboard only.
  await page.keyboard.press('Enter');
  await words.fill('one piece');
  await expect(options).toHaveText([/^One PieceSeries$/, /^One PieceVolume 56/]);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/series\?isbn=/);
  await frameReady(page);
  await page.keyboard.press('ControlOrMeta+k');
  await words.fill('oda 56');
  await expect(options).toHaveText([/^One PieceVolume 56/]);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/book\?work=/);
});

// The phone header of Statistics, once the page script has run.
async function phoneSearch(page: Page) {
  await page.goto('/statistics');
  const button = page.locator('.view-header').getByRole('link', { name: 'Search' });
  // Before the page script runs, a link to the Library: no dead tap.
  await expect(button).toHaveAttribute('href', '/library');
  // The sidebar is hidden at 390 px, its toggle still says the page script ran.
  await expect(page.locator('[data-sidebar-toggle]')).toBeEnabled();
  const words = page.getByRole('dialog', { name: 'Go to' }).getByRole('combobox', { name: 'A screen, a book, a Series' });
  return { button, words };
}

// The menu code, as the dev server sends it.
const menuModule = '**/src/islands/CommandMenu.tsx*';

test('a tap on the Search button of the phone header opens the menu', async ({ page, signIn }) => {
  await signIn();
  const { button, words } = await phoneSearch(page);
  await button.tap();
  await expect(words).toBeFocused();
  // The hidden field that held the focus during the load is gone.
  await expect(page.locator('body > input')).toHaveCount(0);
  // Escape gives the focus back to the button, in WebKit too (it does not focus a tapped link).
  await page.keyboard.press('Escape');
  await expect(words).toBeHidden();
  await expect(button).toBeFocused();
  await button.tap();
  await words.fill('to buy');
  const first = page.getByRole('option').first();
  await expect(first).toHaveText('To Buy');
  await first.tap();
  await expect(page).toHaveURL(/\/to-buy$/);
  // The Library has its own search field: no button there.
  await page.goto('/library');
  await expect(page.locator('.view-header').getByRole('link', { name: 'Search' })).toHaveCount(0);
});

test('with no menu code, a tap on Search opens the Library', async ({ page, signIn }) => {
  await signIn();
  await page.route(menuModule, (route) => route.abort());
  const { button } = await phoneSearch(page);
  await button.tap();
  await expect(page).toHaveURL(/\/library$/);
});

test('letters typed while the menu code loads go to the menu field', async ({ page, signIn }) => {
  await signIn();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(menuModule, async (route) => {
    await held;
    await route.continue();
  });
  const { button, words } = await phoneSearch(page);
  await button.tap();
  // The tap has given the focus to the hidden field (WebKit may end tap() before the click).
  await expect(page.locator('body > input')).toBeFocused();
  await page.keyboard.type('to buy');
  await expect(words).toBeHidden();
  release();
  await expect(words).toHaveValue('to buy');
  await expect(words).toBeFocused();
  await expect(page.getByRole('option').first()).toHaveText('To Buy');
});
