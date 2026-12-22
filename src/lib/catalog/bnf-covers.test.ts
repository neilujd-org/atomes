// BnF covers (ATO-248): the Catalog asks the BnF cover API in the background,
// one Edition at a time, and keeps the picture it finds, smaller, with its day.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, describe, expect, test } from 'vitest';
import { answerCover } from './api';
import { type Catalog, createCatalog } from './catalog';
import { recordedFetch } from './recorded.fake';
import { shrinkCover } from './shrink-cover';
import { isCoverUrl, sourceUrls, type SourceFetch } from './sources';

const spyFamily16 = '9791042021030'; // no cover in Inventaire nor Open Library (recorded answers)
const onePiece56 = '9782723478991'; // Inventaire has its cover
const bnfCover = sourceUrls.bnfCover(spyFamily16);

// A generated picture, never a real book cover: 600 × 900, as the BnF gives them.
const jpeg = async () =>
  new Uint8Array(await sharp({ create: { width: 600, height: 900, channels: 3, background: '#c83c3c' } }).jpeg().toBuffer());
const picture = async () => new Response(await jpeg(), { headers: { 'content-type': 'image/jpeg' } });
// What the BnF answers for a book it has no cover for, and for a fault of its server alike (a Java stack trace).
const noCover = () => new Response('<html><h1>État HTTP 500 – Erreur interne du serveur</h1></html>', { status: 500 });

const dirs: string[] = [];
const open: Catalog[] = [];
afterEach(() => {
  open.splice(0).forEach((catalog) => catalog.close());
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

// `bnf`: what the BnF cover API answers; the recorded sources answer the rest.
// `day`: the clock of the Catalog, moved by the test.
function setup(bnf: (url: string) => Response | Promise<Response>) {
  const dir = mkdtempSync(join(tmpdir(), 'atomes-bnf-covers-'));
  dirs.push(dir);
  const sources = recordedFetch();
  const asked: string[] = [];
  const clock = { now: new Date('2026-12-22T10:00:00Z') };
  const fetch: SourceFetch = async (url) => {
    if (!url.startsWith('https://openapi.bnf.fr/')) return sources.fetch(url);
    asked.push(url);
    return bnf(url);
  };
  const file = join(dir, 'catalog.sqlite');
  const reopen = () => {
    const catalog = createCatalog({ file, fetch, host: 'catalog.test', accounts: { findDid: () => undefined }, now: () => clock.now, shrinkCover });
    open.push(catalog);
    return catalog;
  };
  return { catalog: reopen(), reopen, file, asked, clock };
}

describe('BnF covers', () => {
  test('an Edition with no Inventaire cover gets the BnF cover, smaller, with the BnF and the day', async () => {
    const { catalog, asked } = setup(() => picture());
    await catalog.lookup(spyFamily16);

    expect(catalog.stored(spyFamily16)?.cover).toBeNull();
    expect(await catalog.checkBnfCover()).toBe('checked');

    const edition = catalog.stored(spyFamily16)!;
    expect(edition.cover).toBe(bnfCover);
    expect(edition.coverSource).toEqual({ source: 'BnF', day: '2026-12-22' });
    const response = await answerCover(catalog, spyFamily16);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await sharp(new Uint8Array(await response.arrayBuffer())).metadata()).width).toBe(400);
    // Once kept, the BnF is not asked again, and the next step has nothing to do.
    expect(await catalog.checkBnfCover()).toBe('idle');
    expect(asked).toEqual([bnfCover]);
  });

  test('a Catalog at the step before `bnfCovers` gets the table when it upgrades, and its Editions get BnF covers', async () => {
    const { catalog, reopen, file } = setup(() => picture());
    await catalog.lookup(spyFamily16);
    open.pop()?.close(); // closed here, so not again after the test
    // The file as the Catalog before this step left it: no bnf_cover table, one step back.
    const old = new DatabaseSync(file);
    const { user_version: version } = old.prepare('pragma user_version').get() as { user_version: number };
    old.exec(`drop table bnf_cover; pragma user_version = ${version - 1}`);
    old.close();

    const upgraded = reopen();
    expect(await upgraded.checkBnfCover()).toBe('checked');
    expect(upgraded.stored(spyFamily16)?.coverSource).toEqual({ source: 'BnF', day: '2026-12-22' });
  });

  test('an Edition with an Inventaire cover keeps it, and the BnF is not asked', async () => {
    const { catalog, asked } = setup(() => picture());
    await catalog.lookup(onePiece56);

    expect(await catalog.checkBnfCover()).toBe('idle');
    expect(catalog.stored(onePiece56)?.coverSource).toBeUndefined();
    expect(asked).toEqual([]);
  });

  test('no BnF cover (HTTP 500): the place holder stays, and the BnF is asked again only a month later', async () => {
    const { catalog, asked, clock } = setup(() => noCover());
    await catalog.lookup(spyFamily16);

    expect(await catalog.checkBnfCover()).toBe('checked');
    expect(catalog.stored(spyFamily16)?.cover).toBeNull();
    expect((await answerCover(catalog, spyFamily16)).status).toBe(404);
    expect(await catalog.checkBnfCover()).toBe('idle');

    clock.now = new Date('2027-01-22T10:00:00Z');
    expect(await catalog.checkBnfCover()).toBe('checked');
    expect(asked).toEqual([bnfCover, bnfCover]);
  });

  test('a fault of the BnF (timeout, 503) stores nothing and keeps a cover already kept', async () => {
    let answer: () => Promise<Response> = () => picture();
    const { catalog, clock } = setup(() => answer());
    await catalog.lookup(spyFamily16);
    await catalog.checkBnfCover();

    // A month later the kept cover is not asked again; a new Edition meets a fault.
    answer = () => Promise.reject(new Error('timeout'));
    clock.now = new Date('2027-02-01T10:00:00Z');
    await catalog.lookup('9782344025437');
    expect(await catalog.checkBnfCover()).toBe('failed');
    answer = () => Promise.resolve(new Response('busy', { status: 503 }));
    expect(await catalog.checkBnfCover()).toBe('failed');

    expect(catalog.stored(spyFamily16)?.coverSource).toEqual({ source: 'BnF', day: '2026-12-22' });
    expect(catalog.stored('9782344025437')?.cover).toBeNull();
  });

  test('the newest Edition is checked first, so a book a reader just scanned gets its cover soon', async () => {
    const { catalog, asked, clock } = setup(() => noCover());
    await catalog.lookup('9782344025437');
    clock.now = new Date('2026-12-22T11:00:00Z');
    await catalog.lookup(spyFamily16);

    await catalog.checkBnfCover();
    expect(asked).toEqual([bnfCover]);
  });

  test.each<[string, string]>([
    ['not a picture', 'text/html'],
    ['SVG, which can run scripts', 'image/svg+xml'],
  ])('an answer that is %s is no cover', async (_, type) => {
    const { catalog } = setup(() => new Response('<svg onload="alert(1)"/>', { headers: { 'content-type': type } }));
    await catalog.lookup(spyFamily16);

    expect(await catalog.checkBnfCover()).toBe('checked');
    expect(catalog.stored(spyFamily16)?.cover).toBeNull();
  });

  test('a picture over 2 MB, sent in chunks with no length, is no cover: the server stops reading', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const { catalog } = setup(() => new Response(endless, { headers: { 'content-type': 'image/jpeg' } }));
    await catalog.lookup(spyFamily16);

    expect(await catalog.checkBnfCover()).toBe('checked');
    expect(catalog.stored(spyFamily16)?.cover).toBeNull();
    expect(sent).toBeLessThan(3 * 1024 * 1024);
  });

  test('a redirect away from the BnF cover API is no cover', async () => {
    const { catalog } = setup(async () => {
      const response = await picture();
      Object.defineProperty(response, 'url', { value: 'https://example.com/cover.jpg' });
      return response;
    });
    await catalog.lookup(spyFamily16);

    await catalog.checkBnfCover();
    expect(catalog.stored(spyFamily16)?.cover).toBeNull();
  });

  test.each([
    [sourceUrls.bnfCover(spyFamily16), true],
    [`https://openapi.bnf.fr/couverture/image/image/recupererImage?ISBN=${spyFamily16}&couverture=4&taille=originale`, false],
    ['https://openapi.bnf.fr/couverture/image/image/recupererImage?ISBN=979104202103&couverture=1&taille=originale', false],
    ['https://openapi.bnf.fr/autre?ISBN=9791042021030&couverture=1&taille=originale', false],
    ['http://openapi.bnf.fr/couverture/image/image/recupererImage?ISBN=9791042021030&couverture=1&taille=originale', false],
    ['https://openapi.bnf.fr:8443/couverture/image/image/recupererImage?ISBN=9791042021030&couverture=1&taille=originale', false],
  ])('the server fetches only BnF front covers of an ISBN-13: %s → %s', (url, allowed) => {
    expect(isCoverUrl(url)).toBe(allowed);
  });
});
