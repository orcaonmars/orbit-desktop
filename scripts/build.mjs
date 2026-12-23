import { build } from 'vite';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { orbitIcon } from './icon.mjs';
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
// Mermaid, for diagrams in Canvas. One plain script that the app puts into the sandboxed page when a diagram opens.
await build({ configFile: false, publicDir: false, build: {
  outDir: 'dist/diagram',
  lib: { entry: resolve('src/diagram/render.ts'), formats: ['iife'], name: 'orbitDiagram', fileName: () => 'index.js' },
  rollupOptions: { output: { inlineDynamicImports: true } },
  minify: 'esbuild',
  target: 'chrome140'
} });
await import('./build-drive.mjs');
