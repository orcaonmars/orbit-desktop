import { readFile } from 'node:fs/promises';
import { crc32, inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { iconColors, macImages, orbitIcns, orbitIcon, orbitLayers } from '../scripts/icon.mjs';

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

/** A point on the ellipse of docs/brand/source/app.svg, in degrees from its right end. */
function onOrbit(degrees) {
  const turn = degrees * Math.PI / 180, tilt = -30 * Math.PI / 180;
  const x = 30 * Math.cos(turn), y = 12.5 * Math.sin(turn);
  return [54 + x * Math.cos(tilt) - y * Math.sin(tilt), 54 + x * Math.sin(tilt) + y * Math.cos(tilt)];
}
const solid = hex => [...Buffer.from(hex, 'hex'), 255];

it.each(images)('draws a decoded $size px tile with the orbit and its dot', ({ size, bytes }) => {
  const pixel = decodePng(bytes, size);
  expect(pixel(0, 0)[3]).toBe(0);
  expect(pixel(...at(size, 54, 58)), 'nothing in the middle').toEqual(solid(iconColors.tile));
  expect(pixel(...at(size, 59.32, 37.85)), 'dot').toEqual(solid(iconColors.dot));
  // Smaller than this a line of one or two pixels is blended with the tile.
  if (size >= 48) for (const degrees of [0, 45, 90, 135, 180, 215]) {
    const [r, g, b] = pixel(...at(size, ...onOrbit(degrees)));
    expect(Math.min(r, g, b), 'orbit at ' + degrees).toBeGreaterThan(200);
  }
  expect(Array.from({ length: size }, (_, x) => pixel(x, Math.floor(size * .18))[3]).some(alpha => alpha > 0)).toBe(true);
});

it('puts the dot of the smallest icon on whole pixels, with a clear pixel on each side', () => {
  const pixel = decodePng(images[0].bytes, 16);
  for (const [x, y] of [[8, 4], [9, 4], [8, 5], [9, 5]]) expect(pixel(x, y)).toEqual(solid(iconColors.dot));
  // Left and right of the dot, on its middle rows, the tile shows before the line begins.
  for (const x of [6, 11]) expect(Math.max(...pixel(x, 5).slice(0, 3)), 'clear at ' + x).toBeLessThan(120);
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

it('keeps a gap between the ends of the orbit and the dot', () => {
  const pixel = decodePng(images.at(-1).bytes, 256);
  for (const degrees of [-77, -53]) expect(pixel(...at(256, ...onOrbit(degrees))), String(degrees)).toEqual(solid(iconColors.tile));
});

it('is the same drawing everywhere: the masters, the app, the site and the lockup', async () => {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const parts = svg => ({ path: / d="(M[^"]+A[^"]+)"/.exec(svg)[1], width: Number(/stroke-width="([\d.]+)"/.exec(svg)[1]),
    dot: /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/.exec(svg).slice(1).map(Number) });
  const [app, micro, hero] = (await Promise.all(['app', 'micro', 'hero'].map(name => read('docs/brand/source/' + name + '.svg')))).map(parts);
  for (const [drawing, tilt] of [[app, -30], [micro, -28], [hero, -30]]) expect(drawing.path).toContain(` ${tilt} 1 0 `);
  expect(parts(await read('docs/site/mark.svg'))).toEqual(app);
  expect(parts(await read('docs/brand/source/lockup.svg'))).toEqual(app);
  expect(orbitLayers.app.slice(1).map(layer => layer.stroke ?? layer.color)).toEqual([app.width, iconColors.dot]);
  const visuals = await read('src/ui/visuals.tsx');
  for (const [drawing, name] of [[app, 'app'], [micro, 'micro']]) {
    expect(visuals, name).toContain("'" + drawing.path + "'");
    const [cx, cy, r] = drawing.dot;
    expect(visuals, name).toContain(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor"/>`);
  }
  // Orbit thinking moves the dot round the same ellipse.
  expect(visuals).toContain('rotate(-30 12 12)');
  const [, rx, ry] = /<ellipse className="orbit-line"[^>]*rx="([\d.]+)" ry="([\d.]+)"/.exec(visuals);
  expect(ry / rx).toBeCloseTo(12.5 / 30, 5);
  // The old speech bubble had a tail and a body in the middle.
  for (const svg of [visuals, await read('docs/site/mark.svg')]) expect(svg).not.toMatch(/M3 16\.5|M11\.5 3\.6a8\.4/);
});

it('uses the colors of the Night theme, and the site and app draw the same dot', async () => {
  const theme = await readFile(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
  const token = name => theme.match(new RegExp('--' + name + ':\\s*#([0-9A-Fa-f]{6})'))[1].toUpperCase();
  expect(iconColors).toEqual({ tile: token('bg'), mark: token('text'), dot: token('accent') });
  const page = await readFile(new URL('../docs/site/mark.svg', import.meta.url), 'utf8');
  expect(new Set(page.toUpperCase().match(/#[0-9A-F]{6}/g))).toEqual(new Set(['#' + iconColors.mark, '#' + iconColors.dot]));
  expect(page).toMatch(new RegExp('<circle[^>]*fill="#' + iconColors.dot + '"', 'i'));
});
