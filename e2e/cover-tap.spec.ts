import { expect, quickAdd, test } from './test';

// A tap on a book whose cover fails to load during the tap still opens the
// Book page. The failed image gives its place to the default cover
// (src/lib/cover.ts): a browser sends no click when the pressed element has
// left the page, so the press must land on the cover box, not on the image.
test('a tap on a book opens it when its cover fails during the tap', async ({ page, signIn }) => {
  await signIn();
  await quickAdd(page, '9782072927515');
  await expect(page.getByText(/is in your Library/)).toBeVisible();

  // The recorded Catalog has no cover: hold its answer until the press.
  let fail: () => void = () => {};
  const failed = new Promise<void>((resolve) => (fail = resolve));
  await page.route('**/api/catalog/editions/*/cover', async (route) => {
    await failed;
    await route.fulfill({ status: 404 });
  });
  await page.goto('/library');
  const link = page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: 'La Horde' });
  const cover = link.locator('.book-cover[data-cover="loading"]');
  await expect(cover).toBeVisible();

  const box = (await cover.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  fail();
  await expect(link.locator('.book-cover[data-cover="default"]')).toBeVisible();
  await page.mouse.up();
  await expect(page).toHaveURL(/\/book/);
});
