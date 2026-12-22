import { expect, test } from './test';

// ATO-35: a book typed by hand sits on its Work `isbn:<isbn>`. When the
// Catalog knows its ISBN later, the Library has a "Catalog knows" chip, and
// its Book page offers "Use the Catalog details": the book moves to the
// Catalog Work with its Reading Status, and Shelf Check finds it there.
// One Piece 56, Glénat: a recorded Catalog answer. The Copy and the Reading
// Status are written through the Library API, as Quick Add saved them before
// the Catalog knew the ISBN.
const isbn = '9782723478991';
const typed = `isbn:${isbn}`;

test('a typed book the Catalog knows now moves to its Catalog Work, with its Reading Status', async ({ page, signIn, baseURL }) => {
  await signIn();
  const headers = { origin: new URL(baseURL!).origin };
  const put = async (collection: string, rkey: string, data: object) =>
    expect((await page.request.put(`/api/library/${collection}/${encodeURIComponent(rkey)}`, { headers, data: { $type: collection, ...data } })).ok()).toBe(true);
  await put('app.atomes.copy', '3mabcdefghij2', { isbn, works: [typed], details: { title: 'Mon One Piece' }, createdAt: '2026-12-01T10:00:00.000Z' });
  await put('app.atomes.readingStatus', typed, { work: typed, isbn, status: 'read', finishedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' });

  // The Library lists it under the "Catalog knows" chip.
  await page.goto('/library');
  await page.getByRole('button', { name: /^Sort and filter/ }).click();
  const chip = page.getByRole('dialog', { name: 'Sort and filter' }).getByRole('group', { name: 'Catalog' }).getByRole('button', { name: /Catalog knows/ });
  await expect(chip).toHaveText('Catalog knows1');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('main').getByRole('list').getByRole('link', { name: /Mon One Piece/ }).click();

  // Before the move, the typed title stays.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mon One Piece');
  const notice = page.getByRole('region', { name: 'The Catalog knows this book now' });
  await expect(notice).toContainText('One Piece · Volume 56');
  await notice.getByRole('button', { name: 'Use the Catalog details' }).click();

  // The page of the Catalog Work takes its place, with the Catalog title and the Reading Status.
  await expect(page).not.toHaveURL(/isbn%3A/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One Piece');
  await expect(page.getByRole('combobox', { name: 'Reading Status' })).toHaveValue('read');
  await expect(page.getByRole('region', { name: 'The Catalog knows this book now' })).toBeHidden();

  // An old link to the typed book opens the Catalog Work.
  await page.goto(`/book?work=${encodeURIComponent(typed)}`);
  await expect(page).not.toHaveURL(/isbn%3A/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One Piece');

  await page.goto('/check');
  await page.getByLabel('ISBN', { exact: true }).fill(isbn);
  await page.getByRole('button', { name: 'Look up' }).click();
  // Shelf Check counts its read in the Series: the Reading Status is on the Catalog Work now.
  await expect(page.getByRole('dialog', { name: 'Shelf Check' })).toContainText('1 owned · 1 read');
});
