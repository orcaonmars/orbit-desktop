import { mkdtemp, mkdir, writeFile, rm, symlink, link } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Workspace, matchingLines, relativeWorkspacePath, searchRule } from '../src/main/workspace';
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
it.each(['../outside', 'folder/../file', '\\\\server\\share\\file', '\\\\?\\C:\\outside', 'C:drive-relative', 'note.txt:stream', 'NUL.txt', '.ENV.local', 'folder/SIGNING-prod.properties', 'credentials.json', 'id_rsa.pub', 'COM1', 'lpt1.txt', 'aux', 'C:\\Repos\\Orbit\\note.txt:stream', 'C:\\Repos\\Orbit\\.env', 'C:\\Repos\\Orbit\\src\\name. ', 'x'.repeat(4097)])('rejects a guarded path %s', value => {
  expect(() => relativeWorkspacePath('C:\\Repos\\Orbit', value, path.win32)).toThrow();
});
it('accepts a path of 4096 characters and a name that only starts like a device', () => {
  expect(relativeWorkspacePath('C:\\Repos\\Orbit', 'x'.repeat(4096), path.win32)).toHaveLength(4096);
  expect(relativeWorkspacePath('C:\\Repos\\Orbit', 'COM10.txt', path.win32)).toBe('COM10.txt');
  expect(relativeWorkspacePath('C:\\Repos\\Orbit', 'console.log', path.win32)).toBe('console.log');
});
it('checks a search rule before any file is read, and stops at 100 lines', async () => {
  expect(searchRule('x'.repeat(180)).source).toHaveLength(180);
  for (const pattern of ['', 'x'.repeat(181), '(']) expect(() => searchRule(pattern)).toThrow();
  const text = Array.from({ length: 150 }, (_, index) => 'hit ' + index).join('\n');
  const found = await matchingLines(searchRule('hit'), [{ path: 'a.txt', text }, { path: 'b.txt', text }]);
  expect(found.split('\n')).toHaveLength(100);
  expect(found).not.toContain('b.txt');
});
it('reads a file of exactly the limit, and ranges of up to 2,000 lines', async () => {
  const { root, scope } = await make();
  await writeFile(path.join(root, 'ten.txt'), '0123456789');
  expect((await scope.bytes('ten.txt', 10)).toString()).toBe('0123456789');
  await expect(scope.bytes('ten.txt', 9)).rejects.toThrow('reading limit');
  await writeFile(path.join(root, 'long.txt'), Array.from({ length: 2500 }, (_, index) => 'line ' + (index + 1)).join('\n'));
  expect((await scope.lines('long.txt', 1, 2000)).split('\n')).toHaveLength(2000);
  await expect(scope.lines('long.txt', 1, 2001)).rejects.toThrow('2,000');
  for (const [start, end] of [[0, 5], [5, 4], [1.5, 3]]) await expect(scope.lines('long.txt', start, end)).rejects.toThrow('2,000');
  expect((await scope.lines('long.txt')).split('\n')).toHaveLength(200);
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
  expect(await scope.list('.', 1, true)).toHaveLength(1);
  expect(await scope.search('orbit')).toBe('read.txt:2: Orbit example');
  await expect(scope.text('.env')).rejects.toThrow('secret');
});
it('searches one file when the path names a file', async () => {
  const { root, scope } = await make();
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'one.ts'), 'const orbit = 1;\nlet other = 2;\nexport { orbit };');
  await writeFile(path.join(root, 'src', 'two.ts'), 'const orbit = 3;');
  await writeFile(path.join(root, '.env'), 'ORBIT=dummy');
  expect(await scope.search('orbit', 'src/one.ts')).toBe('src/one.ts:1: const orbit = 1;\nsrc/one.ts:3: export { orbit };');
  expect(await scope.search('missing', 'src/one.ts')).toBe('No matching lines.');
  expect((await scope.search('orbit', 'src')).split('\n')).toHaveLength(3);
  await expect(scope.search('orbit', '.env')).rejects.toThrow('secret');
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
