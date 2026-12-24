// Written by the exact 0.1.0 alpha app extracted from the preserved Portable payload.
// An isolated harness called its original preload and app handlers against a loopback SSE stub.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { decodeHistory } from '../src/main/history-codec';
import { Storage } from '../src/main/storage';
import { activePath, treeOf } from '../src/tree';

vi.mock('electron', () => ({ safeStorage: undefined }));

const fixture = new URL('./fixtures/upgrade/orbit-v1-0.1.0.json', import.meta.url);

it('loads both alpha chats and their original turns, settings and local connection', async () => {
  const raw = await readFile(fixture, 'utf8');
  const original = JSON.parse(raw);
  const { data, hadSavedData, problem } = decodeHistory(raw);
  expect(problem).toBeUndefined();
  expect(hadSavedData).toBe(true);
  expect(data).toMatchObject(original);
  expect(data.threads.map(thread => thread.title)).toEqual(['How do I draw this shape?', 'Weekend table']);
  const [follow, table] = data.threads.map(thread => activePath(treeOf(thread)).map(message => message.text));
  expect(follow).toEqual(['How do I draw this shape?', 'Start with a circle.', 'Can I do that with a compass?', 'Yes, a compass draws a circle.']);
  expect(table[0]).toBe('Make a table and a code example.');
  expect(table[1]).toContain('| Pears | 2 |');
  expect(table[1]).toMatch(/python\nprint\(2\)/);
  expect(data.theme).toBe('dark');
  // 0.1.0 had no accents, so nobody chose one.
  expect(data.accent).toBe('signal');
  expect(data.prompts).toEqual([{ title: 'Make an outline', text: 'Make a short outline for these notes.' }]);
  expect(data.personas).toEqual([{ name: 'Study guide', tagline: '', greeting: '', instructions: 'Explain each step in plain words.', starters: [] }]);
  expect(data.connections).toEqual([expect.objectContaining({ name: 'Local model', kind: 'custom', model: 'Local model', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/v1$/) })]);
  expect(data.activeConnection).toBe(data.connections[0].id);
});

it('preserves the same alpha data after a load, save and load', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'orbit-upgrade-'));
  try {
    await writeFile(join(profile, 'orbit-v1.json'), await readFile(fixture));
    const before = await new Storage(profile).loadProfile();
    await new Storage(profile).write(before.data);
    const after = await new Storage(profile).loadProfile();
    expect(after).toEqual(before);
    expect(after.hadSavedData).toBe(true);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
