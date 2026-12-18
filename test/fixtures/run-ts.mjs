// Runs one TypeScript file in a plain Node process, as vite-node did before Vitest 5 dropped it.
// Usage: node test/fixtures/run-ts.mjs <file.ts> [args...]
import { resolve } from 'node:path';
import { createServer, createServerModuleRunner } from 'vite';

const server = await createServer({ configFile: false, appType: 'custom', logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, ws: false } });
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });
try {
  await runner.import(resolve(process.argv[2]));
} finally {
  await runner.close();
  await server.close();
}
