import sharp from 'sharp';
import { describe, expect, test } from 'vitest';
import { shrinkCover } from './shrink-cover';

// A generated picture, never a real book cover.
const picture = (width: number, height: number, format: 'jpeg' | 'png' = 'jpeg') =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 60 } } })[format]().toBuffer();

describe('shrinkCover', () => {
  test('a large cover becomes a WebP 400 px wide, with its proportions', async () => {
    const shrunk = await shrinkCover(new Uint8Array(await picture(600, 900)));
    expect(shrunk?.type).toBe('image/webp');
    const { width, height, format } = await sharp(shrunk!.bytes).metadata();
    expect([format, width, height]).toEqual(['webp', 400, 600]);
  });

  test('a small cover keeps its size', async () => {
    const shrunk = await shrinkCover(new Uint8Array(await picture(100, 150, 'png')));
    expect((await sharp(shrunk!.bytes).metadata()).width).toBe(100);
  });

  test('bytes that are no picture, or a picture of too many pixels, give no cover', async () => {
    expect(await shrinkCover(new TextEncoder().encode('<html>500</html>'))).toBeUndefined();
    expect(await shrinkCover(new Uint8Array(await picture(5000, 6000)))).toBeUndefined();
  });
});
