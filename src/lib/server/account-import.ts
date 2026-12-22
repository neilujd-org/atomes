// Import of an Atomes export file into the Library of the Account of the
// browser session (ADR 0022 "Import", ADR 0016, ATO-185). Atomes exports are
// the only source. Always for the session Account: nothing in the file names an
// Account, and its `identities` are never read.
//   POST /api/account/import  The JSON of GET /api/account/export. Answers the
//                             report (ImportReport); 400 InvalidExport,
//                             413 TooLarge.
// Every record is checked against its lexicon before any write; a record that
// fails is skipped and listed. The merge rules are in ADR 0022. Writes go
// through the Library store, so devices learn them at their next sync.
import { isSeriesId, isWorkId } from '../library/ids';
import { joinReadingStatuses } from '../library/reads';
import { lexicons } from '../library/records';
import { hiddenKinds, type HiddenKind } from '../library/hidden';
import type { AccountId } from './accounts';
import type { Hidden } from './hidden';
import type { Profiles } from './profile';
import type { LibraryStore } from './library-store';
import { copyIsbns, maxPhotoBytes, maxPhotos, photoProblem, type CoverPhotos } from './cover-photos';

export const importPath = '/api/account/import';
// A Library of tens of thousands of records stays far under 10 MiB; the Cover
// Photos add at most maxPhotos × maxPhotoBytes, a third larger in base64. That
// room is for photos only (photosOverRoom).
const largestRecords = 10 * 1024 * 1024;
export const largestImport = largestRecords + Math.ceil((maxPhotos * maxPhotoBytes * 4) / 3);
const longestName = 40;

export interface ImportDeps {
  account: AccountId;
  library: Pick<LibraryStore, 'get' | 'list' | 'put'>;
  profiles: Pick<Profiles, 'settings' | 'save'>;
  hidden: Pick<Hidden, 'marks' | 'set'>;
  photos: Pick<CoverPhotos, 'get' | 'put' | 'isFull'>;
  // Called after each record written, as the Library API does (Profile mirror).
  onWrite?: (collection: string, rkey: string) => void;
  // Called once at the end when the import changed what a Public Profile shows besides records:
  // a Hidden mark was added, or the Profile became Private or came in.
  onImported?: () => void;
}

export interface ImportReport {
  added: number;
  replaced: number;
  kept: number;
  skipped: number;
  skippedRecords: { collection: string; rkey: string; reason: string }[];
  // Copies added with the ISBN of a Copy that was already there, under another key.
  duplicates: { isbn: string; rkey: string; existing: string }[];
  // What happened to the Profile settings of the file.
  profile: 'added' | 'kept' | 'none';
  // The Hidden marks that were not marked before.
  hiddenAdded: number;
  // The existing Profile had a wider Audience: it is Private now.
  madePrivate: boolean;
  // The Cover Photos added (one already there stays).
  photosAdded: number;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const keyForm = /^[A-Za-z0-9._:~-]{1,512}$/;
const labelKey = /^[\w.~-]{1,64}$/;

const copyCollection = 'app.atomes.copy';
const labelCollection = 'app.atomes.label';
const loanCollection = 'app.atomes.loan';
const readingStatusCollection = 'app.atomes.readingStatus';

// The date of a version: `updatedAt`, else `createdAt`. No date counts as the oldest.
function stamp(value: unknown): number {
  const record = isObject(value) ? value : {};
  const text = record.updatedAt ?? record.createdAt;
  const time = typeof text === 'string' ? Date.parse(text) : NaN;
  return Number.isNaN(time) ? -Infinity : time;
}

const hiddenIds: Record<HiddenKind, (id: string) => boolean> = { work: isWorkId, series: isSeriesId, label: (id) => labelKey.test(id) };
const lists = { work: 'works', series: 'series', label: 'labels' } as const;

// The settings the file holds, over the defaults of an Account with no Profile:
// each setting keeps the kind of its default (so a column added to the Profile
// comes through with no change here), the Audience is Private, and a publish
// switch stays off.
function compatible(base: unknown, sent: unknown): unknown {
  if (isObject(base)) {
    const from = isObject(sent) ? sent : {};
    return Object.fromEntries(Object.entries(base).map(([key, value]) => [key, compatible(value, from[key])]));
  }
  return typeof sent === typeof base ? sent : base;
}

export function importLibrary(file: unknown, { account, library, profiles, hidden, photos, onWrite, onImported }: ImportDeps): ImportReport | { error: string } {
  if (!isObject(file) || !isObject(file.records)) return { error: 'This is not an Atomes export file.' };
  const report: ImportReport = { added: 0, replaced: 0, kept: 0, skipped: 0, skippedRecords: [], duplicates: [], profile: 'none', hiddenAdded: 0, madePrivate: false, photosAdded: 0 };
  const skip = (collection: string, rkey: string, reason: string) => {
    report.skipped += 1;
    report.skippedRecords.push({ collection, rkey, reason });
  };

  // 1. Check every record before any write.
  const known = new Set<string>([...lexicons].flatMap((doc) => (doc.defs.main?.type === 'record' ? [doc.id] : [])));
  const valid: Record<string, { rkey: string; value: Json }[]> = {};
  for (const [collection, list] of Object.entries(file.records).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!Array.isArray(list)) {
      skip(collection, '', 'Not a list of records.');
      continue;
    }
    for (const entry of list as unknown[]) {
      const rkey = isObject(entry) && typeof entry.rkey === 'string' ? entry.rkey : '';
      if (!known.has(collection)) skip(collection, rkey, 'Not an Atomes record type.');
      else if (!keyForm.test(rkey)) skip(collection, rkey.slice(0, 80), 'Not a record key.');
      else {
        const value = (entry as Json).value;
        try {
          if (!isObject(value)) throw new Error('Not a record.');
          lexicons.assertValidRecord(collection, { ...value, $type: collection });
          (valid[collection] ??= []).push({ rkey, value: { ...value, $type: collection } });
        } catch (error) {
          skip(collection, rkey, error instanceof Error ? error.message : 'Does not match its lexicon.');
        }
      }
    }
  }

  const write = (collection: string, rkey: string, value: object) => {
    library.put(account, collection, rkey, value);
    onWrite?.(collection, rkey);
  };
  // The newer version stays; equal dates keep the existing one. Two Reading
  // Statuses also join their reads and keep a rating (joinReadingStatuses).
  function merge(collection: string, rkey: string, value: Json) {
    const existing = library.get(account, collection, rkey) as Json | undefined;
    if (existing === undefined) {
      write(collection, rkey, value);
      report.added += 1;
      return;
    }
    const [newer, older] = stamp(value) > stamp(existing) ? [value, existing] : [existing, value];
    const next = collection === readingStatusCollection ? joinReadingStatuses(newer, older) : newer;
    if (next !== existing) {
      write(collection, rkey, next);
      report.replaced += 1;
    } else report.kept += 1;
  }

  // 2. Copies (and a possible duplicate: same ISBN, another key).
  const isbnOwner = new Map<string, string>();
  for (const { rkey, value } of library.list(account, copyCollection)) {
    const isbn = isObject(value) ? value.isbn : undefined;
    if (typeof isbn === 'string' && !isbnOwner.has(isbn)) isbnOwner.set(isbn, rkey);
  }
  for (const { rkey, value } of valid[copyCollection] ?? []) {
    const owner = typeof value.isbn === 'string' ? isbnOwner.get(value.isbn) : undefined;
    const isNew = library.get(account, copyCollection, rkey) === undefined;
    if (isNew && owner !== undefined) report.duplicates.push({ isbn: value.isbn as string, rkey, existing: owner });
    merge(copyCollection, rkey, value);
  }

  // 3. Labels: the same key follows the date rule; the same name becomes one Label.
  const nameOf = (name: unknown) => (typeof name === 'string' ? name.trim().toLowerCase() : '');
  const labelByName = new Map<string, string>();
  for (const { rkey, value } of library.list(account, labelCollection)) {
    const name = nameOf(isObject(value) ? value.name : '');
    if (!labelByName.has(name)) labelByName.set(name, rkey);
  }
  const labelAt = new Map<string, string>();
  for (const { rkey, value } of valid[labelCollection] ?? []) {
    const name = nameOf(value.name);
    if (library.get(account, labelCollection, rkey) !== undefined) {
      merge(labelCollection, rkey, value);
      labelAt.set(rkey, rkey);
      continue;
    }
    const target = labelByName.get(name);
    if (target === undefined) {
      merge(labelCollection, rkey, value);
      labelByName.set(name, rkey);
      labelAt.set(rkey, rkey);
      continue;
    }
    labelAt.set(rkey, target);
    const mine = library.get(account, labelCollection, target) as Json;
    const listOf = (record: Json, key: 'works' | 'series') => (Array.isArray(record[key]) ? (record[key] as string[]) : []);
    const union = (key: 'works' | 'series') => [...new Set([...listOf(mine, key), ...listOf(value, key)])];
    const works = union('works');
    const series = union('series');
    const grew = works.length > listOf(mine, 'works').length || series.length > listOf(mine, 'series').length;
    if (grew) {
      write(labelCollection, target, { ...mine, works, ...(series.length > 0 ? { series } : {}) });
      report.replaced += 1;
    } else report.kept += 1;
  }

  // 4. Every other record, but a Loan comes with its Copy.
  for (const [collection, list] of Object.entries(valid)) {
    if (collection === copyCollection || collection === labelCollection) continue;
    for (const { rkey, value } of list) {
      if (collection === loanCollection && (typeof value.copy !== 'string' || library.get(account, copyCollection, value.copy) === undefined)) {
        skip(collection, rkey, 'Its Copy is not in your Library.');
      } else merge(collection, rkey, value);
    }
  }

  // 5. Hidden marks are added, never removed. A Label that became another one keeps its mark there.
  const sent = isObject(file.hidden) ? file.hidden : {};
  const marked = hidden.marks(account);
  for (const kind of hiddenKinds) {
    const ids = Array.isArray(sent[lists[kind]]) ? (sent[lists[kind]] as unknown[]) : [];
    for (const raw of ids) {
      if (typeof raw !== 'string' || !hiddenIds[kind](raw)) {
        skip('hidden', typeof raw === 'string' ? raw.slice(0, 80) : '', `Not a ${kind} identifier.`);
        continue;
      }
      const id = kind === 'label' ? (labelAt.get(raw) ?? raw) : raw;
      if (!marked[lists[kind]].includes(id)) {
        hidden.set(account, kind, id, true);
        marked[lists[kind]].push(id);
        report.hiddenAdded += 1;
      }
    }
  }

  // 6. Cover Photos (ATO-34), with the rules of the upload (cover-photos.ts), for
  // an ISBN with a Copy once the Copies are in. One already there stays.
  const withCopy = copyIsbns(account, library);
  for (const entry of Array.isArray(file.photos) ? (file.photos as unknown[]) : []) {
    const isbn = isObject(entry) && typeof entry.isbn === 'string' ? entry.isbn : '';
    const bytes = isObject(entry) && typeof entry.data === 'string' ? Buffer.from(entry.data, 'base64') : undefined;
    const problem = !bytes || !isObject(entry) || entry.type !== 'image/jpeg' ? 'NotJpeg' : photoProblem(bytes);
    if (!withCopy.has(isbn)) skip('photo', isbn.slice(0, 20), 'Its book is not in your Library.');
    else if (problem) skip('photo', isbn, problem === 'TooLarge' ? 'The photo is too large.' : 'The photo is not a JPEG picture.');
    else if (photos.get(account, isbn)) continue;
    else if (photos.isFull(account)) skip('photo', isbn, `A Library has at most ${maxPhotos} photos.`);
    else {
      photos.put(account, isbn, bytes!);
      report.photosAdded += 1;
    }
  }

  // 7. The Profile: a whole row. An Account with one keeps it, but Private. Without
  // one, it takes the settings of the file, Private.
  const current = profiles.settings(account);
  const { link, ...mine } = current;
  if (link !== null) {
    report.profile = 'kept';
    if (current.audience !== 'private') {
      profiles.save(account, { ...mine, audience: 'private' });
      report.madePrivate = true;
    }
  } else if (isObject(file.profile) && file.profile.name !== '') {
    // An export of an Account with no Profile holds an empty name: nothing to bring.
    const name = typeof file.profile.name === 'string' ? file.profile.name.trim() : '';
    if (name.length === 0 || [...name].length > longestName) skip('profile', '', `The display name has 1 to ${longestName} characters.`);
    else {
      const settings = compatible(mine, file.profile) as typeof mine;
      // A publish switch of the file never comes in on.
      for (const key of Object.keys(settings)) if (/publish/i.test(key)) (settings as Json)[key] = (mine as Json)[key];
      profiles.save(account, { ...settings, name, audience: 'private' });
      report.profile = 'added';
    }
  }
  if (report.hiddenAdded > 0 || report.madePrivate || report.profile === 'added') onImported?.();
  return report;
}

const noStore = { 'cache-control': 'no-store' };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: noStore });

// Reads the body up to `limit` bytes, and stops reading as soon as it passes:
// a body with no `content-length` (chunked) is never held whole.
export async function bodyUpTo(request: Request, limit: number): Promise<Uint8Array | undefined> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

// True when the file has more photos than an Account can have, or more than
// largestRecords of anything other than the photo data.
function photosOverRoom(file: unknown, size: number): boolean {
  const photos = isObject(file) && Array.isArray(file.photos) ? (file.photos as unknown[]) : [];
  if (photos.length > maxPhotos) return true;
  const photoChars = photos.reduce<number>((sum, entry) => sum + (isObject(entry) && typeof entry.data === 'string' ? entry.data.length : 0), 0);
  return size - photoChars > largestRecords;
}

export async function importRequest(request: Request, deps: ImportDeps): Promise<Response> {
  const tooLarge = () => reply(413, { error: 'TooLarge', message: 'This file is too large to import.' });
  if (Number(request.headers.get('content-length') ?? 0) > largestImport) return tooLarge();
  const bytes = await bodyUpTo(request, largestImport);
  if (!bytes) return tooLarge();
  let file: unknown;
  try {
    file = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return reply(400, { error: 'InvalidExport', message: 'This is not an Atomes export file.' });
  }
  if (photosOverRoom(file, bytes.byteLength)) return tooLarge();
  const report = importLibrary(file, deps);
  return 'error' in report ? reply(400, { error: 'InvalidExport', message: report.error }) : reply(200, report);
}
