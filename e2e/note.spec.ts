import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// My note on the Book page (ATO-238), on a 390 px phone: the reader writes a
// Private Note, sees it again after a reload, changes it, removes it and takes
// it back with Undo. Offline, a note shows at once and is sent when the server
// can be reached again. The text shows as text, never as HTML. A Work that is
// not in the Library can have a note too.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);
const note = (page: Page) => page.getByRole('region', { name: 'My note' });
const saved = (page: Page) => page.getByText('Saved to your Library.').last();
// La Horde du Contrevent: a recorded Catalog answer.
const horde = '9782072927515';

async function hordePage(page: Page): Promise<string> {
  await quickAdd(page, horde);
  await expect(page.getByText(/is in your Library/)).toBeVisible();
  await islandsLoaded(page);
  await page.goto('/library');
  await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' }).click();
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
  return page.url();
}

test('write, change, remove with Undo, and write offline: the note is sent later, and shows as text', async ({ page, context, signIn }) => {
  test.slow();
  await signIn();
  const url = await hordePage(page);
  const work = new URL(url).searchParams.get('work')!;

  await note(page).getByRole('button', { name: 'Write a note' }).click();
  await note(page).getByRole('textbox', { name: 'My note' }).fill('<b>Bold?</b>\nSecond line');
  await note(page).getByRole('button', { name: 'Save' }).click();
  await expect(saved(page)).toBeVisible();

  await page.reload();
  await expect(note(page).getByText('<b>Bold?</b>')).toBeVisible();
  await expect(note(page).locator('b')).toHaveCount(0);
  await expect(note(page).getByText('Second line')).toBeVisible();
  await islandsLoaded(page);

  await note(page).getByRole('button', { name: 'Change' }).click();
  await note(page).getByRole('textbox', { name: 'My note' }).fill('Read in one night.');
  await note(page).getByRole('button', { name: 'Save' }).click();
  await expect(note(page).getByText('Read in one night.')).toBeVisible();

  await note(page).getByRole('button', { name: 'Remove' }).click();
  await expect(note(page).getByRole('button', { name: 'Write a note' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(note(page).getByText('Read in one night.')).toBeVisible();

  // Offline: the note changes on the device at once, and goes to the Library once online.
  await context.setOffline(true);
  await note(page).getByRole('button', { name: 'Change' }).click();
  await note(page).getByRole('textbox', { name: 'My note' }).fill('Written on the train.');
  await note(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Waiting: saved on this device/)).toBeVisible();
  await expect(note(page).getByText('Written on the train.')).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('Saved to your Library.')).toBeVisible({ timeout: 15_000 });
  const stored = await page.request.get(`/api/library/app.atomes.note/${encodeURIComponent(work)}`);
  expect(await stored.json()).toMatchObject({ rkey: work, value: { work, isbn: horde, text: 'Written on the train.' } });
});

test('a Work that is not in the Library can have a note', async ({ page, signIn }) => {
  test.slow();
  // One reader adds the book, so the page has a Catalog Work to open.
  await signIn('adder');
  const work = new URL(await hordePage(page)).searchParams.get('work')!;

  // The Book page as Check a book opens it: the Work and the ISBN looked up.
  await signIn('stranger');
  await page.goto(`/book?work=${encodeURIComponent(work)}&isbn=${horde}`);
  await islandsLoaded(page);
  await note(page).getByRole('button', { name: 'Write a note' }).click();
  await note(page).getByRole('textbox', { name: 'My note' }).fill('To read one day.');
  await note(page).getByRole('button', { name: 'Save' }).click();
  await expect(saved(page)).toBeVisible();

  await page.reload();
  await expect(note(page).getByText('To read one day.')).toBeVisible();
  await islandsLoaded(page);
});
