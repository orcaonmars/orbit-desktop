import { readFile } from 'node:fs/promises';
import { crc32, inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { iconColors, macImages, orbitIcns, orbitIcon } from '../scripts/icon.mjs';

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const ico = orbitIcon();
const images = sizes.map((size, index) => {
  const entry = 6 + index * 16;
  const offset = ico.readUInt32LE(entry + 12);
  const bytes = ico.subarray(offset, offset + ico.readUInt32LE(entry + 8));
  return { size, entry, offset, bytes };
});

function decodePng(bytes, size) {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.toString('ascii', 12, 16)).toBe('IHDR');
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[24], bytes[25]]).toEqual([size, size, 8, 6]);
  const imageData = [];
  let pos = 8;
  while (pos < bytes.length) {
    const length = bytes.readUInt32BE(pos);
    const kind = bytes.toString('ascii', pos + 4, pos + 8);
    const end = pos + 12 + length;
    expect(end).toBeLessThanOrEqual(bytes.length);
    expect(crc32(bytes.subarray(pos + 4, end - 4))).toBe(bytes.readUInt32BE(end - 4));
    if (kind === 'IDAT') imageData.push(bytes.subarray(pos + 8, end - 4));
    if (kind === 'IEND') expect(end).toBe(bytes.length);
    pos = end;
  }
  const rows = inflateSync(Buffer.concat(imageData));
  const stride = 1 + 4 * size;
  expect(rows.length).toBe(stride * size);
  for (let row = 0; row < size; row++) expect(rows[row * stride]).toBe(0);
  return (x, y) => Array.from(rows.subarray(y * stride + x * 4 + 1, y * stride + x * 4 + 5));
}

it('writes a contiguous 32-bit ICO image group with all nine target sizes', () => {
  expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 9]);
  let position = 6 + sizes.length * 16;
  for (const { size, entry, offset, bytes } of images) {
    expect([ico[entry] || 256, ico[entry + 1] || 256]).toEqual([size, size]);
    expect([ico.readUInt16LE(entry + 4), ico.readUInt16LE(entry + 6)]).toEqual([1, 32]);
    expect(offset).toBe(position);
    position += bytes.length;
  }
  expect(position).toBe(ico.length);
});

/** Pixel position of a point in the icon's 72-unit view box (18 to 90), matching scripts/icon.mjs. */
function at(size, x, y) {
  const tileSize = size <= 24 ? size : size * 7 / 8;
  const offset = (size - tileSize) / 2;
  return [Math.floor(offset + (x - 18) * tileSize / 72), Math.floor(offset + (y - 18) * tileSize / 72)];
}

it.each(images)('draws a decoded $size px Orbit tile, ring, tail and sun', ({ size, bytes }) => {
  const pixel = decodePng(bytes, size);
  const look = (x, y) => pixel(...at(size, x, y));
  expect(pixel(0, 0)[3]).toBe(0);
  const solid = hex => [...Buffer.from(hex, 'hex'), 255];
  const flat = [[30, 30, iconColors.tile], [54, 54, iconColors.tile], [68.5, 39.5, iconColors.dot], [54, 74.5, iconColors.mark]];
  // Smaller than this the tail and the edge of the dot are blended with the tile.
  if (size >= 48) flat.push([66, 37, iconColors.dot], [71, 42, iconColors.dot], [36, 74, iconColors.mark], [38, 75, iconColors.mark],
    [81, 26, iconColors.tile], [35.7, 54, iconColors.mark]);
  for (const [x, y, color] of flat) expect(look(x, y), x + ', ' + y).toEqual(solid(color));
  expect(Array.from({ length: size }, (_, x) => pixel(x, Math.floor(size * .18))[3])
    .some(alpha => alpha > 0 && alpha < 255)).toBe(true);
});

it('writes a macOS icon whose entries match the size their type stands for', () => {
  const icns = orbitIcns();
  expect(icns.toString('ascii', 0, 4)).toBe('icns');
  expect(icns.readUInt32BE(4)).toBe(icns.length);
  const found = [];
  for (let pos = 8; pos < icns.length; pos += icns.readUInt32BE(pos + 4)) {
    const image = icns.subarray(pos + 8, pos + icns.readUInt32BE(pos + 4));
    const size = image.readUInt32BE(16);
    found.push([icns.toString('ascii', pos, pos + 4), size]);
    decodePng(image, size);
  }
  expect(found).toEqual(macImages);
  // Apple's fixed sizes for these type codes.
  expect(Object.fromEntries(found)).toEqual({ ic07: 128, ic08: 256, ic09: 512, ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 });
}, 60_000);

it('keeps clear field between the ring ends and the sun', () => {
  const pixel = decodePng(images.at(-1).bytes, 256);
  for (const degrees of [-70, -20]) {
    const angle = degrees * Math.PI / 180;
    const [r, g, b] = pixel(...at(256, 54 + 20.5 * Math.cos(angle), 54 + 20.5 * Math.sin(angle)));
    expect(Math.max(r, g, b)).toBeLessThan(90);
  }
});

it('uses the colors of the Night theme, and the site and app draw the same dot', async () => {
  const theme = await readFile(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
  const token = name => theme.match(new RegExp('--' + name + ':\\s*#([0-9A-Fa-f]{6})'))[1].toUpperCase();
  expect(iconColors).toEqual({ tile: token('bg'), mark: token('text'), dot: token('accent') });
  const page = await readFile(new URL('../docs/site/mark.svg', import.meta.url), 'utf8');
  expect(new Set(page.toUpperCase().match(/#[0-9A-F]{6}/g))).toEqual(new Set(['#' + iconColors.mark, '#' + iconColors.dot]));
  expect(page).toMatch(new RegExp('<circle[^>]*fill="#' + iconColors.dot + '"', 'i'));
});
