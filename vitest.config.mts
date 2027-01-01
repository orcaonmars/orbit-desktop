import { defineConfig } from 'vitest/config';

const include = ['test/**/*.test.{ts,tsx,mjs}'];

// These Windows fixtures invoke the .NET compiler or start and end real agent programs.
// The Git fixtures also create repositories and worker copies during timed tests. Let each
// finish before the next starts so a busy PC isn't starting several sets of processes at once.
const native = [
  'drive-screen', 'sandbox', 'fleet-steps', 'fleet-lead-service', 'fleet-runtime', 'fleet-environment', 'fleet-ssh',
  'fleet-run-access', 'fleet-key-guard', 'fleet-agents', 'fleet-agent-requests', 'fleet-claude', 'fleet-codex',
  'fleet-goal-hidden', 'fleet-goal-merge', 'fleet-goal-planner', 'fleet-goal-review', 'fleet-lead-candidate-restart',
].map(name => ({ name, file: `test/${name}.test.ts` }));
// Setup steps make real repositories and start real programs. On a busy PC that can take longer than the usual 10 seconds.
const hookTimeout = 60_000;
// The same goes for the tests themselves. This only decides when to give up on one: a test that passes ends as soon as before.
const limits = { hookTimeout, testTimeout: 60_000, setupFiles: ['test/fixtures/patient-waits.ts'] };
export const windowsProjects = [
  { test: { name: 'standard', ...limits, include, exclude: native.map(({ file }) => file), sequence: { groupOrder: 0 } } },
  ...native.map(({ name, file }, index) => ({
    test: { name, ...limits, include: [file], sequence: { groupOrder: index + 1 } },
  })),
];

export default defineConfig({
  test: process.platform === 'win32' ? { projects: windowsProjects } : { ...limits, include },
});
