import type { Page } from '@playwright/test';
import { expect, test } from './test';

// The desktop sidebar collapses to its icons and opens again (ATO-259). The
// choice stays on the device: after a page change and a reload the sidebar
// is collapsed from the first paint, so the panel does not move.

test.use({ viewport: { width: 1440, height: 900 } });

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main' }).first();
const panelLeft = (page: Page) => page.locator('[data-frame="panel"]').evaluate((panel) => panel.getBoundingClientRect().left);

test('the sidebar collapses to icons, keeps the choice and opens again', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/library');
  const openLeft = await panelLeft(page);

  // Keyboard: Tab to the toggle, Enter.
  const collapse = sidebar(page).getByRole('button', { name: 'Collapse the sidebar' });
  await collapse.focus();
  await page.keyboard.press('Enter');
  const expand = sidebar(page).getByRole('button', { name: 'Open the sidebar' });
  await expect(expand).toBeVisible();
  const collapsedLeft = await panelLeft(page);
  expect(collapsedLeft).toBeLessThan(openLeft - 100);

  // Each item keeps its name; its tooltip shows on hover.
  const library = sidebar(page).getByRole('link', { name: 'Library', exact: true });
  await expect(library).toBeVisible();
  const tooltip = library.locator('span').first();
  await expect(tooltip).toHaveCSS('opacity', '0');
  await library.hover();
  await expect(tooltip).toHaveCSS('opacity', '1');

  // A page change and a reload: collapsed at once. The attribute is on <html>
  // before any page script runs, so the first frame already has the width.
  await sidebar(page).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('html')).toHaveAttribute('data-sidebar', 'collapsed');
  expect(await panelLeft(page)).toBe(collapsedLeft);
  await page.reload({ waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-sidebar', 'collapsed');
  expect(await panelLeft(page)).toBe(collapsedLeft);

  // Mouse: open it again, and that is kept too.
  await expand.click();
  await expect(collapse).toBeVisible();
  expect(await panelLeft(page)).toBe(openLeft);
  await page.reload();
  await expect(page.locator('html')).not.toHaveAttribute('data-sidebar');
  await expect(collapse).toBeVisible();
});
