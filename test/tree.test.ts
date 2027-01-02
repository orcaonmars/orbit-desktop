import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import type { Message } from '../src/shared';
import { activePath, addChild, fromLinear, siblingsOf, switchSibling, treeOf } from '../src/tree';
import { Storage } from '../src/main/storage';

vi.mock('electron', () => ({ safeStorage: undefined }));

const turn = (id: string, role: Message['role'] = 'user'): Message => ({ id, role, text: id, status: 'done' });
const ids = (messages: Message[]) => messages.map(message => message.id);

it('turns a 0.1.0 linear history into one active chain', () => {
  const list = [turn('u'), turn('a', 'assistant')];
  const tree = fromLinear(list);
  expect(activePath(tree)).toEqual([{ ...list[0], parentId: null }, { ...list[1], parentId: 'u' }]);
  expect(tree.children).toEqual({ '': ['u'], u: ['a'] });
  expect(siblingsOf(tree, 'a')).toEqual(['a']);
  expect(activePath(fromLinear([]))).toEqual([]);
});

it('adds a sibling answer or edit without modifying the original path or its descendants', () => {
  const initial = fromLinear([turn('u'), turn('a', 'assistant'), turn('later')]);
  const retry = addChild(initial, 'u', turn('retry', 'assistant'));
  expect(ids(activePath(initial))).toEqual(['u', 'a', 'later']);
  expect(ids(activePath(retry))).toEqual(['u', 'retry']);
  expect(siblingsOf(retry, 'retry')).toEqual(['a', 'retry']);
  expect(ids(activePath(switchSibling(retry, 'retry', -1)))).toEqual(['u', 'a', 'later']);
  const edited = addChild(retry, null, turn('edited'));
  expect(siblingsOf(edited, 'edited')).toEqual(['u', 'edited']);
  expect(ids(activePath(edited))).toEqual(['edited']);
  expect(ids(activePath(switchSibling(edited, 'edited', -1)))).toEqual(['u', 'retry']);
  expect(switchSibling(edited, 'edited', 1)).toBe(edited);
});

it('fails closed on invalid parents and duplicate IDs', () => {
  const tree = fromLinear([turn('existing')]);
  expect(() => addChild(tree, 'unknown', turn('new'))).toThrow();
  expect(() => addChild(tree, null, turn('existing'))).toThrow();
  expect(siblingsOf(tree, 'missing')).toEqual([]);
  expect(switchSibling(tree, 'missing', -1)).toBe(tree);
});

it('migrates a previously saved Pagoda 0.1.0 profile without losing its chat, settings, library or task', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-tree-fixture-'));
  try {
    const messages = [turn('user'), { ...turn('assistant', 'assistant'), text: 'Answer' }];
    const legacy = { theme: 'light', zoom: 1.25, firstRun: false, activeConnection: 'local', approveReads: true,
      connections: [{ id: 'local', kind: 'lmstudio', name: 'Fixture', url: 'http://localhost:1234/v1', model: 'mock' }],
      prompts: [{ title: 'Outline', text: 'Make an outline' }],
      personas: [{ name: 'Editor', instructions: 'Edit', tagline: 'Editing', greeting: 'Hi', starters: [] }],
      activePersona: 'Editor',
      threads: [{ id: 'old', title: 'Previously saved', mode: 'chat', messages, updated: 1, systemPrompt: 'Keep this.' },
        { id: 'task', title: 'Project work', mode: 'plan', messages: [], updated: 2, steps: [
          { id: 'done', name: 'list_files', params: { path: '.' }, status: 'approved', output: 'a.txt' },
        ] }],
    };
    await writeFile(join(directory, 'orbit-v1.json'), JSON.stringify(legacy));
    const storage = new Storage(directory);
    const data = await storage.load();
    expect(data).toMatchObject(legacy);
    expect(ids(activePath(treeOf(data.threads[0])))).toEqual(['user', 'assistant']);
    expect(data).toMatchObject({ sidebarCollapsed: false, accent: 'signal', readingFont: 'sans' });
    await storage.write(data);
    const saved = await readFile(join(directory, 'orbit-v1.json'), 'utf8');
    expect(saved).toContain('"parentId":"user"');
    expect(await storage.load()).toEqual(data);
  } finally { await rm(directory, { force: true, recursive: true }); }
});
