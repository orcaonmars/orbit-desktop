import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { Workspace } from '../src/main/workspace';
import { applyChanges, prepareRestore, previewWrite, replaceExactlyOnce, textChange } from '../src/main/journal';
import { Storage, defaultData, maskKey } from '../src/main/storage';
import { snapshot } from '../src/main/checkpoints';

vi.mock('electron', () => ({ safeStorage: {} }));
const task = '22cc5fdf-8018-428e-abac-fd59b6f5221a';
const one = '8e7ac0e7-c333-432c-97f0-e736677e8221';
const two = '1fc0a93a-50d9-4e78-b8a7-97d65cf2b244';
const three = '0e695a40-61fd-470f-b025-128be4ad1373';
it('never displays the entirety of a short synthetic credential', () => {
  expect(maskKey('a')).toBe('••••');
  expect(maskKey('abcd')).toBe('••••');
  expect(maskKey('fixture-1234')).toBe('••••1234');
});
let fixture: string | undefined;
async function setup() {
  const fixtures = path.resolve('.cache', 'tests');
  await mkdir(fixtures, { recursive: true });
  fixture = await mkdtemp(path.join(fixtures, 'orbit-change-'));
  const directory = path.join(fixture, 'workspace');
  await mkdir(directory);
  const profile = path.join(fixture, 'private');
  return { directory, profile, scope: await Workspace.open(directory) };
}
afterEach(async () => { if (fixture) await rm(fixture, { recursive: true, force: true }); fixture = undefined; });
it('replaces exactly one occurrence and rejects empty or overlapping matches', () => {
  expect(replaceExactlyOnce('a b', 'a', 'A')).toBe('A b');
  for (const [source, search] of [['aaa', 'aa'], ['abc', 'q'], ['abc', '']]) {
    expect(() => replaceExactlyOnce(source, search, 'text')).toThrow('exactly once');
  }
});
it('previews without mutation, then checkpoints and applies an approved edit', async () => {
  const { scope, directory, profile } = await setup();
  const target = path.join(directory, 'notes.txt');
  await writeFile(target, 'old\r\ntext\r\n');
  const preview = await previewWrite(scope, 'notes.txt', 'new', 'old');
  expect(await readFile(target, 'utf8')).toContain('old');
  await applyChanges(scope, profile, task, one, [preview]);
  expect(await readFile(target, 'utf8')).toBe('new\r\ntext\r\n');
  const checkpoint = JSON.parse(await readFile(path.join(profile, 'checkpoints', task, one, 'changes.json'), 'utf8'));
  expect(checkpoint.changes[0].before).toBe('old\r\ntext\r\n');
  await expect(applyChanges(scope, profile, task, one, [preview])).rejects.toThrow('changed since review');
});
it('refuses an intervening edit and does not start any file in a multi-file operation', async () => {
  const { scope, directory, profile } = await setup();
  const a = path.join(directory, 'a.txt');
  const b = path.join(directory, 'b.txt');
  await writeFile(a, 'A'); await writeFile(b, 'B');
  const changes = [await previewWrite(scope, 'a.txt', 'A2'), await previewWrite(scope, 'b.txt', 'B2')];
  await writeFile(b, 'external');
  await expect(applyChanges(scope, profile, task, one, changes)).rejects.toThrow('changed since review');
  expect(await readFile(a, 'utf8')).toBe('A');
  expect(await readFile(b, 'utf8')).toBe('external');
});
it('restores across edits and removes a created file only after applying the reviewed restore', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'old.txt'), 'one');
  await applyChanges(scope, profile, task, one, [await previewWrite(scope, 'old.txt', 'two')]);
  await applyChanges(scope, profile, task, two, [await previewWrite(scope, 'old.txt', 'three'), await previewWrite(scope, 'created.txt', 'new')]);
  const restore = await prepareRestore(scope, profile, task, [one, two]);
  expect(await scope.text('old.txt')).toBe('three');
  expect(await scope.text('created.txt')).toBe('new');
  await applyChanges(scope, profile, task, three, restore);
  expect(await scope.text('old.txt')).toBe('one');
  await expect(scope.text('created.txt')).rejects.toThrow();
});
it('marks pending or running operations interrupted on restart and closes tool-call receipts', async () => {
  const { profile } = await setup();
  const storage = new Storage(profile);
  const data = defaultData();
  data.threads.push({ id: task, title: 'Task', mode: 'act', updated: 100, messages: [],
    steps: [{ id: one, status: 'pending', name: 'write_file', params: { path: 'test.txt' }, callId: 'provider-call' }],
  });
  await storage.write(data);
  const loaded = await storage.load();
  expect(loaded.threads[0].steps?.[0].status).toBe('interrupted');
  expect(loaded.threads[0].messages[0].toolId).toBe('provider-call');
});

it('writes up to 256 KB of text, counted in bytes', () => {
  expect(textChange(null, 'x'.repeat(262_144))).toHaveLength(262_144);
  expect(() => textChange(null, 'x'.repeat(262_145))).toThrow('writing limit');
  // Each of these characters takes three bytes.
  expect(() => textChange(null, '中'.repeat(87_382))).toThrow('writing limit');
  expect(() => textChange('a', 'a\u0000')).toThrow('writing limit');
  expect(() => textChange('same', 'same')).toThrow('as it is');
  expect(() => textChange(null, 'x', 'find')).toThrow('does not exist');
});

it('takes only a clean, bounded list of reviewed changes as a write plan', async () => {
  const { scope } = await setup();
  const change = (file: string, before: string | null = null, after: string | null = 'new') => ({ path: file, before, after });
  expect(snapshot(scope, [change('a.txt'), change('src/b.txt', 'old', null)])).toEqual([change('a.txt'), change('src/b.txt', 'old', null)]);
  expect(snapshot(scope, Array.from({ length: 128 }, (_, index) => change('f' + index + '.txt')))).toHaveLength(128);
  expect(() => snapshot(scope, Array.from({ length: 129 }, (_, index) => change('f' + index + '.txt')))).toThrow('Too much');
  expect(snapshot(scope, [change('big.txt', null, 'x'.repeat(262_144))])).toHaveLength(1);
  // Each change is at most 256 KB, but together they must fit one 8 MB checkpoint.
  expect(() => snapshot(scope, Array.from({ length: 33 }, (_, index) => change('f' + index + '.txt', null, 'x'.repeat(262_144))))).toThrow('Too much');
  expect(snapshot(scope, Array.from({ length: 31 }, (_, index) => change('f' + index + '.txt', null, 'x'.repeat(262_144))))).toHaveLength(31);
  for (const input of [[], {}, null, [null], [change('a.txt', 'same', 'same')], [change('./a.txt')], [change('a.txt'), change('a.txt')],
    [{ path: 5, before: null, after: 'x' }], [change('a.txt', 'a\u0000')], [change('big.txt', null, 'x'.repeat(262_145))], [change('a.txt', null, '\ud800')]]) {
    expect(() => snapshot(scope, input), JSON.stringify(input).slice(0, 80)).toThrow('damaged');
  }
  expect(() => snapshot(scope, [change('../out.txt')])).toThrow();
});
