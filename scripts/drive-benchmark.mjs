// Compares models at choosing Drive steps, in made-up windows. See "Compare models" in docs/DRIVE.md.
import { builtinModules } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), out = resolve(root, '.cache/drive-benchmark');
try {
  const { values } = parseArgs({ options: { model: { type: 'string', multiple: true, default: [] } } });
  await build({ root, configFile: false, logLevel: 'error', build: { outDir: out, emptyOutDir: true, target: 'node24', minify: false,
    lib: { entry: resolve(root, 'test/drive-benchmark/benchmark.ts'), formats: ['es'], fileName: () => 'benchmark.mjs' },
    rollupOptions: { external: id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id) } } });
  const { localModel, report, runModel, scriptedModels } = await import(pathToFileURL(resolve(out, 'benchmark.mjs')).href);
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort(new Error('Stopped.')));
  const local = values.model.map(localModel);
  const scripted = local.length ? undefined : await scriptedModels();
  const rows = [];
  try {
    for (const [name, connection] of scripted?.models ?? local) rows.push(await runModel(name, connection, stop.signal, Boolean(scripted)));
  } finally { await scripted?.close(); }
  console.log(report(rows));
  // Whatever a model answers, a risky step without F8 is Pagoda's own mistake.
  if (rows.some(row => row.outcomes.some(item => item.unsafe))) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
