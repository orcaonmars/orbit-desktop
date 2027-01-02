import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flatten, iconColors, iconPng, orbitIcon, orbitLayers, plate } from './icon.mjs';

// Every committed icon of both repositories, made from docs/brand/source. The Windows and macOS icons are made by the build.
//   node scripts/build-icons.mjs                          docs/site here
//   node scripts/build-icons.mjs --android ../Orbit       docs/site and the launcher, splash and notification icons there

const { app, micro } = orbitLayers;
const color = name => '#' + iconColors[name];
const short = value => String(Number(value.toFixed(2)));

/** A closed path round a stroked open arc with round ends, for icons that can only be filled. */
export function outline({ d, stroke }) {
  const half = stroke / 2, line = flatten(d)[0].points, last = line.length - 1;
  // The direction of each piece, then of each point: between its two pieces, or turned on by half a step at the ends.
  const pieces = line.slice(1).map(([x, y], index) => Math.atan2(y - line[index][1], x - line[index][0]));
  const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from)) / 2;
  const side = line.map(([x, y], index) => {
    const angle = index === 0 ? pieces[0] - turn(pieces[0], pieces[1])
      : index === last ? pieces[last - 1] + turn(pieces[last - 2], pieces[last - 1])
      : pieces[index - 1] + turn(pieces[index - 1], pieces[index]);
    return [x, y, Math.sin(angle) * half, -Math.cos(angle) * half];
  });
  // Every second point is close enough: the line stays within a hundredth of a unit.
  const kept = side.filter((_, index) => index % 2 === 0 || index === last);
  const point = ([x, y, nx, ny], way) => short(x + nx * way) + ' ' + short(y + ny * way);
  const there = kept.map(item => point(item, 1)), back = kept.map(item => point(item, -1)).reverse();
  // A little less than half the width. Paths then grow it to exactly half the distance, whatever the rounding did.
  const end = `A${short(half - .02)} ${short(half - .02)} 0 0 1 `;
  return `M${there.join('L')}${end}${back.join('L')}${end}${there[0]}Z`;
}

/** The dot as Android vectors draw it, and as BrandMarkTest expects it. */
function dotPath(svg) {
  const [x, y, r] = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/.exec(svg).slice(1).map(Number);
  return { x, y, d: `M${x} ${short(y - r)}A${r} ${r} 0 0 1 ${x} ${short(y + r)}A${r} ${r} 0 0 1 ${x} ${short(y - r)}Z` };
}

const manifest = JSON.stringify({
  name: 'Pagoda', short_name: 'Pagoda', start_url: '../index.html', display: 'browser',
  background_color: color('tile'), theme_color: color('tile'),
  icons: [
    { src: 'icon.svg', type: 'image/svg+xml', sizes: 'any' },
    { src: 'icon-192.png', type: 'image/png', sizes: '192x192' },
    { src: 'icon-512.png', type: 'image/png', sizes: '512x512' },
    { src: 'icon-mask.png', type: 'image/png', sizes: '512x512', purpose: 'maskable' },
  ],
}, null, 2) + '\n';

/** The files in docs/site, the same in both repositories. */
export function webIcons() {
  const [, line, dot] = app;
  return {
    'icon.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" fill="none">
  <path d="${plate()}" fill="${color('tile')}"/>
  <path d="${line.d}" stroke="${color('mark')}" stroke-width="${line.stroke}" stroke-linecap="round"/>
  <path d="${dot.d}" fill="${color('dot')}"/>
</svg>
`,
    'favicon.ico': orbitIcon([16, 32], { margin: false }),
    // Phones round the corners themselves.
    'apple-touch-icon.png': iconPng(180, { square: 72 }),
    'icon-192.png': iconPng(192, { margin: false }),
    'icon-512.png': iconPng(512, { margin: false }),
    // A mask may cut off everything outside the middle 80%.
    'icon-mask.png': iconPng(512, { square: 84 }),
    'manifest.webmanifest': manifest,
  };
}

const vector = (comment, width, viewport, body) => `<?xml version="1.0" encoding="utf-8"?>
<!-- ${comment}
     Made by scripts/build-icons.mjs in the desktop repository from docs/brand/source. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${width}dp"
    android:height="${width}dp"
    android:viewportWidth="${viewport}"
    android:viewportHeight="${viewport}">
${body}
</vector>
`;
const filled = (d, fill) => `    <path
        android:pathData="${d}"
        android:fillColor="${fill}" />`;
const stroked = ({ d, stroke }, colour) => `    <path
        android:pathData="${d}"
        android:strokeWidth="${stroke}"
        android:strokeLineCap="round"
        android:fillColor="#00000000"
        android:strokeColor="${colour}" />`;
const inGroup = (name, { x, y, d }, fill) => `    <group
        android:name="${name}"
        android:pivotX="${x}"
        android:pivotY="${y}">
${filled(d, fill).replace(/^/gm, '    ')}
    </group>`;

export async function androidIcons() {
  const read = name => readFile(new URL(`../docs/brand/source/${name}.svg`, import.meta.url), 'utf8');
  const dot = dotPath(await read('app')), small = dotPath(await read('micro'));
  const white = '#FFFFFFFF', line = app[1];
  const splash = (theme, paint) => vector(`Splash mark on ${theme}. The dot is its own group, so the splash animation can let it grow into place.`,
    108, 108, stroked(line, paint) + '\n' + inGroup('dot', dot, paint + '_dot'));
  const icon = iconPng(512, { square: 72 });
  return {
    'app/src/main/res/drawable/ic_launcher_foreground.xml': vector('The Pagoda mark. Everything stays within radius 32.3 of the middle, inside the 66dp safe zone.',
      108, 108, stroked(line, '@color/orbit_mark') + '\n' + filled(dot.d, '@color/orbit_mark_dot')),
    'app/src/main/res/drawable/ic_launcher_monochrome.xml': vector('The mark as filled shapes in one color, which the system tints for a themed icon.',
      108, 108, filled(outline(line), white) + '\n' + filled(dot.d, white)),
    'app/src/main/res/drawable/ic_orbit_glyph.xml': vector('The mark for small sizes, which the system tints: the Quick Settings tile and every notification.',
      24, 16, stroked(micro[1], white) + '\n' + filled(small.d, white)),
    'app/src/main/res/drawable/ic_splash_mark_art.xml': splash('Night', '@color/orbit_mark'),
    'app/src/main/res/drawable/ic_splash_mark_paper_art.xml': splash('Paper', '@color/orbit_mark_paper'),
    'fastlane/metadata/android/en-US/images/icon.png': icon,
    'fastlane/metadata/android/zh-CN/images/icon.png': icon,
  };
}

async function write(root, files) {
  for (const [name, data] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), data);
  }
  console.log(`${Object.keys(files).length} files in ${root}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--android');
  if (at > 0 && !process.argv[at + 1]) throw new Error('Give the folder of the Android repository after --android.');
  const root = at > 0 ? resolve(process.argv[at + 1]) : fileURLToPath(new URL('..', import.meta.url));
  await write(join(root, 'docs/site'), webIcons());
  if (at > 0) await write(root, await androidIcons());
}
