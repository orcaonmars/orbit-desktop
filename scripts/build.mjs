import { build } from 'vite';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { orbitIcon } from './icon.mjs';
import { officeParts } from './office-parts.mjs';
import { checkLocaleStartup, inlineEnglishMessages } from './locale-build.mjs';

const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
await build({ configFile: false, base: './', plugins: [inlineEnglishMessages(), checkLocaleStartup()], build: {
  outDir: 'dist/ui', assetsInlineLimit: 0,

} });
await import('./check-bundle.mjs');
await mkdir('.cache/build', { recursive: true });
const icon = orbitIcon();
await Promise.all([writeFile('.cache/build/orbit.ico', icon), writeFile('dist/ui/orbit.ico', icon)]);
for (const [name, entry] of [['main', 'src/main/index.ts'], ['preload', 'src/preload.ts'],
  ['history-reader', 'src/main/history-file-worker.ts']]) {
  await build({
    configFile: false,
    // Minified to shrink the installer. No keepNames: its helper would break functions sent to the renderer as source.
    build: {
      outDir: 'dist/' + name,
      lib: { entry: resolve(entry), formats: ['cjs'], fileName: () => 'index.cjs' },
      rollupOptions: { external },
      minify: 'esbuild',
      target: 'node24'
    }
  });
}
// Mermaid, Vega-Lite, documents, and the libraries a visual can use. Each is one plain script that the app puts into a sandboxed page when a drawing needs it.
// The script sits inside a page, so text that would end or hide its own tag is written with an escape. It only occurs in strings.
const insidePage = { name: 'orbit-inside-page', enforce: 'post', generateBundle(_options, bundle) {
  for (const item of Object.values(bundle)) if (item.type === 'chunk') item.code = item.code.replaceAll('<!--', '<\\!--').replaceAll('</script', '<\\/script');
} };
// Every browser that shows these pages reads WOFF2, so KaTeX's older font files stay out of them.
const newestFonts = { name: 'orbit-newest-fonts', enforce: 'pre', transform: (code, id) => id.includes('katex.min.css')
  ? code.replace(/,url\([^)]*\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '') : undefined };
for (const [name, entry] of [['diagram', 'src/diagram/render.ts'], ['chart', 'src/diagram/chart.ts'], ['document', 'src/docgen/page.ts'], ['office', 'src/office/page.ts'],
  ['visual/frame', 'src/visual/frame.ts'], ['visual/chart', 'src/visual/chart.ts'], ['visual/three', 'src/visual/three.ts'], ['visual/katex', 'src/visual/katex.ts']]) {
  await build({ configFile: false, publicDir: false, plugins: [newestFonts, officeParts, insidePage], ...(name === 'office' && { define: { global: 'globalThis' } }), build: {
    assetsInlineLimit: 1_000_000,
    outDir: 'dist/' + name,
    lib: { entry: resolve(entry), formats: ['iife'], name: 'orbitDrawing', fileName: () => 'index.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
    minify: 'esbuild',
    target: 'chrome140'
  } });
}
await import('./build-drive.mjs');
