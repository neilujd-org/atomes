// The reader's Cover Photos on this device (ATO-34, glossary: Cover Photo):
// which books have one, and the upload. The server keeps them
// (src/lib/server/cover-photos.ts); the service worker keeps the list and the
// pictures for offline (public/sw.js), and sign-out deletes them
// (src/lib/auth/device-data.ts).
export const photoCacheName = 'atomes-photos';
// The most Cover Photos of one Account: at most 50 MiB with the 200 KiB the
// server takes for each (src/lib/server/cover-photos.ts).
export const maxPhotos = 250;

// The device sends about 100 KB; the server refuses more than 200 KiB.
const longSide = 800;
const target = 100 * 1024;

// Version by ISBN. Empty when the server cannot be reached and the device keeps no list.
export async function loadPhotos(): Promise<Map<string, string>> {
  try {
    const response = await fetch('/api/photos');
    if (!response.ok) return new Map();
    const { photos } = (await response.json()) as { photos: { isbn: string; version: string }[] };
    return new Map(photos.map(({ isbn, version }) => [isbn, version]));
  } catch {
    return new Map();
  }
}

// Draws the picture again as a JPEG, its long side at most 800 px: no EXIF
// data (place, device) goes to the server.
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let blob: Blob | null = null;
  for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (!blob || blob.size <= target) break;
  }
  if (!blob) throw new Error('This picture cannot be read.');
  return blob;
}

// 'TooLarge', 'NotJpeg', 'TooManyPhotos' or 'NotFound' from the server;
// 'Unreadable' for a file the browser cannot draw; 'Offline' with no network.
export async function uploadPhoto(isbn: string, file: Blob): Promise<{ version: string } | { error: string }> {
  let photo: ArrayBuffer;
  try {
    // The bytes, not the Blob: WebKit sometimes sends a Blob body with
    // Content-Length: 0, and the server refuses the empty photo (ATO-249).
    photo = await (await shrinkPhoto(file)).arrayBuffer();
  } catch {
    return { error: 'Unreadable' };
  }
  try {
    const response = await fetch(`/api/photos/${isbn}`, { method: 'PUT', body: photo, headers: { 'content-type': 'image/jpeg' } });
    const body = (await response.json()) as { version?: string; error?: string };
    return response.ok && body.version ? { version: body.version } : { error: body.error ?? 'Failed' };
  } catch {
    return { error: navigator.onLine ? 'Failed' : 'Offline' };
  }
}

export async function removePhoto(isbn: string): Promise<boolean> {
  try {
    return (await fetch(`/api/photos/${isbn}`, { method: 'DELETE' })).ok;
  } catch {
    return false;
  }
}
