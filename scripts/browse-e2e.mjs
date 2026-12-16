// Builds the browser's end-to-end test and runs it in Electron. The test site is served from memory, so nothing reaches the network.
// ORBIT_ELECTRON can name another Electron binary, for running the test outside Windows.
import { execFileSync, spawn } from 'node:child_process';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { build } from 'vite';

const out = resolve('.cache', 'browse-e2e');
const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
await build({ configFile: false, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, target: 'node24',
  lib: { entry: resolve('test/e2e/browse-app.ts'), formats: ['cjs'], fileName: () => 'index.cjs' }, rollupOptions: { external } } });
await build({ configFile: false, logLevel: 'warn', base: './', root: resolve('test/e2e'),
  build: { outDir: join(out, 'review'), emptyOutDir: true, rollupOptions: { input: resolve('test/e2e/browser-review.html') } } });
const electron = process.env.ORBIT_ELECTRON
  || join(execFileSync(process.execPath, ['scripts/run-electron.mjs', '--prepare'], { encoding: 'utf8' }).trim(), 'electron.exe');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// Chromium refuses to start its sandbox as root, which only happens in Linux containers.
const root = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : [];
const headless = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY ? ['--ozone-platform=headless'] : [];
const child = spawn(electron, [join(out, 'index.cjs'), ...root, ...headless, '--site=' + resolve('test/e2e/rental-site'), '--user-data-dir=' + join(out, 'profile')],
  { env, stdio: 'inherit', windowsHide: true });
const timer = setTimeout(() => child.kill(), 180_000);
const [code] = await once(child, 'exit');
clearTimeout(timer);
if (code !== 0) {
  process.stderr.write('The browser end-to-end test failed.\n');
  process.exit(1);
}
