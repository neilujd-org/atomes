import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// On a Book page, Previous and Next go to the Volumes before and after it in
// its Series, among the books of the Library; a gap is skipped. They replace
// the page in the history, so Back still leaves the Volumes. Next moves the
// page forward and Previous moves it back (src/lib/page-transition.ts).

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

// The view transition the page opened with, as the browser gave it: its types,
// or null when there was none (reduced motion, no view transitions, a reload).
async function watchTransitions(page: Page) {
  await page.addInitScript(() => {
    addEventListener('pagereveal', (event) => {
      Object.assign(window, { reveal: (event as Event & { viewTransition: ViewTransition | null }).viewTransition });
    });
  });
  const supported = () => page.evaluate(() => 'onpagereveal' in window);
  const types = () => page.evaluate(() => {
    const reveal = (window as unknown as { reveal?: ViewTransition | null }).reveal;
    return reveal ? [...reveal.types] : null;
  });
  return { supported, types };
}

// One Piece 56 and 112 (Glénat): nothing in between in the Library. Ends on 112.
async function addTwoVolumes(page: Page) {
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
  await quickAdd(page, '9782344068922');
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
}

const stepsOf = (page: Page) => page.getByRole('navigation', { name: 'Other Volumes in your Library' });

test('Next and Previous step through the Volumes of the Series in the Library, with no new history entry, each in its direction', async ({ page, signIn }) => {
  test.slow();
  const transitions = await watchTransitions(page);
  await signIn();
  await addTwoVolumes(page);

  const steps = stepsOf(page);
  await expect(steps.getByRole('link', { name: 'Previous: Volume 56' })).toBeVisible();
  await expect(steps.getByRole('link', { name: /^Next/ })).toBeHidden();
  const entries = await page.evaluate(() => history.length);
  const animated = await transitions.supported();

  await steps.getByRole('link', { name: 'Previous: Volume 56' }).click();
  await expect(page.getByRole('main').getByText('Volume 56', { exact: true }).first()).toBeVisible();
  await expect(steps.getByRole('link', { name: 'Next: Volume 112' })).toBeVisible();
  await expect(steps.getByRole('link', { name: /^Previous/ })).toBeHidden();
  if (animated) expect(await transitions.types()).toEqual(['back']);
  await islandsLoaded(page);

  await steps.getByRole('link', { name: 'Next: Volume 112' }).click();
  await expect(steps.getByRole('link', { name: 'Previous: Volume 56' })).toBeVisible();
  if (animated) expect(await transitions.types()).toEqual(['forward']);
  expect(await page.evaluate(() => history.length)).toBe(entries);
});

test('Fast repeated taps on a step land on one Volume, and Back after several steps returns to the Library', async ({ page, signIn }) => {
  test.slow();
  const errors: string[] = [];
  // WebKit logs a fetch that a navigation stops as an error (cover-flight.spec.ts).
  page.on('pageerror', (error) => {
    if (!error.message.endsWith(' due to access control checks.')) errors.push(error.message);
  });
  // A reader of its own: the first journey already added these books.
  await signIn('b');
  await addTwoVolumes(page);

  await page.goto('/library');
  await page.getByRole('link', { name: /^One Piece Volume 112/ }).click();
  await expect(page).toHaveURL(/\/book\?work=/);
  await islandsLoaded(page);
  const steps = stepsOf(page);

  // Three taps before the page changes.
  await steps.getByRole('link', { name: 'Previous: Volume 56' }).evaluate((link: HTMLElement) => {
    link.click();
    link.click();
    link.click();
  });
  await expect(steps.getByRole('link', { name: 'Next: Volume 112' })).toBeVisible();
  await islandsLoaded(page);
  await steps.getByRole('link', { name: 'Next: Volume 112' }).click();
  await expect(steps.getByRole('link', { name: 'Previous: Volume 56' })).toBeVisible();
  await islandsLoaded(page);

  await page.getByRole('link', { name: 'Back' }).first().click();
  await expect(page).toHaveURL(/\/library$/);
  expect(errors).toEqual([]);
});

test('With reduced motion, a step changes the page with no transition', async ({ page, signIn }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const transitions = await watchTransitions(page);
  await signIn('c');
  await addTwoVolumes(page);

  await stepsOf(page).getByRole('link', { name: 'Previous: Volume 56' }).click();
  await expect(stepsOf(page).getByRole('link', { name: 'Next: Volume 112' })).toBeVisible();
  expect(await transitions.types()).toBeNull();
});
