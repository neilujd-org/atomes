import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { createCoverPhotos, handleCoverPhotoRequest, maxPhotoBytes, maxPhotos, type CoverPhotos } from './cover-photos';
import { createLibraryStore, type LibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const onePiece = '9782723478991';
const unknown = '9791099999993';
// The first bytes of a JPEG file, then anything.
const jpeg = (size = 64, fill = 1) => Uint8Array.from({ length: size }, (_, i) => [0xff, 0xd8, 0xff][i] ?? fill);

let photos: CoverPhotos;
let library: LibraryStore;

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  photos = createCoverPhotos(db);
  library = createLibraryStore(db);
});

const addCopy = (account: AccountId, isbn: string, rkey = `copy-${isbn}`) =>
  library.put(account, 'app.atomes.copy', rkey, { $type: 'app.atomes.copy', isbn, works: [`isbn:${isbn}`], createdAt: '2026-12-22T10:00:00.000Z' });

const call = (account: AccountId, method: string, path = '', body?: BodyInit, headers: Record<string, string> = {}) =>
  handleCoverPhotoRequest(new Request(`https://atomes.test/api/photos${path}`, { method, body, headers, duplex: 'half' } as RequestInit), {
    account,
    photos,
    library,
  });

describe('the Cover Photos of an Account', () => {
  test('a photo is added, replaced and removed, for its Account only', () => {
    const first = photos.put(julie, onePiece, jpeg(64, 1));
    expect(photos.list(julie)).toEqual([{ isbn: onePiece, version: first }]);
    expect(photos.list(paul)).toEqual([]);

    const second = photos.put(julie, onePiece, jpeg(64, 2));
    expect(second).not.toBe(first);
    expect(photos.get(julie, onePiece)?.bytes[10]).toBe(2);
    expect(photos.get(paul, onePiece)).toBeUndefined();

    photos.remove(julie, onePiece);
    expect(photos.list(julie)).toEqual([]);
  });

  test('a photo goes with the last Copy of its ISBN', () => {
    addCopy(julie, onePiece, 'a');
    addCopy(julie, onePiece, 'b');
    photos.put(julie, onePiece, jpeg());
    photos.put(paul, onePiece, jpeg());

    library.delete(julie, 'app.atomes.copy', 'a');
    photos.keepCopies(julie, library);
    expect(photos.list(julie)).toHaveLength(1);

    library.delete(julie, 'app.atomes.copy', 'b');
    photos.keepCopies(julie, library);
    expect(photos.list(julie)).toEqual([]);
    expect(photos.list(paul)).toHaveLength(1);
  });

  test('a typed book that moves to its Catalog Work keeps its photo: the Copy keeps its ISBN (ATO-35)', () => {
    addCopy(julie, onePiece, 'a');
    const version = photos.put(julie, onePiece, jpeg());

    library.put(julie, 'app.atomes.copy', 'a', { $type: 'app.atomes.copy', isbn: onePiece, works: ['inv:ce9131dff9916ae2e619de81800be29a'], createdAt: '2026-12-22T10:00:00.000Z' });
    photos.keepCopies(julie, library);
    expect(photos.list(julie)).toEqual([{ isbn: onePiece, version }]);
  });

  test('an Account delete forgets its photos', () => {
    photos.put(julie, onePiece, jpeg());
    photos.put(paul, onePiece, jpeg());
    photos.forget(julie);
    expect(photos.list(julie)).toEqual([]);
    expect(photos.list(paul)).toHaveLength(1);
  });
});

describe('the Cover Photo API', () => {
  test('the reader uploads a JPEG for a book of their Library, and gets it back', async () => {
    addCopy(julie, onePiece);
    const put = await call(julie, 'PUT', `/${onePiece}`, jpeg(), { 'content-type': 'image/jpeg' });
    expect(put.status).toBe(200);
    const { version } = (await put.json()) as { version: string };

    expect(await (await call(julie, 'GET')).json()).toEqual({ photos: [{ isbn: onePiece, version }] });
    const got = await call(julie, 'GET', `/${onePiece}`);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(got.headers.get('cache-control')).toBe('private, no-store');
    expect(got.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(jpeg());
  });

  test('no photo for an ISBN with no Copy in the Library', async () => {
    addCopy(paul, onePiece);
    const put = await call(julie, 'PUT', `/${onePiece}`, jpeg());
    expect(put.status).toBe(404);
    expect(photos.list(julie)).toEqual([]);
  });

  test('another Account cannot read or remove the photo, and cannot tell it exists', async () => {
    addCopy(julie, onePiece);
    await call(julie, 'PUT', `/${onePiece}`, jpeg());

    const read = await call(paul, 'GET', `/${onePiece}`);
    const none = await call(paul, 'GET', `/${unknown}`);
    expect(read.status).toBe(404);
    expect(await read.text()).toBe(await none.text());
    await call(paul, 'DELETE', `/${onePiece}`);
    expect(photos.list(julie)).toHaveLength(1);
  });

  test('only JPEG, read from its first bytes, whatever the declared type', async () => {
    addCopy(julie, onePiece);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const body of [svg, png, new Uint8Array()]) {
      const put = await call(julie, 'PUT', `/${onePiece}`, body, { 'content-type': 'image/jpeg' });
      expect(put.status).toBe(415);
    }
    expect(photos.list(julie)).toEqual([]);
  });

  test('a body too large is refused, also with no content-length', async () => {
    addCopy(julie, onePiece);
    const big = jpeg(maxPhotoBytes + 1);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(big);
        controller.close();
      },
    });
    expect((await call(julie, 'PUT', `/${onePiece}`, stream)).status).toBe(413);
    expect((await call(julie, 'PUT', `/${onePiece}`, jpeg(maxPhotoBytes))).status).toBe(200);
  });

  test('an Account has at most maxPhotos photos; a replace still works', async () => {
    for (let i = 0; i < maxPhotos; i++) photos.put(julie, `isbn-${i}`, jpeg());
    addCopy(julie, onePiece);
    expect((await call(julie, 'PUT', `/${onePiece}`, jpeg())).status).toBe(409);
    photos.put(julie, 'isbn-0', jpeg(64, 3));
    expect(photos.list(julie)).toHaveLength(maxPhotos);
  });

  test('the reader removes a photo', async () => {
    addCopy(julie, onePiece);
    await call(julie, 'PUT', `/${onePiece}`, jpeg());
    expect((await call(julie, 'DELETE', `/${onePiece}`)).status).toBe(200);
    expect(photos.list(julie)).toEqual([]);
  });

  test('a path that is not an ISBN is refused', async () => {
    expect((await call(julie, 'GET', '/../library')).status).toBe(404);
    expect((await call(julie, 'PUT', '/1234', jpeg())).status).toBe(404);
  });
});
