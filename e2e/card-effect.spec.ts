import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// The card effect of the Book page cover (ATO-266): the cover tilts towards
// the pointer, a light follows it, and both go back to rest when the pointer
// leaves. None with reduced motion. The recorded Catalog has no cover image:
// this is the default cover, the case of a cover that is missing or fails.

const stage = (page: Page) => page.locator('[data-book-stage]');
const cover = (page: Page) => page.locator('[data-book-cover]');

// Each test adds its own recorded book: the tests of a file share one reader.
// A book of a Series opens on the Book page after Series Onboarding; any other from the Library.
async function openBook(page: Page, signIn: () => Promise<void>, isbn: string, title: string) {
  await signIn();
  await quickAdd(page, isbn);
  const skip = page.getByRole('link', { name: 'Skip' });
  await expect(skip.or(page.getByText(/is in your Library/)).first()).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  else {
    await page.goto('/library');
    await page.getByRole('main').getByRole('list').getByRole('link').filter({ hasText: title }).click();
  }
  await expect(page).toHaveURL(/\/book/);
  await expect(page.locator('[data-book] [data-book-cover][data-cover="default"]')).toBeVisible();
  // The pointer reaches the cover (no page transition over it, nothing of the page on top).
  await expect
    .poll(() =>
      stage(page).evaluate((element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }),
    )
    .toBe(true);
}

// How far back each corner of the cover goes: the w of the corner through the
// computed transform (perspective: more than 1 is further from the reader).
function depths(page: Page) {
  return cover(page).evaluate((element) => {
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrix(transform === 'none' ? undefined : transform);
    const { width, height } = element.getBoundingClientRect();
    const light = getComputedStyle(element, '::after');
    const corner = (x: number, y: number) => matrix.transformPoint(new DOMPoint(x * width, y * height)).w;
    return { transform, topRight: corner(0.5, -0.5), bottomLeft: corner(-0.5, 0.5), light: light.content === 'none' ? 'none' : light.opacity };
  });
}

async function corner(page: Page) {
  const box = (await stage(page).boundingBox())!;
  return { x: box.x + box.width - 4, y: box.y + 4 };
}

test('the cover tilts towards the pointer, with a light, and goes back to rest', async ({ page, signIn }) => {
  // One Piece 56, Glénat.
  await openBook(page, signIn, '9782723478991', 'One Piece');
  expect((await depths(page)).transform).toBe('none');

  const { x, y } = await corner(page);
  await page.mouse.move(x - 20, y + 20);
  await page.mouse.move(x, y, { steps: 4 });
  // The top right corner, under the pointer, goes back; the opposite one comes forward.
  await expect.poll(async () => (await depths(page)).topRight).toBeGreaterThan(1);
  const tilted = await depths(page);
  expect(tilted.bottomLeft).toBeLessThan(1);
  await expect.poll(async () => (await depths(page)).light).toBe('1');

  await page.mouse.move(1, 1);
  await expect.poll(async () => (await depths(page)).transform).toBe('none');
  await expect.poll(async () => (await depths(page)).light).toBe('0');
});

test('a finger tilts the cover, and a drag up still scrolls the page', async ({ page, signIn, browserName }) => {
  test.skip(browserName !== 'chromium', 'Touch moves are sent through the Chrome DevTools Protocol.');
  // La Horde du Contrevent, a standalone novel.
  await openBook(page, signIn, '9782072927515', 'La Horde');
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points });

  const { x, y } = await corner(page);
  await send('touchStart', [{ x: x - 30, y }]);
  await send('touchMove', [{ x: x - 15, y }]);
  await send('touchMove', [{ x, y }]);
  await expect.poll(async () => (await depths(page)).topRight).toBeGreaterThan(1);
  await send('touchEnd', []);
  await expect.poll(async () => (await depths(page)).transform).toBe('none');

  const box = (await stage(page).boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const scrolled = () => page.evaluate(() => scrollY);
  const before = await scrolled();
  await send('touchStart', [middle]);
  for (let step = 1; step <= 10; step++) await send('touchMove', [{ x: middle.x, y: middle.y - step * 20 }]);
  await send('touchEnd', []);
  await expect.poll(scrolled).toBeGreaterThan(before);
  await expect.poll(async () => (await depths(page)).transform).toBe('none');
});

test('with reduced motion, the cover does not tilt and shows no light', async ({ page, signIn }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Spy x Family 16, Kurokawa.
  await openBook(page, signIn, '9791042021030', 'Spy');
  const { x, y } = await corner(page);
  await page.mouse.move(x - 20, y + 20);
  await page.mouse.move(x, y, { steps: 4 });
  // Two frames: enough for the effect to start (it follows the pointer in --motion-card-follow).
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const still = await depths(page);
  expect(still.transform).toBe('none');
  expect(still.light).toBe('none');
});
