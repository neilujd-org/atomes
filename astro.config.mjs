// @ts-check
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import preact from '@astrojs/preact';

/**
 * Writes the built assets and a version into the service worker (public/sw.js),
 * so it precaches the whole app shell and a deploy with new assets installs a new cache.
 * @returns {import('astro').AstroIntegration}
 */
function precacheAppShell() {
  return {
    name: 'atomes:precache-app-shell',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const assets = (await readdir(new URL('_astro/', dir))).sort().map((file) => `/_astro/${file}`);
        // The app icons keep their names when scripts/icons.ts draws them again: their bytes go in the version.
        const isIcon = (/** @type {string} */ file) => /\.(png|svg)$/.test(file);
        const icons = [
          ...(await readdir(dir)).filter(isIcon),
          ...(await readdir(new URL('icons/', dir))).filter(isIcon).map((file) => `icons/${file}`),
        ].sort();
        const hash = createHash('sha256').update(assets.join('\n'));
        for (const icon of icons) hash.update(await readFile(new URL(icon, dir)));
        const version = hash.digest('hex').slice(0, 12);
        const swUrl = new URL('sw.js', dir);
        const source = await readFile(swUrl, 'utf8');
        const placeholder = "const BUILD = { version: 'dev', assets: [] };";
        if (!source.includes(placeholder)) throw new Error(`sw.js no longer contains: ${placeholder}`);
        await writeFile(swUrl, source.replace(placeholder, `const BUILD = ${JSON.stringify({ version, assets })};`));
      },
    },
  };
}

/**
 * `astro dev` never closes an idle connection. Node closes one 6 s after its
 * last answer. The request client of Playwright (`page.request` in the E2E
 * specs) keeps its connections and does not know that limit: a request it sent
 * at that moment got "read ECONNRESET". A browser sends such a request again
 * by itself, so only the specs saw it.
 * https://nodejs.org/api/http.html#serverkeepalivetimeout
 * @returns {import('astro').AstroIntegration}
 */
function keepIdleConnections() {
  return {
    name: 'atomes:keep-idle-connections',
    hooks: {
      'astro:server:setup': ({ server }) => {
        if (server.httpServer && 'keepAliveTimeout' in server.httpServer) server.httpServer.keepAliveTimeout = 0;
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: node({
    mode: 'standalone',
  }),
  // Preact islands for interactive data screens (ADR 0014).
  integrations: [preact(), precacheAppShell(), keepIdleConnections()],
  // E2E turns the dev toolbar off: its module imports, cut off when a test
  // leaves the page, log page errors that the specs count as failures.
  // https://docs.astro.build/en/reference/configuration-reference/#devtoolbarenabled
  devToolbar: { enabled: process.env.DEV_TOOLBAR !== 'off' },
  // The guides (src/guides/*.md) show code blocks with no colours: Shiki puts a
  // `style` attribute on each token, which the Content-Security-Policy below refuses.
  // https://docs.astro.build/en/reference/configuration-reference/#markdownsyntaxhighlight
  markdown: { syntaxHighlight: false },
  // Content-Security-Policy of the pages (ADR 0013), with a hash for each inline
  // script and style. Astro sends it as a response header on pages rendered on
  // demand, and not in `astro dev`. The middleware (src/lib/server/security.ts)
  // adds the other headers and a policy for the other answers.
  // https://docs.astro.build/en/reference/configuration-reference/#securitycsp
  security: {
    csp: {
      // Everything comes from the app: covers through /api/catalog, the barcode
      // wasm from /_astro. No `form-action`: sign-in posts to the app, which
      // redirects to the reader's PDS.
      directives: ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"],
      // The barcode scan compiles its wasm (zxing-wasm) on iPhone.
      scriptDirective: { resources: ["'self'", "'wasm-unsafe-eval'"] },
    },
  },
});
