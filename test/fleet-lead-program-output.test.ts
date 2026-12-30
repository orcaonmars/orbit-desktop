import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { claudeArgs, codexArgs } from '../src/main/fleet/agents';
import { runClaude } from '../src/main/fleet/claude';
import { runCodex } from '../src/main/fleet/codex';
import { invalidReport, runLeadProgram } from '../src/main/fleet/lead-program-run';
import { ProgramHandoffOutput } from '../src/main/fleet/program-output';

vi.mock('electron', () => ({ safeStorage: {} }));

// Each case includes one program's startup and complete Windows process-tree cleanup.
const nativeTransports = [
  { adapter: runClaude, fixture: 'claude-cli', args: claudeArgs },
  { adapter: runCodex, fixture: 'codex-cli', args: codexArgs },
];
const reportCases = nativeTransports.flatMap(transport => ['report-long', 'report-duplicate'].map(mode => ({ ...transport, mode })));
it.each(reportCases)('checks a terminal report over the native transport ($fixture, $mode)', async ({ adapter, fixture, args, mode }) => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'orbit-report-')));
  try {
    const task = { id: 'fixture-attempt', provider: 'agent', agent: { id: 'fake', name: 'Fixture' }, goal: 'Finish the fixture',
      group: { lead: true }, workspace, turns: [] } as unknown as FleetTask;
    const script = join(workspace, mode + '.mjs');
    const input = JSON.stringify([mode, join(workspace, 'log')]);
    await writeFile(script, 'process.argv.splice(2, 0, ...' + input + '); await import(' + JSON.stringify(pathToFileURL(resolve('test/fixtures', fixture + '.mjs')).href) + ');');
    const result = runLeadProgram(adapter, { task, signal: new AbortController().signal, alive: () => {}, version: 'test',
      command: { executable: process.execPath, args: [script, ...args] },
      hooks: { ask: async () => false, note: () => {}, latest: () => {}, guidance: () => undefined, onGuidance: () => async () => {} } });
    if (mode === 'report-long') await expect(result).resolves.toEqual({ text: 'Completed scoped work' });
    else await expect(result).resolves.toEqual({ text: '', problem: invalidReport() });
  } finally { await rm(workspace, { recursive: true, force: true, maxRetries: 5 }); }
}, 20_000);

it('discards a long non-report line without mistaking its suffix for a report', () => {
  const output = new ProgramHandoffOutput(), report = 'ORBIT_HANDOFF {"version":1,"taskId":"work","status":"done","summary":"done"}';
  output.append('a'.repeat(2_000_000));
  output.append(report);
  expect(output.result()).toBe('');
  output.append('\n');
  // A real line boundary restores the parser, not an artificial slice in the middle of a line.
  output.append(report);
  expect(output.result()).toBe(report);
});

it('keeps an earlier marker even after its full line has been discarded', () => {
  const output = new ProgramHandoffOutput();
  output.append('ORBIT_HA');
  output.append('NDOFF ' + 'x'.repeat(2_000_000) + '\r\n');
  output.append('progress\nORBIT_HANDOFF {"version":1,"taskId":"work","status":"done","summary":"done"}');
  expect(output.result()).toBe('');
});
