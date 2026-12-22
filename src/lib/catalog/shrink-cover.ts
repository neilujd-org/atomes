// A BnF cover comes at 600 × 900 px and about 500 KB (ATO-248): the Catalog
// keeps it as a WebP 400 px wide, about 40 KB, so the hourly backup of
// `catalog.sqlite` stays small (docs/backups.md). The bytes are untrusted:
// only JPEG, PNG and WebP, read from their header before any decoding, at most
// `maxPixels`; anything else, or a decoder fault, is no cover.
// Apart from catalog.ts: the nightly watch runs that file with no package
// (Dockerfile), and only the server shrinks covers.
import sharp from 'sharp';
import type { Cover } from './catalog';

const width = 400;
const maxPixels = 25_000_000;
const formats = ['jpeg', 'png', 'webp'];

export async function shrinkCover(bytes: Uint8Array): Promise<Cover | undefined> {
  try {
    const input = { limitInputPixels: maxPixels, failOn: 'error' } as const;
    const { format, width: inputWidth, height } = await sharp(bytes, input).metadata();
    if (!format || !formats.includes(format) || !inputWidth || !height || inputWidth * height > maxPixels) return undefined;
    const output = await sharp(bytes, input).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
    return { type: 'image/webp', bytes: new Uint8Array(output) };
  } catch {
    return undefined;
  }
}
