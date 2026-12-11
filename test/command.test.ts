import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { reviewCommand, runApprovedCommand } from '../src/main/command';
import { Workspace } from '../src/main/workspace';

let directory: string | undefined;
async function fixture(text = 'alpha\nbeta\nthird\n') {
  const base = path.resolve('.cache', 'tests');
  await mkdir(base, { recursive: true });
  directory = await mkdtemp(path.join(base, 'orbit-command-'));
  await writeFile(path.join(directory, 'notes with space.txt'), text);
  return Workspace.open(directory);
}
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });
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
it('runs the fixed PowerShell reader and streams bounded output', async () => {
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
it('honors a stop before work and a timeout of a started process', async () => {
  const workspace = await fixture();
  const command = allowed('Get-ChildItem');
  const abort = new AbortController();
  abort.abort();
  expect((await runApprovedCommand(workspace, command, abort.signal, () => {})).state).toBe('stopped');
  expect((await runApprovedCommand(workspace, command, new AbortController().signal, () => {}, 1)).state).toBe('timed-out');
});
