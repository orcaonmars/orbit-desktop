import { deflateSync } from 'node:zlib';

// The Orbit app icon: an ivory orbit ring that reads as a speech bubble with a folded gold tail,
// and a flat amber dot in the opening. Geometry is in a 72-unit view box from (18, 18) to (90, 90),
// shared with the Android app's adaptive launcher icon.

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
/** At and below this size the icon drops the tail fold and uses a heavier ring for legibility. */
const smallSize = 32;

const tile = 'M35 18H73A17 17 0 0 1 90 35V73A17 17 0 0 1 73 90H35A17 17 0 0 1 18 73V35A17 17 0 0 1 35 18Z';
const tail = 'M33.35 67.62Q34.1 68.75 33.83 70.45L32.58 76.68Q32.28 78.04 33.63 77.66L40.15 75.8Q41.52 75.42 42.76 76.05L43.5 72.2L37 66.25Z';
const fold = 'M32.74 77.56Q32.97 77.85 33.63 77.66L40.15 75.8Q41.52 75.42 42.76 76.05L43.5 72.2L39 71.8Z';
const ring = 'M54 33.5A20.5 20.5 0 1 0 74.5 54';
const sun = radius => `M68.5 ${39.5 - radius}A${radius} ${radius} 0 0 1 68.5 ${39.5 + radius}A${radius} ${radius} 0 0 1 68.5 ${39.5 - radius}Z`;

const field = { kind: 'radial', from: '412B22', to: '120E13', cx: 81, cy: 18, r: 51 };
const tailPaint = { kind: 'linear', from: 'FFEABF', to: 'FFB95E', x1: 0, y1: 68, x2: 0, y2: 79 };
const foldPaint = { kind: 'linear', from: 'B6622C', to: 'FFC581', x1: 41, y1: 72, x2: 36, y2: 77 };
const ringPaint = { kind: 'linear', from: 'FFF7E6', to: 'FFD392', x1: 0, y1: 45, x2: 0, y2: 79 };
/** One flat color, the same as Android's `orbit_mark_dot`. */
const sunPaint = { kind: 'linear', from: 'FFAC30', to: 'FFAC30', x1: 64.5, y1: 34.5, x2: 70.5, y2: 44.5 };

/** Drawing layers, back to front. A layer with a stroke width is an open round-capped line. */
export const orbitLayers = {
  large: [
    { d: tile, paint: field }, { d: tail, paint: tailPaint }, { d: fold, paint: foldPaint },
    { d: ring, paint: ringPaint, stroke: 8.5 }, { d: sun(5.85), paint: sunPaint },
  ],
  small: [
    { d: tile, paint: field }, { d: tail, paint: ringPaint },
    { d: ring, paint: ringPaint, stroke: 9 }, { d: sun(5.5), paint: sunPaint },
  ],
};

function rgb(hex) {
  return [0, 2, 4].map(start => parseInt(hex.slice(start, start + 2), 16));
}

/** Flatten an absolute M/L/H/V/Q/A/Z path into polylines. Arcs must be circular and unrotated. */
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
      const r = number(); number(); number();
      const large = number(), sweep = number(), ex = number(), ey = number();
      // The SVG endpoint-to-centre conversion, simplified for a circle with no rotation.
      const mx = (x - ex) / 2, my = (y - ey) / 2;
      const radius = Math.max(r, Math.hypot(mx, my));
      const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, radius * radius / (mx * mx + my * my) - 1));
      const cx = (x + ex) / 2 + factor * my, cy = (y + ey) / 2 - factor * mx;
      const start = Math.atan2(y - cy, x - cx);
      let span = Math.atan2(ey - cy, ex - cx) - start;
      if (sweep && span < 0) span += 2 * Math.PI;
      if (!sweep && span > 0) span -= 2 * Math.PI;
      const steps = Math.max(8, Math.ceil(Math.abs(span) / (Math.PI / 48)));
      for (let step = 1; step < steps; step++) {
        const angle = start + span * step / steps;
        to(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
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
  const edges = segments(flatten(layer.d));
  const pad = (layer.stroke ?? 0) / 2 + 2;
  const xs = edges.flatMap(edge => [edge[0], edge[2]]), ys = edges.flatMap(edge => [edge[1], edge[3]]);
  const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  const vectors = edges.map(([ax, ay, bx, by]) => [ax, ay, bx - ax, by - ay, (bx - ax) ** 2 + (by - ay) ** 2 || 1]);
  const paint = layer.paint;
  const from = rgb(paint.from), to = rgb(paint.to);
  return {
    color(px, py) {
      let t;
      if (paint.kind === 'radial') t = Math.hypot(px - paint.cx, py - paint.cy) / paint.r;
      else {
        const dx = paint.x2 - paint.x1, dy = paint.y2 - paint.y1;
        t = ((px - paint.x1) * dx + (py - paint.y1) * dy) / (dx * dx + dy * dy);
      }
      t = Math.max(0, Math.min(1, t));
      return from.map((channel, i) => channel + (to[i] - channel) * t);
    },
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
      if (layer.stroke) return Math.max(0, Math.min(1, .5 + (layer.stroke / 2 - distance) / unit));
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

const shapes = { large: orbitLayers.large.map(shape), small: orbitLayers.small.map(shape) };

/** Straight-alpha RGBA pixels for one icon size. */
export function iconPixels(size) {
  const layers = size <= smallSize ? shapes.small : shapes.large;
  // Larger sizes leave a margin around the tile, like other Windows app icons on the taskbar.
  const tileSize = size <= 24 ? size : size * 7 / 8;
  const offset = (size - tileSize) / 2;
  const unit = 72 / tileSize;
  const pixels = Buffer.alloc(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const px = 18 + (column + .5 - offset) * unit, py = 18 + (row + .5 - offset) * unit;
      let r = 0, g = 0, b = 0, a = 0;
      for (const layer of layers) {
        const alpha = layer.coverage(px, py, unit);
        if (!alpha) continue;
        const [lr, lg, lb] = layer.color(px, py);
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

export function iconPng(size) {
  const pixels = iconPixels(size);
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
