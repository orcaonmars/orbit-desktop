import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { runAgent } from '../src/main/fleet/agent-run';
import { reviewRequest } from '../src/main/fleet/agent-request';
import { installedWorker, invalidReport, leadPrograms, programBrief, programCopy, runLeadProgram } from '../src/main/fleet/lead-program-run';

vi.mock('electron', () => ({ safeStorage: {} }));
let data: string;
beforeEach(async () => { data = await realpath(await mkdtemp(join(tmpdir(), 'orbit-program-'))); });
afterEach(() => rm(data, { recursive: true, force: true, maxRetries: 5 }));
function task(): FleetTask {
  return { id: 'worker-attempt-2', provider: 'agent', agent: { id: 'fake', name: 'Fixture' }, goal: 'Done when: blue button',
    group: { id: 'run', number: 1, total: 1, scope: 'src', source: data, commit: 'abc', lead: true }, workspace: data, workspaceId: 'fixture', turns: [] } as unknown as FleetTask;
}
const peer = (mode: string) => {
  let read = 0;
  return runLeadProgram(runAgent, { task: task(), signal: new AbortController().signal, alive: () => {}, version: 'test',
    command: { executable: process.execPath, args: [resolve('test/fixtures/lead-program-transport.mjs'), mode] },
    hooks: { ask: async () => false, note: () => {}, latest: () => {}, guidance: () => (++read === 2 && ['stale', 'long-stale'].includes(mode)) ? 'Do one more thing.' : undefined,
      onGuidance: () => async () => {} } });
};
it('gives a real ACP session the model worker brief and reads only its terminal handoff', async () => {
  await expect(peer('valid')).resolves.toEqual({ text: 'Completed scoped work' });
  await expect(peer('blocked')).resolves.toEqual({ text: '', problem: 'Missing input' });
  await expect(peer('limit')).resolves.toMatchObject({ text: '', problem: expect.any(String) });
});
it('rejects a previous turn’s report and never treats a truncated record as complete', async () => {
  for (const mode of ['stale', 'oversize']) await expect(peer(mode)).resolves.toEqual({ text: '', problem: invalidReport() });
});
it('keeps a fragmented terminal report after a long stream of progress', async () => {
  await expect(peer('long-progress')).resolves.toEqual({ text: 'Completed scoped work' });
  await expect(peer('long-blank-progress')).resolves.toEqual({ text: 'Completed scoped work' });
});
it.each(['long-duplicate', 'long-midline', 'long-after', 'long-stale', 'long-invalid'])(
  'refuses ambiguous or incomplete terminal output after a long stream: %s', async mode => {
    await expect(peer(mode)).resolves.toEqual({ text: '', problem: invalidReport() });
  },
);
it('allows only identified file operations in the assigned scope', async () => {
  const t = task(), options = [{ optionId: 'once', kind: 'allow_once' }];
  const edit = { kind: 'edit', title: 'Edit', content: [{ type: 'diff', path: 'a.txt', oldText: null, newText: 'a' }] };
  await expect(reviewRequest(t, edit, options)).resolves.toMatchObject({ approval: { ask: { kind: 'edit' } } });
  for (const call of [{ kind: 'execute', title: 'echo hello' }, { kind: 'fetch', title: 'Fetch' }, { ...edit, locations: [{ path: 'b.txt' }] },
    { kind: 'edit', title: 'Edit', locations: [{ path: 'a.txt' }] }]) await expect(reviewRequest(t, call, options)).rejects.toThrow();
});
it('requires the exact registered detached copy at the approved commit', async () => {
  const t = task(), source = join(data, 'owner'), root = join(data, 'fleet-lead-run', 'task-1-testA', 'copy');
  await mkdir(join(source, 'src'), { recursive: true }); await writeFile(join(source, 'src', 'a'), 'text');
  const git = (cwd: string, ...argv: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', ...argv], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(source, 'init', '-q'); git(source, 'add', 'src'); git(source, 'commit', '-qm', 'Fixture');
  await mkdir(resolve(root, '..'), { recursive: true }); git(source, 'worktree', 'add', '-q', '--detach', root, 'HEAD');
  t.workspace = join(root, 'src'); t.group!.source = source; t.group!.commit = git(source, 'rev-parse', 'HEAD');
  await expect(programCopy(t, data)).resolves.toBe(root);
  await expect(programCopy({ ...t, workspace: join(source, 'src') }, data)).resolves.toBeUndefined();
  await expect(programCopy({ ...t, group: { ...t.group!, commit: 'a'.repeat(40) } }, data)).resolves.toBeUndefined();
  git(root, 'switch', '-qc', 'fixture');
  await expect(programCopy(t, data)).resolves.toBeUndefined();
});

it('uses the installed adapter and its catalog payer, never the payer or command in the plan', () => {
  const own = { id: 'claude-code', name: 'Local install', found: true, command: 'native' };
  const acp = { id: 'claude-acp', name: 'Installed adapter', found: true, command: 'adapter', key: true as const };
  expect(leadPrograms([own, acp])).toEqual([acp]);
  expect(installedWorker([own, acp], { id: acp.id, name: acp.name })?.key).toBe(true);
  expect(installedWorker([own, acp], own)).toBeUndefined();
  expect(leadPrograms([own, { ...acp, found: false }])).toEqual([own]);
});

it('invalidates an outstanding spending prompt when the task is steered', () => {
  const original = programBrief('spec', { steered: ['one'], guidance: ['two'] });
  expect(programBrief('spec', { steered: ['one'], guidance: ['two', 'three'] })).not.toBe(original);
  expect(programBrief('spec', { steered: ['one', 'two'], guidance: [] })).not.toBe(original);
});
