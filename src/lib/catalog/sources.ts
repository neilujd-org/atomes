// The open sources the Catalog asks on a miss, in the order of spike 0002
// (section 1): BnF SRU, then SUDOC when BnF has no Series or Volume, Inventaire
// for shared Work and Series identifiers and the cover, Open Library for a
// cover, Series or Volume still missing. Only ISBNs leave the server, and the
// cover URLs these sources gave, and the Wikimedia logos of Series. The BnF
// cover API is asked apart, in the background (ATO-248, catalog.ts `checkBnfCover`).
import { createHash } from 'node:crypto';
import { isIsbn13, isSeriesId } from '../library/ids.ts';
import type { Facts } from './facts.ts';
import { volumeNumbers } from './facts.ts';
import { isbns, publishedYear, recordFor, unimarcFacts, unimarcRecords } from './unimarc.ts';

// `init`: the writes of the admin panel to Inventaire (ATO-202); the Catalog only reads.
export type SourceFetch = (url: string, init?: RequestInit) => Promise<Response>;

export const sourceUrls = {
  // An old BnF record holds only the ISBN-10 of a 978 ISBN, and BnF does not
  // find it by its ISBN-13 ("Dix petits nègres", 1977: 2-253-01709-4).
  bnf: (isbn: string) =>
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(bnfIsbnQuery(isbn))}&recordSchema=unimarcxchange&maximumRecords=10`,
  // The Editions BnF lists under a title and a publisher, 50 at a time.
  bnfSearch: (title: string, publisher: Publisher, start: number) =>
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(bnfTitleQuery(title, publisher))}&recordSchema=unimarcxchange&maximumRecords=50&startRecord=${start}`,
  sudocPpns: (isbn: string) => `https://www.sudoc.fr/services/isbn2ppn/${encodeURIComponent(isbn)}&format=text/json`,
  sudocRecord: (ppn: string) => `https://www.sudoc.fr/${ppn}.xml`,
  inventaire: (uri: string) => `https://inventaire.io/api/entities?action=by-uris&uris=${encodeURIComponent(uri)}`,
  // Search (ADR 0021): the Works and Authors Inventaire finds under the words,
  // the entities that claim a value (the Editions of a Work), the Works of an
  // Author with their dates, and one BnF query of 100 records at most (BnF
  // does not sort).
  inventaireSearch: (words: string) =>
    `https://inventaire.io/api/search?types=works%7Chumans&search=${encodeURIComponent(words)}&lang=fr&limit=10`,
  // The Series (CORE-187), apart: the Work and Author search keeps its 10 results.
  inventaireSeriesSearch: (words: string) =>
    `https://inventaire.io/api/search?types=series&search=${encodeURIComponent(words)}&lang=fr&limit=5`,
  inventaireAuthorWorks: (author: string) => `https://inventaire.io/api/entities?action=author-works&uri=${encodeURIComponent(author)}`,
  inventaireReverse: (property: string, value: string) =>
    `https://inventaire.io/api/entities/reverse-claims?property=${encodeURIComponent(property)}&value=${encodeURIComponent(value)}`,
  // The nightly watch (ADR 0023): every record BnF made on one day
  // (`YYYY-MM-DD`), 1000 at a time (spike 0007: about 700 a day).
  bnfCreated: (day: string, start: number) =>
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(`bib.creationdate = "${day.replaceAll('-', '')}"`)}&recordSchema=unimarcxchange&maximumRecords=1000&startRecord=${start}`,
  bnfQuery: (query: string) =>
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(query)}&recordSchema=unimarcxchange&maximumRecords=100&startRecord=1`,
  // The front cover of an Edition, at its full size (600 × 900 px): every
  // smaller size is 100 × 150 (ATO-248). The Catalog shrinks it (shrink-cover.ts).
  bnfCover: (isbn: string) =>
    `https://openapi.bnf.fr/couverture/image/image/recupererImage?ISBN=${encodeURIComponent(isbn)}&couverture=1&taille=originale`,
  openLibrary: (isbn: string) =>
    `https://openlibrary.org/search.json?isbn=${encodeURIComponent(isbn)}&fields=key,title,cover_i,series_key,series_name,series_position,number_of_pages_median`,
};

function bnfIsbnQuery(isbn: string): string {
  const byIsbn = `bib.isbn adj "${isbn}"`;
  return isbn.startsWith('978') ? `${byIsbn} or bib.isbn adj "${isbn13To10(isbn)}"` : byIsbn;
}

// The ISBN-10 of a 978 ISBN-13: its 9 digits after 978, and their check digit.
export function isbn13To10(isbn13: string): string {
  const body = isbn13.slice(3, 12);
  const sum = [...body].reduce((total, digit, i) => total + Number(digit) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'X' : check}`;
}

// 404 means "not known here"; any other failure is an error, so the Catalog
// does not store an incomplete answer.
export async function read(fetch: SourceFetch, url: string): Promise<Response | undefined> {
  const response = await fetch(url);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
  return response;
}

export async function bnf(fetch: SourceFetch, isbn: string): Promise<Facts | undefined> {
  const response = await read(fetch, sourceUrls.bnf(isbn));
  const record = response && recordFor(unimarcRecords(await response.text()), isbn);
  return record && unimarcFacts(record, 'BnF');
}

export async function sudoc(fetch: SourceFetch, isbn: string): Promise<Facts | undefined> {
  const response = await read(fetch, sourceUrls.sudocPpns(isbn));
  if (!response) return undefined;
  const ppns = [...(await response.text()).matchAll(/"ppn"\s*:\s*"(\w+)"/g)].map(([, ppn]) => ppn);
  for (const ppn of ppns.slice(0, 3)) {
    const record = await read(fetch, sourceUrls.sudocRecord(ppn));
    const match = record && recordFor(unimarcRecords(await record.text()), isbn);
    if (match) return unimarcFacts(match, 'SUDOC');
  }
  return undefined;
}

export interface Listed {
  isbn: string;
  facts: Facts;
  year: number | undefined;
}

// A publisher name, or a list of words: an Edition under any of them.
export type Publisher = string | string[] | undefined;

// A title, or a publisher, with a double quote would end the CQL string early.
function bnfTitleQuery(title: string, publisher: Publisher): string {
  const clean = (text: string) => text.replace(/["\\]/g, ' ').trim();
  const byTitle = `bib.title all "${clean(title)}"`;
  if (Array.isArray(publisher)) return `${byTitle} and bib.publisher any "${clean(publisher.join(' '))}"`;
  return publisher ? `${byTitle} and bib.publisher all "${clean(publisher)}"` : byTitle;
}

// Every Edition BnF lists under this title (and publisher), at most `max`
// (spike 0002: BnF is the best source of Series and Volumes), and the title
// (200 `$a`) of every record, with an ISBN or not: BnF's Series records name
// the spelling BnF files the Volumes under (CORE-70). Only the title and the
// publisher leave the server, never an ISBN a reader asked about.
export async function bnfSearch(
  fetch: SourceFetch,
  title: string,
  publisher: Publisher,
  max = 500,
): Promise<{ listed: Listed[]; titles: string[] }> {
  const listed: Listed[] = [];
  const titles: string[] = [];
  for (let start = 1; start <= max - 49; start += 50) {
    const response = await read(fetch, sourceUrls.bnfSearch(title, publisher, start));
    if (!response) break;
    const xml = await response.text();
    for (const record of unimarcRecords(xml)) {
      const facts = unimarcFacts(record, 'BnF');
      if (facts.title) titles.push(facts.title);
      const isbn = isbns(record).find(isIsbn13);
      if (isbn) listed.push({ isbn, facts, year: publishedYear(record) });
    }
    if (start + 50 > Number(/numberOfRecords>(\d+)/.exec(xml)?.[1] ?? 0)) break;
  }
  return { listed, titles };
}

// Every record BnF made on `day` (`YYYY-MM-DD`): how many, and those with an
// ISBN-13. Only the day leaves the server.
export async function bnfCreated(fetch: SourceFetch, day: string): Promise<{ records: number; listed: Listed[] }> {
  const listed: Listed[] = [];
  let records = 0;
  for (let start = 1; ; start += 1000) {
    const response = await read(fetch, sourceUrls.bnfCreated(day, start));
    if (!response) break;
    const xml = await response.text();
    for (const record of unimarcRecords(xml)) {
      records += 1;
      const isbn = isbns(record).find(isIsbn13);
      if (isbn) listed.push({ isbn, facts: unimarcFacts(record, 'BnF'), year: publishedYear(record) });
    }
    if (start + 1000 > Number(/numberOfRecords>(\d+)/.exec(xml)?.[1] ?? 0)) break;
  }
  return { records, listed };
}

type Entity = { uri?: string; labels?: Record<string, string>; claims?: Record<string, unknown[]>; image?: { url?: string } };

async function entity(fetch: SourceFetch, uri: string): Promise<Entity | undefined> {
  const response = await read(fetch, sourceUrls.inventaire(uri));
  if (!response) return undefined;
  const body = (await response.json()) as { entities?: Record<string, Entity>; redirects?: Record<string, string> };
  return body.entities?.[uri] ?? body.entities?.[body.redirects?.[uri] ?? ''];
}

const claim = (e: Entity | undefined, property: string) => {
  const value = e?.claims?.[property]?.[0];
  return typeof value === 'string' ? value : undefined;
};

const label = (e: Entity | undefined) => e?.labels && (e.labels.fr ?? e.labels.en ?? Object.values(e.labels)[0]);

export async function inventaire(fetch: SourceFetch, isbn: string): Promise<Facts | undefined> {
  const edition = await entity(fetch, `isbn:${isbn}`);
  if (!edition) return undefined;
  const workId = claim(edition, 'wdt:P629');
  const work = workId && isSeriesId(workId) ? await entity(fetch, workId) : undefined;
  const seriesId = claim(work, 'wdt:P179');
  const series = seriesId && isSeriesId(seriesId) ? await entity(fetch, seriesId) : undefined;
  const image = edition.image?.url ?? (claim(edition, 'invp:P2') && `/img/entities/${claim(edition, 'invp:P2')}`);
  return {
    source: 'Inventaire',
    title: claim(edition, 'wdt:P1476'),
    cover: image ? new URL(image, 'https://inventaire.io').href : undefined,
    work: work && workId ? { id: workId, title: label(work) } : undefined,
    series: series && seriesId ? { id: seriesId, title: label(series), logo: logoFile(claim(series, 'wdt:P154')) } : undefined,
    volumes: volumeNumbers(claim(work, 'wdt:P1545')),
  };
}

// What Inventaire says about many ISBNs, 50 per request: the Work and the
// cover, as `inventaire()` gives them, without the Work and Series details.
export async function inventaireEditions(fetch: SourceFetch, wanted: string[]): Promise<Map<string, Facts>> {
  const found = new Map<string, Facts>();
  for (let i = 0; i < wanted.length; i += 50) {
    const uris = wanted.slice(i, i + 50).map((isbn) => `isbn:${isbn}`);
    const response = await read(fetch, sourceUrls.inventaire(uris.join('|')));
    if (!response) continue;
    const body = (await response.json()) as { entities?: Record<string, Entity>; redirects?: Record<string, string> };
    for (const uri of uris) {
      const edition = body.entities?.[uri] ?? body.entities?.[body.redirects?.[uri] ?? ''];
      if (!edition) continue;
      const workId = claim(edition, 'wdt:P629');
      const image = edition.image?.url ?? (claim(edition, 'invp:P2') && `/img/entities/${claim(edition, 'invp:P2')}`);
      found.set(uri.slice('isbn:'.length), {
        source: 'Inventaire',
        title: claim(edition, 'wdt:P1476'),
        cover: image ? new URL(image, 'https://inventaire.io').href : undefined,
        work: workId && isSeriesId(workId) ? { id: workId } : undefined,
      });
    }
  }
  return found;
}

type OpenLibraryDoc = {
  title?: string;
  cover_i?: number;
  series_key?: string[];
  series_name?: string[];
  series_position?: string[];
  // The median of the page counts of the Editions of the Work it finds.
  number_of_pages_median?: number;
};

export async function openLibrary(fetch: SourceFetch, isbn: string): Promise<Facts | undefined> {
  const response = await read(fetch, sourceUrls.openLibrary(isbn));
  const doc = response && ((await response.json()) as { docs?: OpenLibraryDoc[] }).docs?.[0];
  if (!doc) return undefined;
  const seriesId = doc.series_key?.[0] && `ol:${doc.series_key[0]}`;
  return {
    source: 'Open Library',
    title: doc.title,
    cover: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : undefined,
    series: seriesId && isSeriesId(seriesId) ? { id: seriesId, title: doc.series_name?.[0] } : undefined,
    volumes: volumeNumbers(doc.series_position?.[0]),
    // A median of other Editions: the last fallback, as fetchFacts puts Open Library after BnF and SUDOC.
    pages: doc.number_of_pages_median || undefined,
  };
}

// Facts of every source that knows the ISBN, best source first. `failed` is
// true when a source could not be asked, so the answer may be incomplete.
// `quiet`: a refresh in the background logs no failure.
export async function fetchFacts(fetch: SourceFetch, isbn: string, { quiet = false } = {}): Promise<{ facts: Facts[]; failed: boolean }> {
  let failed = false;
  const ask = (source: () => Promise<Facts | undefined>) =>
    source().catch((error: unknown) => {
      failed = true;
      // Never log the ISBN: with the request time it could tell who scanned what.
      if (!quiet) console.warn('Catalog source failed:', error instanceof Error ? error.message : error);
      return undefined;
    });
  const [fromBnf, fromInventaire] = await Promise.all([ask(() => bnf(fetch, isbn)), ask(() => inventaire(fetch, isbn))]);
  const known = [fromBnf, fromInventaire].filter((f) => f !== undefined);
  // A BnF Series without a Series record (`bnfId`) is only guessed from the
  // title, and recent BnF records often have no main author: SUDOC may know more.
  const needSudoc = !fromBnf?.series?.bnfId || !fromBnf.volumes?.length || !fromBnf.authors?.length;
  const needOpenLibrary = !known.some((f) => f.cover) || !known.some((f) => f.series) || !known.some((f) => f.volumes?.length);
  const [fromSudoc, fromOpenLibrary] = await Promise.all([
    needSudoc ? ask(() => sudoc(fetch, isbn)) : undefined,
    needOpenLibrary ? ask(() => openLibrary(fetch, isbn)) : undefined,
  ]);
  return { facts: [fromBnf, fromSudoc, fromInventaire, fromOpenLibrary].filter((f) => f !== undefined), failed };
}

// One request per second per host: BnF, SUDOC and Inventaire publish no rate
// limit, Open Library allows 1/s without an email (spike 0002).
// A call whose turn is more than `maxWaitMs` away fails at once and books no
// turn, as a source that is down: the lookup gives the stored Edition or
// "unavailable", and the queue never holds more than `maxWaitMs` of calls. Its
// message, logged by the caller, gives the queue length (CORE-281: after a
// migration, the queue held hours of calls and every lookup waited).
// `timeoutMs`: the record script waits longer, for a slow day of BnF.
export function politeFetch(userAgent: string, { gapMs = 1100, timeoutMs = 10_000, maxWaitMs = 15_000 } = {}): SourceFetch {
  const nextSlot = new Map<string, number>();
  return async (url, init) => {
    const host = new URL(url).host;
    const now = Date.now();
    const slot = Math.max(now, nextSlot.get(host) ?? 0);
    if (slot - now > maxWaitMs) throw new Error(`${host} queue full: ${Math.ceil((slot - now) / gapMs)} calls waiting`);
    nextSlot.set(host, slot + gapMs);
    if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
    return fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), 'user-agent': userAgent }, signal: AbortSignal.timeout(timeoutMs) });
  };
}

// The cover URLs the sources give (Inventaire images, Open Library covers), and
// the BnF front cover of an ISBN-13, exactly as `sourceUrls.bnfCover` builds it.
// The server fetches covers for the browser, so it fetches nothing else: a
// cover URL is source data, and a source could name any address.
export function isCoverUrl(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const isbn = url.searchParams.get('ISBN') ?? '';
  return (
    (url.hostname === 'inventaire.io' && url.pathname.startsWith('/img/')) ||
    (url.hostname === 'covers.openlibrary.org' && url.pathname.startsWith('/b/')) ||
    (url.hostname === 'openapi.bnf.fr' && isIsbn13(isbn) && raw === sourceUrls.bnfCover(isbn))
  );
}

// An Inventaire cover comes first: readers can correct it there (ATO-248).
export const isInventaireCover = (url: string | null) => url?.startsWith('https://inventaire.io/') === true;

// The body of an answer, at most `max` bytes: a longer one, even sent in
// chunks with no length, stops being read and gives undefined.
export async function readAtMost(response: Response, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    return undefined;
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array<ArrayBuffer>>) {
    size += chunk.byteLength;
    if (size > max) return undefined;
    chunks.push(chunk);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// A Series logo (ATO-60): the first Wikidata logo (P154) of the Inventaire
// Series entity, a Wikimedia Commons file name. PNG only: an SVG file comes as
// the PNG Wikimedia renders of it, so no SVG is ever served; JPEG, GIF and
// WebP files are no logo. The name is untrusted source data: one that could
// leave its path (`/`, `#`, `?`, `%`, controls) is no logo.
const logoWidth = 330; // a standard Wikimedia thumbnail width (mediawiki.org, "Common thumbnail sizes")

function commonsName(file: string): string | undefined {
  const name = file.trim().replaceAll(' ', '_');
  if (name.length > 240 || !/^[^.].*\.(?:svg|png)$/i.test(name) || /[/\\#?%<>[\]{}|\p{Cc}]/u.test(name)) return undefined;
  return name[0].toUpperCase() + name.slice(1);
}

const logoFile = (file: string | undefined) => (file && commonsName(file) ? file : undefined);

// The PNG thumbnail URL of a logo file: Commons keeps a file under the MD5 of its name.
export function logoUrl(file: string): string | undefined {
  const name = commonsName(file);
  if (!name) return undefined;
  const md5 = createHash('md5').update(name).digest('hex');
  const path = encodeURIComponent(name);
  const thumb = `${logoWidth}px-${path}${/\.svg$/i.test(name) ? '.png' : ''}`;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${md5[0]}/${md5.slice(0, 2)}/${path}/${thumb}`;
}

// The logo URLs the server fetches, also after a redirect: Wikimedia thumbnails only.
export function isLogoUrl(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return ['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname) && url.pathname.startsWith('/wikipedia/commons/thumb/');
}
