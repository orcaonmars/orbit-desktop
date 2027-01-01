import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { reviewCommand, runApprovedCommand } from '../src/main/command';
import { Workspace } from '../src/main/workspace';

let directory: string | undefined;
async function fixture(text = 'alpha\nbeta\nthird\n') {
  directory = await mkdtemp(path.join(tmpdir(), 'orbit-command-'));
  await writeFile(path.join(directory, 'notes with space.txt'), text);
  return Workspace.open(directory);
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  const old = directory;
  directory = undefined;
  // Windows, or a scanner, can hold a just-closed file for a while. The system clears its temporary folder, so that isn't a failure.
  if (old) await rm(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch((error: NodeJS.ErrnoException) => {
    if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code ?? '')) throw error;
  });
});
function allowed(value: string) {
  const command = reviewCommand(value).command;
  if (!command) throw new Error('Fixture command should be allowed.');
  return command;
}
it.each(['Remove-Item -Recurse temp', 'npm test', 'Get-Content -LiteralPath file | Write-Output', 'Get-Content -LiteralPath file;whoami', 'Set-ExecutionPolicy Unrestricted', 'Get-Content -LiteralPath file -TotalCount 3000', 'Get-FileHash -LiteralPath file -Algorithm MD5', "Select-String -Pattern 'x' -LiteralPath file"])('blocks unsupported syntax %s', value => {
  expect(reviewCommand(value).command).toBeUndefined();
  expect(reviewCommand(value).risk).toContain('Blocked');
});
it('parses apostrophes and treats quoted pattern punctuation as literal data', () => {
  expect(allowed("Select-String -SimpleMatch -LiteralPath 'it''s.txt' -Pattern 'abc | line'")).toEqual({
    operation: 'search', path: "it's.txt", pattern: 'abc | line',
  });
});
it('reads a workspace snapshot and streams bounded output', async () => {
  const workspace = await fixture();
  const seen: string[] = [];
  const result = await runApprovedCommand(workspace, allowed("Get-Content -LiteralPath 'notes with space.txt' -TotalCount 2"), new AbortController().signal, data => seen.push(data));
  expect(result.state).toBe('completed');
  expect(result.output.trim().split(/\r?\n/)).toEqual(['alpha', 'beta']);
  expect(seen.join('')).toBe(result.output);
  const capped = await runApprovedCommand(workspace, allowed("Get-Content -LiteralPath 'notes with space.txt'"), new AbortController().signal, () => {}, 30_000, 5);
  expect(capped).toEqual({ state: 'completed', output: 'alpha', truncated: true });
});
it('uses a scoped snapshot for hashing and rejects outside or secret paths', async () => {
  const workspace = await fixture('fixture bytes');
  const signal = new AbortController().signal;
  const result = await runApprovedCommand(workspace, allowed("Get-FileHash -LiteralPath 'notes with space.txt' -Algorithm SHA256"), signal, () => {});
  expect(result.output.trim()).toBe(createHash('sha256').update('fixture bytes').digest('hex'));
  for (const value of ['Get-Content -LiteralPath ../outside.txt', 'Get-Content -LiteralPath .env']) {
    await expect(runApprovedCommand(workspace, allowed(value), signal, () => {})).rejects.toThrow();
  }
});
it('returns case-insensitive literal matches with line numbers', async () => {
  const workspace = await fixture('one\ntwo.three\nTWOther\nTWO.THREE');
  const command = allowed("Select-String -LiteralPath 'notes with space.txt' -SimpleMatch -Pattern 'two.three'");
  const result = await runApprovedCommand(workspace, command, new AbortController().signal, () => {});
  expect(result.output.trim().split(/\r?\n/)).toEqual(['2: two.three', '4: TWO.THREE']);
});

it('omits sign-in records from the reader and directory listings', async () => {
  const workspace = await fixture();
  await writeFile(path.join(workspace.directory, 'auth.json'), '{}');
  const signal = new AbortController().signal;
  const list = await runApprovedCommand(workspace, allowed('Get-ChildItem'), signal, () => {});
  expect(list.output.trim()).toBe('file  notes with space.txt');
  await expect(workspace.resolve('auth.json')).rejects.toThrow(/secret/);
});

it('stops before work or between output chunks', async () => {
  const workspace = await fixture('a'.repeat(8192));
  const command = allowed("Get-Content -LiteralPath 'notes with space.txt'");
  const abort = new AbortController();
  const first = await runApprovedCommand(workspace, command, abort.signal, () => abort.abort());
  expect(first.state).toBe('stopped');
  expect(first.output.length).toBe(4096);
  expect((await runApprovedCommand(workspace, command, abort.signal, () => {})).state).toBe('stopped');
});

it.each(['timeout', 'stop'])('settles during a stalled read on %s and ignores late output', async mode => {
  const workspace = await fixture();
  const command = allowed('Get-ChildItem');
  const abort = new AbortController();
  let finish!: (value: Awaited<ReturnType<Workspace['list']>>) => void;
  vi.spyOn(workspace, 'list').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const output = vi.fn();
  // Only the command's own deadline. Faking everything also stops the file system's callbacks.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const run = runApprovedCommand(workspace, command, abort.signal, output, 1000);
  if (mode === 'stop') abort.abort(); else await vi.advanceTimersByTimeAsync(1000);
  expect((await run).state).toBe(mode === 'stop' ? 'stopped' : 'timed-out');
  finish([{ path: 'late.txt', kind: 'file' }]);
  await vi.runAllTimersAsync();
  expect(output).not.toHaveBeenCalled();
});
