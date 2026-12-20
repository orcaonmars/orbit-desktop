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
    // Minified to shrink the installer; names are kept so error kinds and stack traces stay readable.
    esbuild: { keepNames: true },
    build: {
      outDir: 'dist/' + name,
      lib: { entry: resolve(entry), formats: ['cjs'], fileName: () => 'index.cjs' },
      rollupOptions: { external },
      minify: 'esbuild',
      target: 'node24'
    }
  });
}
await import('./build-drive.mjs');
