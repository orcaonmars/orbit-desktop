import { crc32, inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { macImages, orbitIcns, orbitIcon } from '../scripts/icon.mjs';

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
  const field = look(30, 30);
  expect(field[3]).toBe(255);
  expect(Math.max(...field.slice(0, 3))).toBeLessThan(90);
  const centre = look(54, 54);
  expect(Math.max(...centre.slice(0, 3))).toBeLessThan(90);
  const [sr, sg, sb, sa] = look(68.5, 39.5);
  expect([sa, sr > 240, sg > 110 && sg < 225, sb < 110]).toEqual([255, true, true, true]);
  // The dot is flat, and the same amber as on Android.
  expect(look(68.5, 39.5)).toEqual([0xFF, 0xAC, 0x30, 255]);
  if (size >= 48) for (const [x, y] of [[66, 37], [71, 42], [68.5, 35.8]]) expect(look(x, y)).toEqual([0xFF, 0xAC, 0x30, 255]);
  const [rr, rg, rb, ra] = look(54, 74.5);
  expect([ra, rr > 240, rg > 200, rb > 140]).toEqual([255, true, true, true]);
  if (size >= 32) {
    // Below 32 px the tail is about two pixels wide, so its colour only survives blended with the field.
    const [tr, tg, tb] = look(35, 75);
    expect([tr > 235, tg > 175, tb > 95]).toEqual([true, true, true]);
  }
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

it('folds the tail with a darker gold only at sizes above 32 px', () => {
  const fold = size => decodePng(images.find(image => image.size === size).bytes, size)(...at(size, 38, 75.6));
  expect(fold(256)[2]).toBeLessThan(fold(32)[2]);
});
