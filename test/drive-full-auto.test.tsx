import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { FullAutoSwitch } from '../src/ui/drive-full-auto';
import { DrivePill } from '../src/ui/drive-companion';
import { reviewFullAuto } from '../src/main/drive/full-auto';
import { parseAction } from '../src/main/drive/planner';
import { DriveSession } from '../src/main/drive/session';
import type { Reading, Control } from '../src/main/drive/screen';

const body: Control = { id: 1, kind: 'document', label: 'Text editor', focused: true, x: 1, y: 1, width: 20, height: 20 };
const local: Reading = { app: 'Notepad', exe: 'notepad.exe', controls: [body], autoContext: true };
const type = parseAction('type 1 "hello"');
it('runs ordinary steps in any app and keeps F8 where the ordinary review has it', () => {
  const other: Reading = { ...local, app: 'Notes', exe: 'other.exe', autoContext: undefined };
  const on = (kind: Control['kind'], label: string): Reading => ({ ...other, controls: [{ ...body, kind, label }] });
  expect(reviewFullAuto(other, type, false)).toMatchObject({ level: 'run', ask: false });
  expect(reviewFullAuto(on('text field', 'Title'), type, false).level).toBe('run');
  for (const [kind, label] of [['button', 'Save'], ['button', 'Close'], ['button', 'Back'], ['checkbox', 'Night light'], ['link', 'Settings'], ['combo box', 'Font size']] as const)
    expect(reviewFullAuto(on(kind, label), parseAction('click 1'), false).level, label).toBe('run');
  for (const label of ['Cobalt meadow', 'OK', 'Send', 'Submit', 'Install', 'Close account'])
    expect(reviewFullAuto(on('button', label), parseAction('click 1'), false).level, label).toBe('key');
  for (const line of ['press 1 Enter', 'keys Ctrl+S', 'type 1 "a\\nb"']) expect(reviewFullAuto(other, parseAction(line), false).level, line).toBe('key');
  expect(reviewFullAuto(other, type, true).level).toBe('key');
  expect(reviewFullAuto({ ...other, instructs: true }, type, false).level).toBe('key');
  expect(reviewFullAuto({ ...other, app: 'Online banking' }, type, false).level).toBe('key');
  expect(reviewFullAuto({ ...other, controls: [{ ...body, guarded: true }] }, type, false).level).toBe('key');
});
it.each(['Pay now', 'Purchase credits', 'Wire money', 'Credential vault', 'Sign in', 'Account security', 'Security',
  'Permanently delete files', 'Erase account forever', '永久注销', '密码保险库'])('keeps F8 on a control named %s, and not for the rest of its window', label => {
  for (const kind of ['button', 'tab', 'checkbox', 'list item'] as const) {
    const at: Reading = { ...local, controls: [body, { ...body, id: 2, kind, label }] };
    expect(reviewFullAuto(at, type, false).level).toBe('run');
    const act = () => reviewFullAuto(at, parseAction('click 2'), false);
    if (label === 'Credential vault') expect(act).toThrow();
    else expect(act().level).toBe('key');
  }
});
it('never turns refusal, a stale ID or a hidden field into permission', () => {
  expect(() => reviewFullAuto({ ...local, controls: [] }, type, false)).toThrow();
  expect(() => reviewFullAuto({ ...local, controls: [{ ...body, hidden: true }] }, type, false)).toThrow();
});
it('does not let a task select the local Settings permission', async () => {
  const open = vi.fn();
  const session = new DriveSession(open);
  const provider = { kind: 'ollama' as const, id: 'fixture', name: 'local', model: 'fixture', url: '' };
  await expect(session.runForTask({ mode: 'drive', fullAuto: true, vision: false, goal: 'Click Plus' }, provider, vi.fn(), vi.fn())).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});
it('starts off and identifies the running mode in the corner', () => {
  const off = renderToStaticMarkup(<FullAutoSwitch value={false} disabled={false} change={vi.fn()}/>);
  expect(off).toContain('role="switch"');
  expect(off).not.toContain('checked=""');
  const pill = renderToStaticMarkup(<DrivePill view={{ state: 'running', app: 'Notepad', fullAuto: true,
    preview: false, controlId: 1, next: '', steps: [], message: '' }}/>);
  expect(pill).toContain('Full auto');
  expect(pill).toContain('Stop');
});
it('opens only an explicitly enabled Settings session in full mode and leaves visible review in place', async () => {
  const provider = { kind: 'ollama' as const, id: 'test', name: 'Local', model: 'fixture', url: '' };
  const completion = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    expect(request.messages.at(-1).content).toContain('Button selected');
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'confirmed 2' } }] }) + '\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  });
  onTestFinished(() => { completion.mockRestore(); });

  for (const [label, state, autoContext, key] of [['Plus', 'running', true], ['Buy now', 'confirm', true],
    ['Options', 'running', true], ['Cobalt', 'confirm', undefined], ['Text editor', 'running', true, 'Home'],
    ['Text editor', 'confirm', true, 'Enter'], ['Text editor', 'running', undefined, 'Right']] as const) {
    let pressed = false;
    completion.mockClear();
    const app = key ? { app: 'Notepad', exe: 'notepad.exe' } : { app: 'Calculator', exe: 'CalculatorApp.exe' };
    const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn().mockResolvedValue(app),
      again: vi.fn(), point: vi.fn(), execute: vi.fn(async () => { pressed = true; return { reviewMs: 0, actionMs: 0 }; }), read: vi.fn(async () => ({
        ...app, autoContext, controls: [{ ...body, kind: key ? 'document' as const : 'button' as const, label },
          ...(pressed ? [{ ...body, id: 2, kind: 'button' as const, label: 'Button selected', focused: false }] : [])],
      })) };
    const open = vi.fn(() => port);
    const action = key ? { op: 'press', id: 1, key } : { op: 'click', id: 1 };
    const next = vi.fn().mockResolvedValueOnce(action).mockResolvedValue({ op: 'done' });
    const stages: string[] = [];
    const session = new DriveSession(open, next, undefined, view => { if (view.fullAuto) stages.push(view.state); });
    session.enable(true);
    const req = { mode: 'drive', goal: key ? 'Move the caret in the document' : 'Click one button', vision: false, fullAuto: true };
    for (const extra of [{ mode: 'ask' }, { mode: 'dry' }, { fullAuto: 'yes' }])
      await expect(session.run({ ...req, ...extra }, provider, vi.fn(), vi.fn())).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
    expect(await session.run(req, provider, vi.fn(), vi.fn())).toContain('Finished');
    expect(open).toHaveBeenCalledWith(true, expect.any(AbortSignal), expect.any(Function), 'any', 'full', expect.any(Function));
    expect(port.execute).toHaveBeenCalledOnce();
    expect(port.execute.mock.calls[0]).toEqual([action, false]);
    expect(completion).toHaveBeenCalledOnce();
    expect(port.identify).toHaveBeenCalledOnce();
    expect(stages.filter(s => ['running', 'countdown', 'confirm'].includes(s))).toEqual([state]);
  }
});
it('moves the caret at once, and keeps F8 for Enter', () => {
  for (const key of ['Left', 'Right', 'Home', 'End', 'Tab', 'Enter', 'PageUp', 'PageDown', 'Up', 'Down']) {
    const press = parseAction('press 1 ' + key);
    expect(reviewFullAuto(local, press, false).level).toBe(key === 'Enter' ? 'key' : 'run');
    expect(reviewFullAuto(local, press, true).level).toBe('key');
    expect(() => reviewFullAuto({ ...local, controls: [{ ...body, focused: false }] }, press, false)).toThrow();
  }
});
it('works in ordinary windows: a folder beside a sign-in link, and a browser search box', () => {
  const at = (app: string, ...controls: [Control['kind'], string, boolean?][]): Reading => ({ app, exe: 'chrome.exe',
    controls: controls.map(([kind, label, focused = false], index) => ({ ...body, id: index + 1, kind, label, focused })) });
  const files = at('File Explorer', ['button', 'New folder'], ['link', 'Sign in'], ['button', 'Pay now'], ['button', 'Delete permanently']);
  expect([1, 2, 3, 4].map(id => reviewFullAuto(files, { op: 'click', id }, false).level)).toEqual(['run', 'key', 'key', 'key']);
  const search = at('Google Chrome', ['text field', 'Search', true], ['link', 'Sign in'], ['text field', 'Password']);
  expect(reviewFullAuto(search, parseAction('type 1 "你好，我晚十分钟到"'), false).level).toBe('run');
  expect(reviewFullAuto(search, parseAction('press 1 Enter'), false).level).toBe('key');
  search.controls[2].focused = true;
  expect(() => reviewFullAuto(search, parseAction('type 3 "hello"'), false)).toThrow();
});
