// Runs test/e2e/document-app.ts in Electron, against the built dist folder. Nothing reaches the network.
// ORBIT_ELECTRON can name another Electron binary, for running the test outside Windows.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'vite';

const out = resolve('.cache', 'document-e2e');
const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
await build({ configFile: false, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, target: 'node24',
  lib: { entry: resolve('test/e2e/document-app.ts'), formats: ['cjs'], fileName: () => 'index.cjs' },
  rollupOptions: { external, output: { inlineDynamicImports: true } } } });
const electron = process.env.ORBIT_ELECTRON
  || join(execFileSync(process.execPath, ['scripts/run-electron.mjs', '--prepare'], { encoding: 'utf8' }).trim(), 'electron.exe');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const root = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : [];
const headless = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
const child = spawn(electron, [join(out, 'index.cjs'), ...root, ...headless, '--dist=' + resolve('dist'), '--out=' + join(out, 'files'),
  '--sample=' + resolve('test/fixtures/document-sample.md'),
  '--slides=' + resolve('test/fixtures/office-slides.json'), '--sheets=' + resolve('test/fixtures/office-sheets.json'), '--user-data-dir=' + join(out, 'profile')], { env, stdio: 'inherit', windowsHide: true });
const timer = setTimeout(() => child.kill(), 180_000);
const [code] = await once(child, 'exit');
clearTimeout(timer);
if (code !== 0) {
  process.stderr.write('The document end-to-end test failed.\n');
  process.exit(1);
}
