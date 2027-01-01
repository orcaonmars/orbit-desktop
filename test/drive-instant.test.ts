import { expect, it, vi } from 'vitest';
import { fastStep } from '../src/main/drive/fast';
import { isChord, plan, type Completed } from '../src/main/drive/planner';
import { review } from '../src/main/drive/gate';
import { DriveSession } from '../src/main/drive/session';
import type { Reading } from '../src/main/drive/screen';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const control = (id: number, kind: string, label: string, extra = {}) =>
  ({ id, kind, label, focused: false, x: 0, y: 0, width: 10, height: 10, ...extra }) as Reading['controls'][number];
const browser: Reading = { app: 'Chrome', exe: 'chrome.exe', controls: [
  control(1, 'button', 'Back'), control(2, 'link', 'News'), control(3, 'text field', 'Search', { focused: true }), control(4, 'tab', 'Home'), control(5, 'button', 'Terms and more'),
] };
const part: Completed = { op: 'click', id: 2, control: 'News', kind: 'link', instant: 'part' };

it('takes the parts of a request one after the other', () => {
  const goal = 'click News, type "this, then that and more" and then press Enter';
  expect(fastStep(goal, browser, [])).toEqual({ action: { op: 'click', id: 2 }, part: 'part', last: false });
  expect(fastStep(goal, browser, [part])).toEqual({ action: { op: 'type', id: 3, text: 'this, then that and more' }, part: 'part', last: false });
  expect(fastStep(goal, browser, [part, part])).toEqual({ action: { op: 'press', id: 3, key: 'Enter' }, part: 'part', last: true });
  expect(fastStep(goal, browser, [part, part, part])?.action).toEqual({ op: 'done' });
});

it('cuts only where every part is a command of its own', () => {
  expect(fastStep('click Terms and more', browser, [])).toEqual({ action: { op: 'click', id: 5 }, part: 'whole', last: true });
  for (const goal of ['click News and read the first story', 'go back and forth', 'find News, then click Back'])
    expect(fastStep(goal, browser, []), goal).toBeUndefined();
});

it('leaves the rest to the model once it had to help', () => {
  const helped: Completed = { op: 'click', id: 9, control: 'Menu', kind: 'button' };
  expect(fastStep('click Missing, then go back', browser, [])).toBeUndefined();
  expect(fastStep('click Missing, then go back', browser, [helped])).toBeUndefined();
  expect(fastStep('click News, then click Missing and go back', browser, [part, helped])).toBeUndefined();
});

it('does a single command after the model made it reachable, and only once', () => {
  const opened: Completed = { op: 'click', id: 9, control: 'Menu', kind: 'button' };
  expect(fastStep('click News', browser, [opened])?.action).toEqual({ op: 'click', id: 2 });
  expect(fastStep('click News', browser, [opened, { ...part, instant: 'whole' }])?.action).toEqual({ op: 'done' });
  expect(fastStep('click News', { ...browser, controls: [] }, [{ ...part, instant: 'whole' }])?.action).toEqual({ op: 'done' });
  // Two had that name, so the model chose. One of them is gone now.
  expect(fastStep('click News', browser, [{ op: 'click', id: 7, control: 'News', kind: 'link' }])?.action).toEqual({ op: 'done' });
});

it('knows common shortcuts only where they mean that, and asks for F8', () => {
  const at = (exe: string, goal: string, controls = browser.controls) => fastStep(goal, { ...browser, app: 'App', exe, controls }, [])?.action;
  for (const [goal, chord] of [['undo', 'Ctrl+Z'], ['Save it.', 'Ctrl+S'], ['select all', 'Ctrl+A'], ['scroll to the top', 'Ctrl+Home'], ['open a new tab', 'Ctrl+T'], ['refresh', 'F5'], ['go forward', 'Alt+Right']]) {
    expect(at('chrome.exe', goal), goal).toEqual({ op: 'keys', chord });
    expect(isChord(chord)).toBe(true);
    expect(review(browser, { op: 'keys', chord }, false).level).toBe('key');
  }
  expect(at('Notepad.exe', 'refresh')).toBeUndefined();
  expect(at('Notepad.exe', 'new tab')).toEqual({ op: 'keys', chord: 'Ctrl+T' });
  for (const goal of ['new tab', 'close this tab', 'refresh']) expect(at('EXCEL.EXE', goal), goal).toBeUndefined();
  expect(at('EXCEL.EXE', 'undo', [control(1, 'button', 'Undo')])).toEqual({ op: 'click', id: 1 });
  expect(at('chrome.exe', 'press Enter', [control(1, 'button', 'OK', { focused: true })])).toBeUndefined();
  expect(review(browser, { op: 'press', id: 3, key: 'Enter' }, false).level).toBe('key');
});

it('runs a whole sequence without a model, each part on its own reading', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch');
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(browser) };
  const verify = vi.fn();
  const session = new DriveSession(() => port, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, verify);
  session.enable(true);
  const run = (goal: string) => session.run({ mode: 'drive', goal, vision: false }, local, vi.fn(), vi.fn());
  try {
    expect(await run('click Home tab, type "weather" and press Enter')).toContain('after 3 steps');
    expect(port.execute.mock.calls.map(([action]) => action.op)).toEqual(['click', 'type', 'press']);
    expect(port.read).toHaveBeenCalledTimes(4);
    await expect(plan({ ...local, model: '' }, vi.fn(), 'go back and scroll down', browser, [], AbortSignal.timeout(2000))).resolves.toEqual({ op: 'click', id: 1 });
    // A dialog that closes takes its button along. That needs no model either.
    port.read.mockReset().mockResolvedValueOnce(browser).mockResolvedValue({ ...browser, controls: [control(1, 'button', 'Back')] });
    expect(await run('click News')).toContain('after 1 step');
    expect(verify).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  } finally { fetcher.mockRestore(); }
});

it('does not let a control named like the entire chain replace its individually requested commands', () => {
  const shadow = { ...browser, controls: [...browser.controls, control(8, 'button', 'News and click Back')] };
  expect(fastStep('click News and click Back', shadow, [])).toEqual({ action: { op: 'click', id: 2 }, part: 'part', last: false });
  expect(fastStep('click News and click Back', shadow, [part])).toEqual({ action: { op: 'click', id: 1 }, part: 'part', last: true });
  expect(fastStep('click Terms and more', shadow, [])?.action).toEqual({ op: 'click', id: 5 });
  for (const goal of ['click News and hit a new high score', 'click News and go to the purple tab'])
    expect(fastStep(goal, shadow, [])).toBeUndefined();
});

it('does not declare an incomplete literal, different key or different scroll amount complete', () => {
  expect(fastStep('type "Weather"', browser, [{ op: 'type', id: 3, control: 'Search', kind: 'text field', text: 'Wea' }])).toBeUndefined();
  expect(fastStep('type "Weather"', browser, [{ op: 'type', id: 3, control: 'Search', kind: 'text field', text: 'Weather' }])?.action).toEqual({ op: 'done' });
  expect(fastStep('press Enter', browser, [{ op: 'press', id: 3, control: 'Search', kind: 'text field', key: 'Down' }])?.action).toEqual({ op: 'press', id: 3, key: 'Enter' });
  expect(fastStep('scroll down 2', browser, [{ op: 'scroll', id: 3, control: 'Search', kind: 'text field', ticks: -1 }])?.action).toEqual({ op: 'scroll', id: 3, ticks: -2 });
});

it.each(['News', 'NEWS'])('gives only the missing command to the model and refuses a replay from a fresh reading labeled %s', async label => {
  let transmitted = '';
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    transmitted = JSON.parse(String(init?.body)).messages.find((msg: { role: string }) => msg.role === 'user').content;
    return new Response('data: {"choices":[{"delta":{"content":"click 8"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const next = { ...browser, controls: [control(8, 'link', label), control(7, 'button', 'Back')] };
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), identify: vi.fn(), listening: vi.fn(), again: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValueOnce(browser).mockResolvedValue(next) };
  const session = new DriveSession(() => port); session.enable(true);
  try {
    const result = await session.run({ mode: 'drive', goal: 'click News and click Missing', vision: false }, local, vi.fn(), vi.fn());
    expect(result).toMatch(/repeat an already completed command.*Done before that: News/);
    expect(transmitted).toContain('"goal":"click Missing"');
    expect(transmitted).not.toContain('"goal":"click News and');
    expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 2 }, false);
    expect(fetcher).toHaveBeenCalledOnce();
  } finally { fetcher.mockRestore(); }
});
