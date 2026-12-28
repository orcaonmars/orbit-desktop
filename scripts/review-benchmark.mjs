// Measures how many seeded bugs a reviewer model catches. See docs/REVIEW-BENCHMARK.md.
// Without --max-usd it only prints what a run would send and could cost.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), cache = resolve(root, '.cache/review-benchmark');
const args = process.argv.slice(2);
const languages = args[0] === '--languages';
if (languages) args.shift();
const page = resolve(root, languages ? 'docs/REVIEW-LANGUAGES.md' : 'docs/REVIEW-BENCHMARK.md');

try {
  await build({ root, configFile: false, logLevel: 'error', build: { outDir: resolve(cache, 'build'), emptyOutDir: true, target: 'node24', minify: false,
    lib: { entry: resolve(root, 'test/review-benchmark/benchmark.ts'), formats: ['es'], fileName: () => 'benchmark.mjs' },
    rollupOptions: { external: id => id.startsWith('node:') || builtinModules.includes(id) } } });
  const { plan, planText, readOptions, run, table, withTable, languageCases, rehearse, examples } =
    await import(pathToFileURL(resolve(cache, 'build/benchmark.mjs')).href);
  const cases = languages ? languageCases : undefined;
  if (args.includes('--fake') || args.includes('--examples')) {
    if (!languages || args.length !== 1) throw new Error('Use --languages --fake or --languages --examples alone.');
    if (args[0] === '--fake') console.log(await rehearse());
    else {
      for (const [file, source] of Object.entries(examples())) await writeFile(resolve(cache, file), source);
      console.log('Wrote cases.ts, cases.py and Cases.kt in .cache/review-benchmark.');
    }
  } else await benchmark(readOptions(args));

  async function benchmark(options) {
    if (options.table.length) {
      const files = await Promise.all(options.table.map(async file => JSON.parse(await readFile(file, 'utf8'))));
      await writeFile(page, withTable(await readFile(page, 'utf8'), table(files, cases)));
      console.log('Wrote the results to ' + page);
    } else {
      console.log(planText(plan(options.models, options.rounds, cases)));
      if (options.maxUsd === undefined) console.log('Nothing was sent. Add --max-usd with your budget to run it.');
      else {
        const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
        const app = git('rev-parse', '--short=10', 'HEAD') + (git('status', '--porcelain') ? ' with local changes' : '');
        const out = resolve(options.out ?? resolve(cache, new Date().toISOString().replace(/[:.]/g, '-') + '.json'));
        await mkdir(dirname(out), { recursive: true });
        const stop = new AbortController();
        process.once('SIGINT', () => stop.abort(new Error('Stopped.')));
        let count = 0;
        const results = await run(options.models, { rounds: options.rounds, maxUsd: options.maxUsd, app, cases, keys: process.env, signal: stop.signal,
          // The last whole file stays if writing the next one fails.
          saved: async value => { await writeFile(out + '.new', JSON.stringify(value, null, 1)); await rename(out + '.new', out); process.stdout.write('\r' + ++count + ' answers'); } });
        console.log(count ? '\nSaved in ' + out : 'The budget is too small for one request.');
        if (results.complete) console.log('\n' + table([results], cases));
        else {
          console.log('The run ended early, so it gets no table.');
          process.exitCode = 1;
        }
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
