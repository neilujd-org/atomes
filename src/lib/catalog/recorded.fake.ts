// Source answers saved in `fixtures/`, so tests never call a real book
// database. `scripts/record-catalog-answers.ts` writes them from real calls.
// A URL with no saved answer gets 404, the way the sources say "unknown".
// The dev server answers from them too with CATALOG_SOURCES=recorded
// (`instance.ts`); a built server never holds this file.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { SourceFetch } from './sources';

export const fixtureDir = new URL('./fixtures/', import.meta.url);

export function fixtureName(url: string): string {
  const { host, pathname, searchParams } = new URL(url);
  const query = searchParams.get('query') ?? '';
  // The records BnF made on one day (the nightly watch): one file per page.
  const day = /^bib\.creationdate = "(\d{8})"$/.exec(query)?.[1];
  if (host === 'catalogue.bnf.fr' && day) return `bnf-created-${day}-${searchParams.get('startRecord')}.xml`;
  // A search by Series title and publisher: one file per page.
  if (host === 'catalogue.bnf.fr' && !query.startsWith('bib.isbn'))
    return `bnf-search-${hash(query)}-${searchParams.get('startRecord')}.xml`;
  if (host === 'catalogue.bnf.fr') return `bnf-${/"(\d+)"/.exec(query)?.[1]}.xml`;
  if (host === 'www.sudoc.fr' && pathname.startsWith('/services/isbn2ppn/'))
    return `sudoc-isbn2ppn-${pathname.split('/')[3].split('&')[0]}.json`;
  if (host === 'www.sudoc.fr') return `sudoc-${pathname.slice(1)}`;
  // Search (ADR 0021): one file per Work search and per reverse claim.
  if (host === 'inventaire.io' && pathname === '/api/search') return `inventaire-search-${hash(searchParams.toString())}.json`;
  if (host === 'inventaire.io' && pathname.endsWith('/reverse-claims'))
    return `inventaire-reverse-${hash(`${searchParams.get('property')}=${searchParams.get('value')}`)}.json`;
  if (host === 'inventaire.io' && searchParams.get('action') === 'author-works')
    return `inventaire-author-works-${hash(searchParams.get('uri') ?? '')}.json`;
  const uris = searchParams.get('uris') ?? '';
  if (host === 'inventaire.io' && uris.includes('|')) return `inventaire-batch-${hash(uris)}.json`;
  if (host === 'inventaire.io') return `inventaire-${uris.replace(':', '-')}.json`;
  if (host === 'openlibrary.org') return `openlibrary-${searchParams.get('isbn')}.json`;
  // A Series logo (ATO-60): the PNG Wikimedia renders.
  if (host === 'upload.wikimedia.org') return `wikimedia-${hash(pathname)}.png`;
  throw new Error(`No fixture name for ${url}`);
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

// `down`: hosts that answer 503, to test a source outage. `calls` lists every URL asked.
export function recordedFetch(down: string[] = []) {
  const calls: string[] = [];
  const fetch: SourceFetch = (url) => {
    calls.push(url);
    if (down.includes(new URL(url).host)) return Promise.resolve(new Response('down', { status: 503 }));
    const file = savedAnswer(url);
    if (!file) return Promise.resolve(new Response('', { status: 404 }));
    if (file.pathname.endsWith('.png')) return Promise.resolve(new Response(readFileSync(file), { headers: { 'content-type': 'image/png' } }));
    return Promise.resolve(new Response(readFileSync(file, 'utf8')));
  };
  return { fetch, calls };
}

// A URL holds source data (an Inventaire URI, a page number): it never names a
// file outside `fixtures/`. A host with no saved answer (a cover host) is "unknown".
function savedAnswer(url: string): URL | undefined {
  let file: URL;
  try {
    file = new URL(fixtureName(url), fixtureDir);
  } catch {
    return undefined;
  }
  return file.href.startsWith(fixtureDir.href) && existsSync(file) ? file : undefined;
}
