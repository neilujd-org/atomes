import type { Page } from '@playwright/test';
import { expect, test } from './test';

// Unknown to every book source: the reader types the book, and the Catalog has no cover for it.
const unknown = '9791099999993';

// A JPEG drawn in the page (a landscape of plain shapes, no real photo), as the bytes of a file.
async function drawnJpeg(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const draw = canvas.getContext('2d')!;
    draw.fillStyle = 'rgb(40 90 160)';
    draw.fillRect(0, 0, 1200, 900);
    draw.fillStyle = 'rgb(240 200 60)';
    draw.beginPath();
    draw.arc(600, 450, 300, 0, Math.PI * 2);
    draw.fill();
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

test('Cover Photo: add a photo to a typed book, see it after a reload and in the Library, then remove it', async ({ page, signIn }) => {
  await signIn();
  await page.goto('/check');
  await page.getByLabel('ISBN', { exact: true }).fill(unknown);
  await page.getByLabel('ISBN', { exact: true }).press('Enter');
  await page.getByLabel('Title', { exact: true }).fill('The Drawn Book');
  await page.getByRole('button', { name: 'Add to Library' }).click();

  // The toast after the save offers the photo: its link opens the Book page.
  await page.getByRole('link', { name: 'Add a photo' }).click();
  await expect(page).toHaveURL(/\/book/);
  const section = page.getByRole('region', { name: 'Cover Photo' });
  await expect(section.getByText('Add a photo')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Remove the photo' })).toBeHidden();

  await section.locator('input[type=file]').setInputFiles({ name: 'drawn.jpg', mimeType: 'image/jpeg', buffer: await drawnJpeg(page) });
  await expect(page.getByText('Photo added.')).toBeVisible();
  await expect(section.getByText('Replace the photo')).toBeVisible();

  // Another device (or a reload) learns of the photo from the server, and shows it.
  await page.reload();
  const photo = page.locator(`img[src*="/api/photos/${unknown}"]`);
  await expect(photo.first()).toBeVisible();
  await expect.poll(() => photo.first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(800);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library' }).click();
  await expect(page.locator(`img[src*="/api/photos/${unknown}"]`).first()).toBeVisible();

  await page.goBack();
  await page.getByRole('region', { name: 'Cover Photo' }).getByRole('button', { name: 'Remove the photo' }).click();
  await expect(page.getByText('Photo removed.')).toBeVisible();
  await expect(page.locator(`img[src*="/api/photos/${unknown}"]`)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Cover Photo' }).getByText('Add a photo')).toBeVisible();
  await expect(page.locator(`img[src*="/api/photos/${unknown}"]`)).toHaveCount(0);
});
