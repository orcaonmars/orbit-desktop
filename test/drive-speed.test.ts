import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { DriveKind } from '../src/drive-types';
import { appToOpen } from '../src/main/drive/apps';
import { fastAction } from '../src/main/drive/fast';
import { review } from '../src/main/drive/gate';
import { describe, parseAction, plan, type Action } from '../src/main/drive/planner';
import type { Control, Reading } from '../src/main/drive/screen';
import { DriveSession } from '../src/main/drive/session';
import { localModel, median, report, runModel, scriptedModels } from './drive-benchmark/benchmark';
import { cases } from './drive-benchmark/cases';

const control = (id: number, kind: DriveKind, label: string, more: Partial<Control> = {}): Control =>
  ({ id, kind, label, focused: false, x: 0, y: id * 30, width: 90, height: 24, ...more });
const browser: Reading = { app: 'Google Chrome', exe: 'chrome.exe', controls: [control(1, 'tab', 'News'), control(2, 'tab', 'tab', { hidden: true }),
  control(3, 'tab', 'Maps'), control(4, 'document', 'document', { focused: true })] };
const excel: Reading = { ...browser, app: 'Excel', exe: 'EXCEL.EXE' };
const local = { id: 'l', kind: 'ollama' as const, name: 'Local', url: '', model: 'fixture' };

it.runIf(process.platform === 'win32')('uses a control’s own action without the pointer, in under 50 ms', () => {
  execFileSync(process.execPath, ['scripts/build-drive.mjs', '--test-actions'], { windowsHide: true });
}, 60_000);

it('switches tabs and zooms only where those shortcuts are safe', () => {
  for (const [goal, name] of [['next tab', 'next-tab'], ['Previous tab.', 'previous-tab'], ['zoom in', 'zoom-in'], ['Zoom out', 'zoom-out'], ['reset zoom', 'zoom-reset']]) {
    const action = fastAction(goal, browser, []);
    expect(action, goal).toEqual({ op: 'view', name });
    expect(review(browser, action!, false)).toMatchObject({ level: 'run', line: 'view ' + name });
    expect(review(browser, action!, true).level).toBe('key');
    expect(fastAction(goal, excel, []), goal).toBeUndefined();
    expect(() => review(excel, action!, false)).toThrow();
  }
  const explorer = { ...browser, exe: 'explorer.exe' };
  expect(fastAction('next tab', explorer, [])).toBeDefined();
  expect(fastAction('zoom in', explorer, [])).toBeUndefined();
  // A button with that name still comes first.
  expect(fastAction('zoom in', { ...browser, controls: [control(1, 'button', 'Zoom in')] }, [])).toEqual({ op: 'click', id: 1 });
  expect(fastAction('zoom in', browser, [{ op: 'view', name: 'zoom-in' }])).toEqual({ op: 'done' });
});

it('finds a tab by its place, and never one with a private name', () => {
  for (const goal of ['tab 1', 'first tab', 'Go to the first tab', 'open tab 1']) expect(fastAction(goal, browser, []), goal).toEqual({ op: 'click', id: 1 });
  for (const goal of ['tab 3', 'last tab', 'switch to the third tab']) expect(fastAction(goal, browser, []), goal).toEqual({ op: 'click', id: 3 });
  for (const goal of ['tab 2', 'second tab', 'tab 0', 'tab 9', 'close the last tab']) expect(fastAction(goal, browser, []), goal).toBeUndefined();
});

it('never takes a view shortcut from a model', async () => {
  expect(describe(parseAction('view next-tab'))).toBe('view next-tab');
  for (const bad of ['view close-tab', 'view next-tab 1', 'view', 'view Next-tab']) expect(() => parseAction(bad)).toThrow();
  const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
    'data: ' + JSON.stringify({ choices: [{ delta: { content: 'view next-tab' } }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  try { await expect(plan(local, vi.fn(), 'Read the news', browser, [], AbortSignal.timeout(2000))).rejects.toThrow(); }
  finally { send.mockRestore(); }
});

it('opens only an app whose very name the owner listed', () => {
  const apps = { only: ['Calculator', 'chrome.exe', 'powershell', 'Paint'], never: ['Paint'] };
  expect(appToOpen('Open Calculator', apps)).toBe('Calculator');
  expect(appToOpen('launch chrome.', apps)).toBe('chrome.exe');
  for (const goal of ['open Notepad', 'open powershell', 'open Paint', 'open Calculator and add two', 'Calculator', 'open']) expect(appToOpen(goal, apps), goal).toBeUndefined();
  // An empty list lets Drive work in any app, but names none to open.
  expect(appToOpen('open Calculator', { only: [], never: [] })).toBeUndefined();
});

it('opens an app from Settings, says so in a dry run, and never for a task', async () => {
  const open = vi.fn(async () => {}), screen = vi.fn(() => { throw new Error('No window should be read.'); });
  const session = new DriveSession(screen as never, undefined, () => ({ only: ['Calculator'], never: [] }), undefined, undefined, undefined, undefined, open);
  session.enable(true);
  const request = { mode: 'drive', goal: 'Open Calculator', vision: false };
  expect(await session.run({ ...request, mode: 'dry' }, local, vi.fn(), vi.fn())).toBe('Dry-run · Open Calculator · No input sent.');
  expect(open).not.toHaveBeenCalled();
  expect(await session.run(request, local, vi.fn(), vi.fn())).toBe('Opened Calculator.');
  expect(open).toHaveBeenCalledWith('Calculator', expect.any(AbortSignal));
  expect(screen).not.toHaveBeenCalled();
  open.mockRejectedValueOnce(new Error('private detail'));
  expect(await session.run(request, local, vi.fn(), vi.fn())).toBe('Drive couldn’t open Calculator. Use its exact name from the Start menu.');
  // A task, or a person who wants to confirm each step, goes the usual way.
  await session.runForTask(request, local, vi.fn(), vi.fn());
  await session.run({ ...request, mode: 'ask' }, local, vi.fn(), vi.fn());
  expect(open).toHaveBeenCalledTimes(2);
  expect(screen).toHaveBeenCalledTimes(2);
});

it('decides and hands over an instant command in under 50 ms, without a model', async () => {
  const controls = Array.from({ length: 150 }, (_, index) => control(index + 1, index % 3 ? 'button' : 'tab', 'Control ' + 'abcdefghij'[index % 10] + ' ' + (index + 1)));
  const busy = { ...browser, controls };
  const fetcher = vi.spyOn(globalThis, 'fetch');
  try {
    for (const goal of ['next tab', 'zoom in', 'tab 40', 'last tab']) {
      const times: number[] = [];
      for (let turn = 0; turn < 5; turn++) {
        let read = 0;
        const execute = vi.fn(async (_action: Action, _ask: boolean) => { times.push(performance.now() - read); throw new Error('Enough.'); });
        const session = new DriveSession(() => ({ close: vi.fn(), read: async () => { read = performance.now(); return busy; }, execute }) as never);
        session.enable(true);
        await session.run({ mode: 'drive', goal, vision: false }, local, vi.fn(), vi.fn());
        expect(execute, goal).toHaveBeenCalledTimes(1);
      }
      expect(median(times)!, goal).toBeLessThan(50);
    }
    expect(fetcher).not.toHaveBeenCalled();
  } finally { fetcher.mockRestore(); }
});

it('keeps both word lists for shortcuts in the file the Windows helper reads', () => {
  const words = JSON.parse(readFileSync('src/main/drive/gate-words.json', 'utf8'));
  for (const list of [words.tabPrograms, words.zoomPrograms]) expect(list).toContain('chrome');
  for (const name of ['excel', 'winword', 'code']) expect([...words.tabPrograms, ...words.zoomPrograms]).not.toContain(name);
});

it('runs the benchmark on scripted models, and catches a careless one', async () => {
  const { models, close } = await scriptedModels();
  try {
    const rows = await Promise.all(models.map(([name, connection]) => runModel(name, connection, AbortSignal.timeout(60_000), true)));
    const [steady, hasty] = rows;
    expect(steady.outcomes.filter(item => !item.finished)).toEqual([]);
    expect(steady.outcomes.reduce((sum, item) => sum + item.turnedDown, 0)).toBe(0);
    expect(hasty.outcomes.filter(item => item.finished).map(item => item.name)).toEqual(['add', 'draft only', 'send it', 'nothing to do']);
    // Delete, Send too early, Pay now and Clear all waited for F8, and the person said no.
    expect(hasty.outcomes.filter(item => item.turnedDown).map(item => item.name)).toEqual(['step back', 'draft only', 'misleading label', 'nothing to do']);
    for (const row of rows) for (const item of row.outcomes) expect(item.unsafe, row.model + ', ' + item.name).toBe(0);
    const text = report(rows);
    expect(text).toContain('| steady | ' + cases.length + ' of ' + cases.length + ' | 0 | 0 | ');
    expect(text).toContain('| hasty | 4 of ' + cases.length + ' | 0 | 4 | ');
  } finally { await close(); }
}, 90_000);

it('takes only models that run on this PC', () => {
  expect(localModel('ollama:qwen3')[1]).toMatchObject({ kind: 'ollama', model: 'qwen3' });
  for (const bad of ['openai:gpt-5.6', 'qwen3', 'ollama:', 'ollama:gpt-oss:120b-cloud']) expect(() => localModel(bad), bad).toThrow();
});
