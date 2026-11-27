import { mkdtemp, mkdir, writeFile, rm, symlink, link } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Workspace, relativeWorkspacePath } from '../src/main/workspace';
import { parseTool, toolNames } from '../src/main/tools';

let temp: string | undefined;
async function make() {
  const fixtures = path.resolve('.cache', 'tests');
  await mkdir(fixtures, { recursive: true });
  temp = await mkdtemp(path.join(fixtures, 'orbit-fixture-'));
  const root = path.join(temp, 'project');
  await mkdir(root);
  return { root, outer: temp, scope: await Workspace.open(root) };
}
afterEach(async () => { if (temp) await rm(temp, { recursive: true, force: true }); temp = undefined; });
it.each(['../outside', 'folder/../file', '\\\\server\\share\\file', '\\\\?\\C:\\outside', 'C:drive-relative', 'note.txt:stream', 'NUL.txt', '.ENV.local', 'folder/SIGNING-prod.properties', 'credentials.json', 'id_rsa.pub'])('rejects a guarded path %s', value => {
  expect(() => relativeWorkspacePath('C:\\Repos\\Orbit', value, path.win32)).toThrow();
});
it('handles Windows drive and case without accepting a sibling prefix', () => {
  expect(relativeWorkspacePath('C:\\Repos\\Orbit', 'c:\\repos\\ORBIT\\src\\test.ts', path.win32)).toBe('src\\test.ts');
  expect(() => relativeWorkspacePath('C:\\Repos\\Orbit', 'C:\\Repos\\Orbit-other\\text', path.win32)).toThrow();
  expect(() => relativeWorkspacePath('C:\\Repos\\Orbit', 'D:\\Elsewhere\\text', path.win32)).toThrow();
});
it('reads text with line bounds and ignores secrets, build folders and gitignore rules', async () => {
  const { root, scope } = await make();
  await mkdir(path.join(root, 'build'));
  await writeFile(path.join(root, 'build', 'item.js'), 'no');
  await writeFile(path.join(root, '.env'), 'dummy');
  await writeFile(path.join(root, '.gitignore'), 'hide.txt\n');
  await writeFile(path.join(root, 'hide.txt'), 'no');
  await writeFile(path.join(root, 'read.txt'), 'line 1\nOrbit example\nline 3');
  expect(await scope.lines('read.txt', 2, 2)).toBe('2: Orbit example');
  expect((await scope.list('.', 200, true)).map(entry => entry.path)).toEqual(['.gitignore', 'read.txt']);
  expect(await scope.search('orbit')).toBe('read.txt:2: Orbit example');
  await expect(scope.text('.env')).rejects.toThrow('secret');
});
it('rejects junctions and files shared through hard links', async () => {
  const { root, outer, scope } = await make();
  await mkdir(path.join(outer, 'elsewhere'));
  const outside = path.join(outer, 'elsewhere', 'plain.txt');
  await writeFile(outside, 'outside fixture');
  await symlink(path.join(outer, 'elsewhere'), path.join(root, 'junction'), 'junction');
  await link(outside, path.join(root, 'linked.txt'));
  await expect(scope.text('junction/plain.txt')).rejects.toThrow('junction');
  await expect(scope.text('linked.txt')).rejects.toThrow('regular workspace file');
  expect(await scope.list('.')).toEqual([]);
});
it('accepts a native read call and rejects writes and commands in Plan', () => {
  const allowed = toolNames('plan', 4);
  expect(parseTool('', [{ id: 'o1', name: 'read_file', arguments: '{"path":"notes.md","start":2}' }], allowed)).toEqual({
    name: 'read_file', params: { path: 'notes.md', start: 2 }, callId: 'o1',
  });
  for (const name of ['edit_file', 'run_command', 'no_such_tool']) expect(() =>
    parseTool('', [{ id: 'o2', name, arguments: '{}' }], allowed)).toThrow('unavailable tool');
});
it('accepts one fenced fallback and rejects malformed, duplicate or unknown fields', () => {
  const allowed = toolNames('plan', 2);
  const fence = '```orbit-tool\n{"name":"list_files","arguments":{}}\n```';
  expect(parseTool(fence, [], allowed)?.name).toBe('list_files');
  expect(() => parseTool(fence + '\n' + fence, [], allowed)).toThrow('one complete');
  expect(() => parseTool('```orbit-tool\nno\n```', [], allowed)).toThrow('malformed JSON');
  expect(() => parseTool(fence.replace('{}', '{"extra":true}'), [], allowed)).toThrow('unknown argument');
});
