import { build } from 'vite';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { orbitIcon } from './icon.mjs';

const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
await build({ configFile: false, base: './', build: { outDir: 'dist/ui', assetsInlineLimit: 0 } });
await import('./check-bundle.mjs');
await mkdir('.cache/build', { recursive: true });
const icon = orbitIcon();
await Promise.all([writeFile('.cache/build/orbit.ico', icon), writeFile('dist/ui/orbit.ico', icon)]);
for (const [name, entry] of [['main', 'src/main/index.ts'], ['preload', 'src/preload.ts']]) {
  await build({
    configFile: false,
    build: {
      outDir: 'dist/' + name,
      lib: { entry: resolve(entry), formats: ['cjs'], fileName: () => 'index.cjs' },
      rollupOptions: { external },
      minify: false,
      target: 'node24'
    }
  });
}
