// `test` and `expect` for every spec: import them from here, not from @playwright/test.
import { test as base, expect, type Page } from '@playwright/test';
import { readerDid } from './readers';

export { expect };

export const test = base.extend<{ signIn: (other?: string) => Promise<void>; devServerPage: void }>({
  // Signs this browser in as the reader of this spec file, with no PDS
  // (/dev/sign-in-as, CORE-71). Through a request, not a page: the cookie
  // must lose its Secure flag (below), and no Library page loads for nothing.
  // `other`: as a second reader of this spec file instead (readerDid).
  signIn: async ({ page, baseURL }, use, testInfo) => {
    await use(async (other?: string) => {
      const did = readerDid(testInfo.project.name, testInfo.file, other);
      const answer = await page.request.get(`/dev/sign-in-as?did=${encodeURIComponent(did)}`, { maxRedirects: 0 });
      expect(answer.status(), `sign-in as ${did}`).toBe(303);
      // The session cookie is Secure. WebKit on Linux (CI) does not send a
      // Secure cookie to http://127.0.0.1, so the browser gets it without Secure.
      const [name, value] = answer.headers()['set-cookie'].split(';')[0].split(/=(.*)/);
      await page.context().addCookies([{ name, value, url: baseURL!, httpOnly: true, sameSite: 'Lax' }]);
    });
  },

  devServerPage: [
    async ({ context, baseURL }, use, testInfo) => {
      // No test reaches a PDS or a real book source: the browser may ask only
      // the dev server. A request to any other host is refused, and fails the test.
      const origin = new URL(baseURL!).origin;
      const blocked: string[] = [];
      await context.route(
        (url) => url.origin !== origin,
        (route) => {
          blocked.push(route.request().url());
          return route.abort('blockedbyclient');
        },
      );
      // E2E_SLOW_SCRIPTS=<ms>: each page script of the dev server comes that
      // much later, as on the CI runner. A tap before a script has run then
      // fails here too, not only in CI (CLAUDE.md, `bun run test:e2e`).
      const slow = Number(process.env.E2E_SLOW_SCRIPTS ?? 0);
      if (slow > 0) {
        // A page loads its modules in a chain, so each page comes about 1 s
        // later for 300 ms (CI, WebKit: new-volumes takes 15 s without, 27 to
        // 32 s with). The time limit of the test counts the time added here.
        testInfo.setTimeout(testInfo.timeout * 3);
        await context.route(
          (url) => url.origin === origin,
          async (route) => {
            if (route.request().resourceType() === 'script') await new Promise((resolve) => setTimeout(resolve, slow));
            await route.fallback();
          },
        );
      }
      // The Astro dev toolbar sits over the bottom of a phone screen, where
      // the main buttons are. Readers never see it: hide it.
      await context.addInitScript(() => {
        addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = 'astro-dev-toolbar { display: none !important; }';
          document.head.append(style);
        });
      });
      await use();
      expect(blocked, 'requests to hosts other than the dev server').toEqual([]);
    },
    { auto: true },
  ],
});

// Quick Add by ISBN on Check a book, as a reader who types it: "I have it" on the result screen.
export async function quickAdd(page: Page, isbn: string): Promise<void> {
  await page.goto('/check');
  await page.getByLabel('ISBN', { exact: true }).fill(isbn);
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByRole('button', { name: 'I have it' }).click();
}

// Drags the Cover flow by `covers` covers (positive: toward the end), then
// holds still before letting go, so the drag carries no speed and comes to
// rest on the nearest cover.
export async function dragFlow(page: Page, covers: number): Promise<void> {
  const stage = (await page.locator('.library-flow-stage').boundingBox())!;
  const width = await page.locator('.library-flow-cover[aria-current="true"]').evaluate((cover) => (cover as HTMLElement).offsetWidth);
  // A drag of 0.44 of a cover's width moves the flow by one cover (LibraryCoverFlow.tsx).
  const across = covers * width * 0.44;
  const y = stage.y + stage.height / 2;
  const from = stage.x + stage.width / 2 + across / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from - across, y, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}
