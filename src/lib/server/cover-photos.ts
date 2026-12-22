// Cover Photos (ATO-34, ADR 0003 amendment 2026-12-22, glossary: Cover Photo):
// the reader's own photo as the cover of a book of their Library with no
// Catalog cover. `library.sqlite`, table `cover_photo`, one per Account and
// ISBN: two Copies of one ISBN share it. Not an AT Protocol record: it never
// goes to the PDS and no Profile shows it. The export holds it; it goes with
// the last Copy of its ISBN and with the Account.
//   GET    /api/photos         { photos: [{ isbn, version }] }: which books have one
//   GET    /api/photos/<isbn>  200 image/jpeg; 404 when there is none
//   PUT    /api/photos/<isbn>  body: the JPEG. { version }; 404 no Copy of this ISBN,
//                              409 TooManyPhotos, 413 TooLarge, 415 NotJpeg
//   DELETE /api/photos/<isbn>  {}
// Always for the Account of the browser session: no request names an Account,
// and a 404 says the same for a photo of another Account and for none.
// Never logs a photo or an ISBN.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { maxPhotos } from '../library/cover-photo';
import { isIsbn13 } from '../library/ids';
import type { AccountId } from './accounts';
import { bodyUpTo } from './account-import';
import type { LibraryStore } from './library-store';

export const photosPath = '/api/photos';
// The device sends about 100 KB (src/lib/library/cover-photo.ts).
export const maxPhotoBytes = 200 * 1024;
export { maxPhotos };

export interface CoverPhotos {
  list(account: AccountId): { isbn: string; version: string }[];
  get(account: AccountId, isbn: string): { bytes: Uint8Array<ArrayBuffer>; version: string } | undefined;
  // Adds or replaces the photo; gives its new version. Callers check the count (isFull).
  put(account: AccountId, isbn: string, bytes: Uint8Array): string;
  isFull(account: AccountId): boolean;
  remove(account: AccountId, isbn: string): void;
  // Removes the photos whose ISBN has no Copy in the Library any more.
  keepCopies(account: AccountId, library: Pick<LibraryStore, 'list'>): void;
  // Account delete.
  forget(account: AccountId): void;
}

// JPEG only, from its first bytes (never the declared type, never SVG).
export function photoProblem(bytes: Uint8Array): 'TooLarge' | 'NotJpeg' | undefined {
  if (bytes.byteLength > maxPhotoBytes) return 'TooLarge';
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return 'NotJpeg';
  return undefined;
}

// The ISBNs of the Copies of the Library.
export function copyIsbns(account: AccountId, library: Pick<LibraryStore, 'list'>): Set<string> {
  return new Set(library.list(account, 'app.atomes.copy').map(({ value }) => (value as { isbn?: unknown }).isbn).filter((isbn) => typeof isbn === 'string'));
}

// `db` has run `librarySteps` (migrations.ts).
export function createCoverPhotos(db: DatabaseSync): CoverPhotos {
  const remove = (account: AccountId, isbn: string) => void db.prepare('delete from cover_photo where account = ? and isbn = ?').run(account, isbn);
  return {
    list: (account) => db.prepare('select isbn, version from cover_photo where account = ? order by isbn').all(account) as { isbn: string; version: string }[],
    get(account, isbn) {
      const row = db.prepare('select bytes, version from cover_photo where account = ? and isbn = ?').get(account, isbn) as
        | { bytes: Uint8Array; version: string }
        | undefined;
      return row && { bytes: new Uint8Array(row.bytes), version: row.version };
    },
    put(account, isbn, bytes) {
      const version = randomBytes(6).toString('hex');
      db.prepare(
        `insert into cover_photo (account, isbn, bytes, version) values (?, ?, ?, ?)
         on conflict (account, isbn) do update set bytes = excluded.bytes, version = excluded.version`,
      ).run(account, isbn, bytes, version);
      return version;
    },
    isFull: (account) => (db.prepare('select count(*) as n from cover_photo where account = ?').get(account) as { n: number }).n >= maxPhotos,
    remove,
    keepCopies(account, library) {
      const kept = copyIsbns(account, library);
      for (const { isbn } of this.list(account)) if (!kept.has(isbn)) remove(account, isbn);
    },
    forget: (account) => void db.prepare('delete from cover_photo where account = ?').run(account),
  };
}

export interface CoverPhotoDeps {
  account: AccountId;
  photos: CoverPhotos;
  library: Pick<LibraryStore, 'list'>;
}

const noStore = { 'cache-control': 'no-store' };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: noStore });
const notFound = () => reply(404, { error: 'NotFound', message: 'No photo' });

export async function handleCoverPhotoRequest(request: Request, { account, photos, library }: CoverPhotoDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === photosPath) {
    return request.method === 'GET' ? reply(200, { photos: photos.list(account) }) : reply(405, { error: 'MethodNotAllowed', message: 'Use GET' });
  }
  const isbn = pathname.startsWith(`${photosPath}/`) ? pathname.slice(photosPath.length + 1) : '';
  if (!isIsbn13(isbn)) return notFound();

  switch (request.method) {
    case 'GET': {
      const photo = photos.get(account, isbn);
      if (!photo) return notFound();
      return new Response(photo.bytes, {
        headers: {
          'content-type': 'image/jpeg',
          // The service worker keeps it for offline, and sign-out deletes it (public/sw.js).
          'cache-control': 'private, no-store',
          'content-security-policy': "default-src 'none'; sandbox",
          'x-content-type-options': 'nosniff',
        },
      });
    }
    case 'PUT': {
      if (!copyIsbns(account, library).has(isbn)) return notFound();
      const tooLarge = () => reply(413, { error: 'TooLarge', message: 'This photo is too large.' });
      if (Number(request.headers.get('content-length') ?? 0) > maxPhotoBytes) return tooLarge();
      const bytes = await bodyUpTo(request, maxPhotoBytes);
      if (!bytes) return tooLarge();
      if (photoProblem(bytes)) return reply(415, { error: 'NotJpeg', message: 'A photo must be a JPEG picture.' });
      if (!photos.get(account, isbn) && photos.isFull(account)) {
        return reply(409, { error: 'TooManyPhotos', message: `A Library has at most ${maxPhotos} photos.` });
      }
      return reply(200, { version: photos.put(account, isbn, bytes) });
    }
    case 'DELETE':
      photos.remove(account, isbn);
      return reply(200, {});
    default:
      return reply(405, { error: 'MethodNotAllowed', message: 'Use GET, PUT or DELETE' });
  }
}
