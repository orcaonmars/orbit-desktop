import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// The Pagoda app icon: a flat tile with the mark from docs/brand/source, one tilted ellipse with a gap around one dot.
// The tile is 72 units wide, from (18, 18) to (90, 90), the middle of the 108 units that the Android icon has.

/** Windows asks for these at 100% to 400% in the taskbar, title bar, Start and file lists. */
export const icoSizes = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256];

/** The tile with 16-unit corners (22% of its side), drawn `inset` units inside its edge. */
export function plate(inset = 0) {
  const a = 18 + inset, b = 90 - inset, r = 16 - inset, c = a + r, d = b - r;
  return `M${c} ${a}H${d}A${r} ${r} 0 0 1 ${b} ${c}V${d}A${r} ${r} 0 0 1 ${d} ${b}H${c}A${r} ${r} 0 0 1 ${a} ${d}V${c}A${r} ${r} 0 0 1 ${c} ${a}Z`;
}

/** Night's background, text and accent (src/ui/theme.css), the same as the Android launcher icon. scripts/verify-dist.ps1 reads this line. */
export const iconColors = { tile: '111315', mark: 'ECEEF0', dot: 'FFC53D' };

/** The edge of a small tile. */
export const iconEdge = '2A2D31';

/** One drawing from docs/brand/source as layers, back to front. A layer with a stroke width is an open round-capped line. */
function master(name) {
  const svg = readFileSync(new URL('../docs/brand/source/' + name + '.svg', import.meta.url), 'utf8');
  const width = Number(svg.match(/viewBox="0 0 (\d+) \1"/)[1]);
  const [, d, stroke] = svg.match(/<path d="([^"]+)" stroke="#ECEEF0" stroke-width="([\d.]+)"/);
  const [cx, cy, r] = svg.match(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/).slice(1).map(Number);
  // micro.svg is drawn on 16 pixels that fill the tile.
  const scale = width === 16 ? 72 / 16 : 1, shift = width === 16 ? 18 : 0;
  return [
    { d: plate(), color: iconColors.tile },
    { d, color: iconColors.mark, stroke: Number(stroke), scale, shift },
    { d: `M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}A${r} ${r} 0 0 1 ${cx - r} ${cy}Z`, color: iconColors.dot, scale, shift },
  ];
}

export const orbitLayers = { micro: master('micro'), app: master('app'), hero: master('hero') };

/** Which drawing an icon of this many pixels uses. */
export const drawingFor = size => size < 24 ? 'micro' : size < 128 ? 'app' : 'hero';

function rgb(hex) {
  return [0, 2, 4].map(start => parseInt(hex.slice(start, start + 2), 16));
}

/** Flatten an absolute M/L/H/V/Q/A/Z path into polylines. */
export function flatten(d) {
  const tokens = d.match(/[MLHVQAZ]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi);
  const lines = [];
  let line = [];
  let x = 0, y = 0, command = '', index = 0;
  const number = () => Number(tokens[index++]);
  const to = (nx, ny) => { line.push([nx, ny]); x = nx; y = ny; };
  while (index < tokens.length) {
    if (/^[A-Z]$/i.test(tokens[index])) command = tokens[index++].toUpperCase();
    if (command === 'M') {
      if (line.length) lines.push({ points: line, closed: false });
      line = [];
      to(number(), number());
      command = 'L';
    } else if (command === 'L') to(number(), number());
    else if (command === 'H') to(number(), y);
    else if (command === 'V') to(x, number());
    else if (command === 'Q') {
      const cx = number(), cy = number(), ex = number(), ey = number(), sx = x, sy = y;
      for (let step = 1; step <= 16; step++) {
        const t = step / 16, u = 1 - t;
        to(u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sy + 2 * u * t * cy + t * t * ey);
      }
    } else if (command === 'A') {
      let rx = number(), ry = number();
      const tilt = number() * Math.PI / 180, large = number(), sweep = number(), ex = number(), ey = number();
      // The SVG endpoint-to-centre conversion, in the ellipse's own axes.
      const cos = Math.cos(tilt), sin = Math.sin(tilt);
      const mx = (cos * (x - ex) + sin * (y - ey)) / 2, my = (cos * (y - ey) - sin * (x - ex)) / 2;
      const grow = Math.sqrt(Math.max(1, (mx / rx) ** 2 + (my / ry) ** 2));
      rx *= grow; ry *= grow;
      const u = mx / rx, v = my / ry;
      const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, 1 / (u * u + v * v) - 1));
      const cu = factor * v, cv = -factor * u;
      const cx = (x + ex) / 2 + cos * rx * cu - sin * ry * cv, cy = (y + ey) / 2 + sin * rx * cu + cos * ry * cv;
      const start = Math.atan2(v - cv, u - cu);
      let span = Math.atan2(-v - cv, -u - cu) - start;
      if (sweep && span < 0) span += 2 * Math.PI;
      if (!sweep && span > 0) span -= 2 * Math.PI;
      const steps = Math.max(8, Math.ceil(Math.abs(span) / (Math.PI / 96)));
      for (let step = 1; step < steps; step++) {
        const angle = start + span * step / steps, ax = rx * Math.cos(angle), ay = ry * Math.sin(angle);
        to(cx + cos * ax - sin * ay, cy + sin * ax + cos * ay);
      }
      to(ex, ey);
    } else if (command === 'Z') {
      lines.push({ points: line, closed: true });
      line = [];
    } else throw new Error('Unsupported path command ' + command);
  }
  if (line.length) lines.push({ points: line, closed: false });
  return lines;
}

function segments(lines) {
  const result = [];
  for (const { points, closed } of lines) {
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) result.push([...points[i], ...points[(i + 1) % points.length]]);
  }
  return result;
}


function shape(layer) {
  const { scale = 1, shift = 0 } = layer;
  const edges = segments(flatten(layer.d)).map(edge => edge.map(value => value * scale + shift));
  const half = (layer.stroke ?? 0) * scale / 2;
  const pad = half + 2;
  const xs = edges.flatMap(edge => [edge[0], edge[2]]), ys = edges.flatMap(edge => [edge[1], edge[3]]);
  const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  const vectors = edges.map(([ax, ay, bx, by]) => [ax, ay, bx - ax, by - ay, (bx - ax) ** 2 + (by - ay) ** 2 || 1]);
  return {
    color: rgb(layer.color),
    /** Coverage of a pixel centred at (px, py) whose side is `unit` view-box units. */
    coverage(px, py, unit) {
      if (px < box[0] || py < box[1] || px > box[2] || py > box[3]) return 0;
      let nearest = Infinity;
      for (const [ax, ay, dx, dy, length] of vectors) {
        let t = ((px - ax) * dx + (py - ay) * dy) / length;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - ax - t * dx, ey = py - ay - t * dy, squared = ex * ex + ey * ey;
        if (squared < nearest) nearest = squared;
      }
      const distance = Math.sqrt(nearest);
      if (layer.stroke) return Math.max(0, Math.min(1, .5 + (half - distance) / unit));
      let winding = 0;
      for (const [ax, ay, bx, by] of edges) {
        const side = (bx - ax) * (py - ay) - (px - ax) * (by - ay);
        if (ay <= py) { if (by > py && side > 0) winding++; }
        else if (by <= py && side < 0) winding--;
      }
      return Math.max(0, Math.min(1, winding ? .5 + distance / unit : .5 - distance / unit));
    },
  };
}

const shapes = Object.fromEntries(Object.entries(orbitLayers).map(([name, layers]) => [name, layers.map(shape)]));

/**
 * Straight-alpha RGBA pixels for one icon size. Larger sizes leave a margin round the tile, like other Windows app icons
 * on the taskbar, and small ones get an edge that shows on a dark taskbar. With `square`, the tile color fills the whole
 * picture, which then shows that many units across.
 */
export function iconPixels(size, { square = 0, margin = !square && size > 24 } = {}) {
  const tileSize = square ? size * 72 / square : margin ? size * 7 / 8 : size;
  const offset = (size - tileSize) / 2;
  const unit = 72 / tileSize;
  const [tile, ...mark] = shapes[drawingFor(size)];
  const edge = size <= 32 ? [shape({ d: plate(unit / 2), color: iconEdge, stroke: unit })] : [];
  const layers = square ? [{ color: tile.color, coverage: () => 1 }, ...mark] : [tile, ...edge, ...mark];
  const pixels = Buffer.alloc(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const px = 18 + (column + .5 - offset) * unit, py = 18 + (row + .5 - offset) * unit;
      let r = 0, g = 0, b = 0, a = 0;
      for (const layer of layers) {
        const alpha = layer.coverage(px, py, unit);
        if (!alpha) continue;
        const [lr, lg, lb] = layer.color;
        r = lr * alpha + r * (1 - alpha);
        g = lg * alpha + g * (1 - alpha);
        b = lb * alpha + b * (1 - alpha);
        a = alpha + a * (1 - alpha);
      }
      const at = (row * size + column) * 4;
      if (a > 0) {
        pixels[at] = Math.round(r / a);
        pixels[at + 1] = Math.round(g / a);
        pixels[at + 2] = Math.round(b / a);
      }
      pixels[at + 3] = Math.round(a * 255);
    }
  }
  return pixels;
}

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

export function iconPng(size, options) {
  const pixels = iconPixels(size, options);
  const stride = 1 + size * 4;
  const rows = Buffer.alloc(size * stride);
  for (let row = 0; row < size; row++) pixels.copy(rows, row * stride + 1, row * size * 4, (row + 1) * size * 4);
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

/** The macOS icon family. Each entry's type code fixes its pixel size; ic11 to ic14 are the Retina versions. */
export const macImages = [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]];

export function orbitIcns() {
  const drawn = new Map();
  const entries = macImages.map(([type, size]) => {
    if (!drawn.has(size)) drawn.set(size, iconPng(size));
    const image = drawn.get(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(image.length + 8, 4);
    return Buffer.concat([header, image]);
  });
  const body = Buffer.concat(entries);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

/** An ICO file with one image per size. */
export function orbitIcon(sizes = icoSizes, options) {
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const images = sizes.map(size => iconPng(size, options));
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
