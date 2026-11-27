import { deflateSync } from 'node:zlib';

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const tileColor = [31, 30, 27];
const ringColor = [241, 236, 228];
const dotColor = [242, 177, 76];
const dotAngle = -Math.PI / 3;
const gapHalfAngle = 38 * Math.PI / 180;

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(name, body) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length);
  header.write(name, 4, 4, 'ascii');
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), body])));
  return Buffer.concat([header, body, checksum]);
}

function coverage(distance) {
  return Math.max(0, Math.min(1, .5 - distance));
}

function mix(bottom, top, blend) {
  return bottom + (top - bottom) * blend;
}

function tileDistance(x, y, tile, corner) {
  const qx = Math.abs(x) - tile / 2 + corner;
  const qy = Math.abs(y) - tile / 2 + corner;
  return Math.hypot(Math.max(0, qx), Math.max(0, qy)) + Math.min(0, Math.max(qx, qy)) - corner;
}

function point(radius, angle) {
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
}

function iconPng(size) {
  const tile = size <= 24 ? size : size * 7 / 8;
  const corner = .22 * tile;
  const ring = .25 * tile;
  const halfStroke = Math.max(.0625 * tile, 2) / 2;
  const dotRadius = Math.max(.097 * tile, 3);
  const dot = point(ring, dotAngle);
  const start = point(ring, dotAngle - gapHalfAngle);
  const end = point(ring, dotAngle + gapHalfAngle);
  const stride = 1 + size * 4;
  const rows = Buffer.alloc(size * stride);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = column + .5 - size / 2;
      const y = row + .5 - size / 2;
      const tileAlpha = coverage(tileDistance(x, y, tile, corner));
      if (!tileAlpha) continue;

      const angle = Math.atan2(y, x);
      const inGap = Math.cos(angle - dotAngle) > Math.cos(gapHalfAngle);
      const arcDistance = inGap
        ? Math.min(Math.hypot(x - start.x, y - start.y), Math.hypot(x - end.x, y - end.y))
        : Math.abs(Math.hypot(x, y) - ring);
      const ringAlpha = coverage(arcDistance - halfStroke);
      const dotAlpha = coverage(Math.hypot(x - dot.x, y - dot.y) - dotRadius);
      const offset = row * stride + 1 + column * 4;
      for (let channel = 0; channel < 3; channel++) {
        rows[offset + channel] = Math.round(mix(mix(tileColor[channel], ringColor[channel], ringAlpha), dotColor[channel], dotAlpha));
      }
      rows[offset + 3] = Math.round(tileAlpha * 255);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function orbitIcon() {
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const images = sizes.map(iconPng);
  let position = directory.length;
  for (const [index, image] of images.entries()) {
    const size = sizes[index];
    const offset = 6 + index * 16;
    directory[offset] = directory[offset + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, offset + 4);
    directory.writeUInt16LE(32, offset + 6);
    directory.writeUInt32LE(image.length, offset + 8);
    directory.writeUInt32LE(position, offset + 12);
    position += image.length;
  }
  return Buffer.concat([directory, ...images]);
}
