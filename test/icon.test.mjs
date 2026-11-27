import { crc32, inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { orbitIcon } from '../scripts/icon.mjs';

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const tile = [31, 30, 27, 255];
const ring = [241, 236, 228, 255];
const dot = [242, 177, 76, 255];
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

it.each(images)('draws a decoded $size px Orbit tile, ring and dot', ({ size, bytes }) => {
  const pixel = decodePng(bytes, size);
  const center = size / 2;
  const width = size <= 24 ? size : size * 7 / 8;
  const radius = width / 4;
  expect(pixel(0, 0)[3]).toBe(0);
  expect(pixel(Math.floor(size * .2), Math.floor(size * .2))).toEqual(tile);
  expect(pixel(Math.floor(center + radius / 2), Math.floor(center - radius * Math.sqrt(3) / 2))).toEqual(dot);
  const ringX = Math.floor(center - radius / 2);
  const ringY = Math.floor(center + radius * Math.sqrt(3) / 2);
  const around = [pixel(ringX, ringY), pixel(ringX + 1, ringY), pixel(ringX, ringY - 1)];
  expect(around).toContainEqual(ring);
  expect(Array.from({ length: size }, (_, x) => pixel(x, Math.floor(size * .18))[3])
    .some(alpha => alpha > 0 && alpha < 255)).toBe(true);
});

it('keeps a clear tile-colored gap between the large ring ends and the dot', () => {
  const pixel = decodePng(images.at(-1).bytes, 256);
  const center = 128;
  const radius = 56;
  for (const angle of [-88, -32].map(degrees => degrees * Math.PI / 180)) {
    expect(pixel(Math.floor(center + radius * Math.cos(angle)), Math.floor(center + radius * Math.sin(angle)))).toEqual(tile);
  }
});
