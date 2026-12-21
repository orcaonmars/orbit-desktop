// Separate unpackaged CI bundles. The installer and regular renderer never read .cache.
import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { cp, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

/** Only explicit recovery pairs may share durable proof state. */
export async function allocateLeadProofRuns(allocate) {
  const normal = await allocate();
  const invalid = await allocate();
  const pass = await allocate();
  const held = await allocate();
  const crash = await allocate();
  const candidate = await allocate();
  const interruptedResolution = await allocate();
  const finalReviewReload = await allocate();
  assert.equal(new Set([normal, invalid, pass, held, crash, candidate, interruptedResolution, finalReviewReload]).size, 8);
  return [
    { stage: 'fleet-lead-normal-denied', profile: normal, seed: true },
    { stage: 'fleet-lead-invalid-stage', profile: invalid, seed: false, deniedExit: 73 },
    { stage: 'fleet-lead-pass', profile: pass, seed: true },
    { stage: 'fleet-lead-held', profile: held, seed: true },
    { stage: 'fleet-lead-crash', profile: crash, seed: true },
    { stage: 'fleet-lead-reopen', profile: crash, seed: false },
    { stage: 'fleet-lead-candidate', profile: candidate, seed: true },
    { stage: 'fleet-lead-candidate', profile: candidate, seed: false, reopenResolution: true },
    { stage: 'fleet-lead-candidate', profile: interruptedResolution, seed: true, interruptResolution: true },
    { stage: 'fleet-lead-candidate', profile: interruptedResolution, seed: false, reopenInterruptedResolution: true },
    { stage: 'fleet-lead-candidate', profile: finalReviewReload, seed: true, reloadFinalReview: true },
  ];
}

export async function buildFleetLeadNativeProof() {
  const marker = resolve('src/fleet-lead-native-proof.ts');
  for (const dir of ['dist/main', 'dist/preload']) {
    for (const file of await readdir(dir)) {
      if (!/\.(?:js|cjs)$/.test(file)) continue;
      const content = await readFile(resolve(dir, file), 'utf8');
      assert.doesNotMatch(content, /orbitLeadNativeProof|leadNativeProof(?:Check|Start|Status|ApproveCandidate|CheckConflict|ApproveResolution|CheckFinalReview|ConfirmFinalReview)|reviewed-snapshot|fleet-lead-native-proof\.json|fixture-output-rejected|fleet-lead-candidate|candidate-preparing|resolution-preparing|Reviewed fixture resolution|Rejected fixture output|lead-result\.txt|checkLeadProof|takeLeadProof|lead proof terms unavailable|jobMicros|taskMicros/,
        'The shipped app must not contain the proof IPC, storage or fake worker runtime');
    }
  }
  console.log('Regular app artifacts do not contain native Lead proof IPC, storage or workers.');
  const root = resolve('.cache', 'fleet-lead-native-proof');
  const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
  for (const [name, entry] of [['main', 'src/main/index.ts'], ['preload', 'src/preload.ts']]) {
    await build({
      configFile: false,
      plugins: [{ name: 'orbit-ci-lead-only', enforce: 'pre', transform(_code, id) {
        if (resolve(id) === marker) return 'export const fleetLeadNativeProof = true;';
      } }],
      build: { outDir: resolve(root, name), lib: { entry: resolve(entry), formats: ['cjs'], fileName: () => 'index.cjs' },
        rollupOptions: { external }, minify: 'esbuild', target: 'node24' },
    });
  }
  for (const sibling of ['ui', 'history-reader']) await cp(resolve('dist', sibling), resolve(root, sibling), { recursive: true });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildFleetLeadNativeProof();
