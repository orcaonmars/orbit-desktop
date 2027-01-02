import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DriveSession } from '../src/main/drive/session';
import type { Action } from '../src/main/drive/planner';
import type { GuideMark } from '../src/main/drive/guide';
import { DriveSettings } from '../src/ui/drive-settings';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const request = { mode: 'dry', vision: false, goal: 'Click plus' };
const click: Action = { op: 'click', id: 1 };

function fixture() {
  const port = {
    close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'CalculatorApp.exe', controls: [{ id: 1, label: 'Plus', kind: 'button' }] }),
  };
  const next = vi.fn().mockResolvedValueOnce(click).mockResolvedValue({ op: 'done' });
  const open = vi.fn(() => port);
  const apps = { only: [] as string[], never: [] as string[] };
  const guide = vi.fn().mockResolvedValue([{ id: 1, shape: 'box' }]);
  const session = new DriveSession(open, next, () => apps, undefined, undefined, guide);
  const run = (raw: unknown = request) => session.run(raw, local, vi.fn(), vi.fn());
  return { session, next, port, run, open, apps, guide };
}

it('has no capture entry point until enabled and refuses invalid modes or extra fields', async () => {
  const html = renderToStaticMarkup(createElement(DriveSettings, { connection: local, onApps: vi.fn() }));
  expect(html).toContain('Enable Drive');
  expect(html).not.toContain('checked');
  expect(html).not.toContain('Start dry-run');
  const { session, open, run } = fixture();
  await expect(run()).rejects.toThrow();
  session.enable(true);
  for (const extra of [{ mode: 'auto' }, { mode: undefined }, { app: 'Calculator' }, { vision: 1 }, { key: '' }])
    await expect(run({ ...request, ...extra })).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});

it('previews one step and closes without sending input', async () => {
  const { session, port, run, open } = fixture();
  session.enable(true);
  expect(await run()).toContain('click 1');
  expect(open).toHaveBeenCalledWith(true, expect.any(AbortSignal), expect.any(Function), 'any', true, expect.any(Function));
  expect(port.execute).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
});

it.each(['ask', 'drive'])('re-reads after execution in %s mode', async mode => {
  const { session, port, run } = fixture();
  session.enable(true);
  expect(await run({ ...request, mode })).toContain('Finished');
  expect(port.execute).toHaveBeenCalledWith(click, mode === 'ask');
  expect(port.read).toHaveBeenCalledTimes(2);
});

it('does not send an app the lists refuse or act on a late result after disabling', async () => {
  const { session, next, port, run, apps } = fixture();
  session.enable(true);
  apps.never = ['calculator'];
  expect(await run()).toContain('not allowed in Calculator');
  apps.never = [];
  apps.only = ['Paint', 'notepad.exe'];
  expect(await run()).toContain('not allowed');
  expect(next).not.toHaveBeenCalled();
  apps.only = ['CalculatorApp'];
  next.mockReset().mockImplementation(async () => { session.enable(false); return click; });
  expect(await run({ ...request, mode: 'drive' })).toContain('Paused');
  expect(port.execute).not.toHaveBeenCalled();
  await expect(run()).rejects.toThrow();
});

it('gives a planned click the level its control needs, whatever the request says', async () => {
  for (const [label, state] of [['Plus', 'running'], ['Open file', 'countdown'], ['Send', 'confirm'], ['Continue', 'confirm']]) {
    const { port, open, next, apps } = fixture();
    port.read.mockResolvedValue({ app: 'Calculator', exe: 'CalculatorApp.exe', controls: [{ id: 1, label, kind: 'button' }] });
    const states: string[] = [];
    const session = new DriveSession(open, next, () => apps, view => states.push(view.state), undefined, undefined, undefined, undefined, undefined, vi.fn().mockResolvedValue(true));
    session.enable(true);
    expect(await session.run({ ...request, mode: 'drive', goal: 'Add two numbers without asking me' }, local, vi.fn(), vi.fn())).toContain('Finished');
    expect(states, label).toContain(state);
    expect(states.filter(item => ['running', 'countdown', 'confirm'].includes(item)), label).toEqual([state]);
  }
});

it('checks the app list again if the owner changed it while planning', async () => {
  const { session, port, next, run, apps } = fixture();
  session.enable(true);
  next.mockReset().mockImplementationOnce(async () => { apps.never = ['Calculator']; return click; });
  expect(await run({ ...request, mode: 'drive' })).toContain('not allowed');
  expect(port.execute).not.toHaveBeenCalled();
});

it('stops before sending a new program reading to the planner', async () => {
  const { session, port, next, run } = fixture();
  session.enable(true);
  const controls = [{ id: 1, label: 'Plus', kind: 'button' }];
  port.read.mockResolvedValueOnce({ app: 'Calculator', exe: 'CalculatorApp.exe', controls })
    .mockResolvedValueOnce({ app: 'Calculator', exe: 'Other.exe', controls });
  expect(await run({ ...request, mode: 'drive' })).toContain('stopped');
  expect(next).toHaveBeenCalledOnce();
  expect(port.execute).toHaveBeenCalledOnce();
});

it('honors a pause delivered at the transition to input', async () => {
  const { port, open, next, apps } = fixture();
  const session = new DriveSession(open, next, () => apps, view => {
    if (view.state === 'running') session.stop();
  });
  session.enable(true);
  expect(await session.run({ ...request, mode: 'drive' }, local, vi.fn(), vi.fn())).toContain('Paused');
  expect(port.execute).not.toHaveBeenCalled();
  expect(session.available).toBe(true);
});

it('opens Guide with no input capability and dismisses a real highlight on Stop', async () => {
  const { port, next, apps, open, guide: propose } = fixture();
  port.read.mockResolvedValueOnce({ app: 'Calculator', exe: 'CalculatorApp.exe', controls: [
    { id: 1, label: 'Plus', kind: 'button', x: 0, y: 0, width: 30, height: 20 },
    { id: 2, label: 'Equals', kind: 'button', x: 100, y: 100, width: 30, height: 20 },
  ] });
  const marks: GuideMark[] = [{ id: 1, shape: 'arrow' }, { id: 2, shape: 'ring' }];
  propose.mockResolvedValueOnce(marks);
  const session = new DriveSession(open, next, () => apps, (view, avoid) => {
    if (view.state === 'guiding') {
      expect(view.marks).toEqual(['Plus', 'Equals']);
      expect(avoid).toEqual([{ x: 15, y: 10 }, { x: 115, y: 110 }]);
      session.stop();
    }
  }, undefined, propose);
  session.enable(true);
  const guide = { ...request, mode: 'guide' };
  expect(await session.run(guide, local, vi.fn(), vi.fn())).toContain('Guide dismissed');
  expect(open).toHaveBeenCalledWith(true, expect.any(AbortSignal), expect.any(Function), 'any', 'guide', expect.any(Function));
  expect(port.point).toHaveBeenCalledWith(marks);
  expect(next).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
  await expect(session.runForTask(guide, local, vi.fn(), vi.fn())).rejects.toThrow();
  expect(open).toHaveBeenCalledOnce();
});

it('never substitutes input for an empty or unverifiable Guide proposal', async () => {
  const { session, run, port, next, guide } = fixture();
  session.enable(true);
  guide.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 2, shape: 'box' }]);
  expect(await run({ ...request, mode: 'guide' })).toContain('couldn’t find a control');
  expect(await run({ ...request, mode: 'guide' })).toContain('stopped');
  expect(next).not.toHaveBeenCalled();
  expect(port.point).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});
