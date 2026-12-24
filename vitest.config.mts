import { defineConfig } from 'vitest/config';

const include = ['test/**/*.test.{ts,tsx,mjs}'];

// These Windows fixtures all invoke the .NET compiler (two via PowerShell Add-Type), or start and end real agent programs.
// Don't make them wait on one another's compiler and process startup inside a timed test.
const native = ['drive-screen', 'sandbox', 'fleet-steps', 'fleet-lead-service', 'fleet-runtime', 'fleet-environment', 'fleet-ssh', 'fleet-run-access', 'fleet-key-guard', 'fleet-agents', 'fleet-agent-requests', 'fleet-claude', 'fleet-codex'].map(name => ({ name, file: `test/${name}.test.ts` }));
export const windowsProjects = [
  { test: { name: 'standard', include, exclude: native.map(({ file }) => file), sequence: { groupOrder: 0 } } },
  ...native.map(({ name, file }, index) => ({
    test: { name, include: [file], sequence: { groupOrder: index + 1 } },
  })),
];

export default defineConfig({
  test: process.platform === 'win32' ? { projects: windowsProjects } : { include },
});
