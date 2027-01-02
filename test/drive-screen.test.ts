import { execFileSync, spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { screenTurn, windowData } from '../src/main/drive/context';
import { cleanLabel, helperEnvironment, openScreen, ScreenReader } from '../src/main/drive/screen';
import { DriveWireSession } from '../src/main/drive/wire-session';
import { DriveWireReader, type HelperRecord, type WireFrame } from '../src/main/drive/wire-v2';
import { decodeWindow } from './drive/wire';
import { setNativeLanguage } from '../src/main/native-text';

const item = { kind: 'button', label: 'Plus', focused: false, x: 9, y: 10, width: 40, height: 22 };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=';
const raw = { app: 'Calculator', exe: 'CalculatorApp.exe', items: [item], png };

describe('Drive screen boundary', () => {
  it.runIf(process.platform === 'win32')('masks native fixture pixels without reading the desktop', () => {
    execFileSync(process.execPath, ['scripts/build-drive.mjs', '--test-screen'], { windowsHide: true });
  }, 30_000);

  it.runIf(process.platform === 'win32')('talks to the native side over a real pipe', async () => {
    // The fixture program was compiled by the test above. It answers about a made-up window.
    const child = spawn('.cache/drive-screen-test.exe', ['--pipe'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    try {
      const wire = new DriveWireSession(), replies: { record: HelperRecord; body: Buffer }[] = [];
      let sent = 0, wake = () => {};
      const reader = new DriveWireReader((record, body) => { wire.accept(record, 'helper'); replies.push({ record, body }); wake(); });
      // Every split of the stream has to work, also inside a character and inside the picture.
      child.stdout.on('data', (chunk: Buffer) => { for (let at = 0; at < chunk.length; at += 7) reader.push(chunk.subarray(at, at + 7)); });
      const ask = async (type: string, fields: object = {}) => {
        const record = { v: 2, session: 2147483647, seq: ++sent, type, ...fields };
        wire.accept(record, 'app');
        child.stdin.write(JSON.stringify(record) + '\n');
        if (type === 'start') return undefined as never;
        if (!replies.length) await new Promise<void>(resolve => { wake = resolve; });
        return replies.shift()!;
      };
      await ask('start');
      expect((await ask('look')).record).toMatchObject({ app: 'Sketch', exe: 'sketch.exe' });
      const { record, body } = await ask('read', { picture: 'overview', edge: 0, kilopixels: 0 });
      const found = new ScreenReader().decode(record as WireFrame, body, { app: 'Sketch', exe: 'sketch.exe' }, true);
      expect(found.frame).toEqual(body);
      expect(found.controls).toMatchObject([{ label: 'Say "hi" <你好> \\ 😀', x: -1000, y: 100, width: 200, height: 60, focused: true }, { label: 'link', hidden: true }]);
      expect((await ask('step', { frame: 1, step: 1, line: 'click 1', minimum: 'key' })).record).toMatchObject({ status: 'applied', reviewMs: 312, actionMs: 7 });
      expect((await ask('again', { frame: 1 })).record).toMatchObject({ same: true, focus: 1 });
      await ask('look');
      const bare = await ask('read', { picture: 'none', edge: 0, kilopixels: 0 });
      expect(bare.record).toMatchObject({ frame: 2, encoding: 'none', width: 1600, height: 900 });
      child.stdin.end();
      expect(await new Promise(resolve => child.on('exit', resolve))).toBe(0);
    } finally { child.kill(); }
  }, 30_000);

  it('does not open a disabled or cancelled session', () => {
    expect(() => openScreen(false, new AbortController().signal)).toThrow();
    expect(() => openScreen(true, AbortSignal.abort())).toThrow();
  });

  it('sends changed frames once per session and keeps numbered text on every reading', () => {
    const screen = new ScreenReader();
    expect(decodeWindow({ ...raw, png: '' }, false, screen).controls).toEqual([{ ...item, id: 1 }]);
    expect(() => decodeWindow({ ...raw, png: '' }, true, screen)).toThrow();
    expect(() => decodeWindow(raw, false, screen)).toThrow();
    expect(decodeWindow(raw, true, screen).frame).toBeInstanceOf(Buffer);
    expect(decodeWindow(raw, true, screen)).toMatchObject({ app: raw.app, exe: raw.exe, frame: undefined, controls: [{ id: 1, label: 'Plus' }] });
    expect(decodeWindow({ ...raw, png: png.replace('CAAAAC0', 'CAAAAD0') }, true, screen).frame).toBeDefined();
    expect(decodeWindow(raw, true).frame).toBeDefined();
  });

  it('uses the provider with just the safe controls and at most one changed image', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    try {
      const screen = new ScreenReader();
      const connection = { id: 'local', kind: 'lmstudio' as const, name: 'Test', model: 'fixture', url: '' };
      for (const vision of [false, true, true]) {
        await screenTurn(decodeWindow(vision ? raw : { ...raw, png: '' }, vision, screen), connection, undefined, AbortSignal.timeout(1000), 'Read controls');
      }
      const bodies = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      for (const body of bodies) {
        expect(body.messages).toHaveLength(2);
        expect(body.tools).toBeUndefined();
        expect(JSON.stringify(body)).toContain('Plus');
      }
      expect(bodies.map(body => JSON.stringify(body).includes('data:image/png;base64,'))).toEqual([false, true, false]);
      expect(() => screenTurn(decodeWindow(raw, true, screen), connection, undefined, AbortSignal.abort(), '')).toThrow();
      expect(send).toHaveBeenCalledTimes(3);
    } finally { send.mockRestore(); }
  });

  it('never offers a control that the helper would refuse', async () => {
    const title = 'A long link title that says a lot about its page. '.repeat(3).slice(0, 100);
    const items = [{ ...item, hidden: false }, { ...item, kind: 'link', label: title, hidden: true }];
    const reading = decodeWindow({ ...raw, items, png: '' }, false);
    expect(reading.controls.map(({ label, hidden }) => [label, hidden])).toEqual([['Plus', undefined], ['link', true]]);
    expect(windowData(reading)).not.toContain('A long link');
    expect(() => decodeWindow({ ...raw, items: [{ ...item, hidden: 'no' }], png: '' }, false)).toThrow();
  });

  it('refuses always-refused programs, unknown kinds and invalid geometry', () => {
    for (const change of [{ exe: 'WindowsTerminal.exe' }, { exe: 'powershell.EXE' }, { exe: 'Pagoda.exe' }, { items: [] }, { png: png.slice(0, 40) },
      ...[{ kind: 'editor' }, { kind: 'window' }, { label: 'x'.repeat(101) }, { label: 'a\nb' }, { x: NaN }, { focused: 1 }].map(extra => ({ items: [{ ...item, ...extra }] }))]) {
      expect(() => decodeWindow({ ...raw, ...change }, true)).toThrow();
    }
  });

  it('hides private-looking names but keeps their numbers so the helper and Pagoda agree', () => {
    const names = ['Password', 'Card number 4111 1111', '338427511+orcaonmars@users.noreply.github.com', 'https://bank.example', '', '\u200b'];
    const items = [...names.map(label => ({ ...item, label })), { ...item, label: 'Equals' }];
    const reading = decodeWindow({ ...raw, items, png: '' }, false);
    expect(reading.controls.slice(0, names.length).every(control => control.hidden)).toBe(true);
    expect(reading.controls.at(-1)).toMatchObject({ id: names.length + 1, label: 'Equals' });
    expect(reading.controls.at(-1)?.hidden).toBeUndefined();
  });
});

it('requires the two-field identity and refuses blocked programs even if explicitly listed', () => {
  const reader = new ScreenReader();
  const apps = { only: ['Calculator', 'Pagoda'], never: [] };
  expect(reader.identify({ app: 'Calculator', exe: 'CalculatorApp.exe' }, apps)).toEqual({ app: 'Calculator', exe: 'CalculatorApp.exe' });
  for (const value of [{ app: 'Calculator' }, { app: 'Calculator', exe: 'CalculatorApp.exe', code: 1 }, { app: 'Tool', exe: 'tool' }, { app: 'Bad\u202ename', exe: 'bad.exe' }, null, { app: 'Pagoda', exe: 'Pagoda.exe' }, { app: 'Unknown', exe: 'Unknown.exe' }])
    expect(() => reader.identify(value, apps)).toThrow();
  expect(() => reader.identify({ app: 'Calculator', exe: 'CalculatorApp.exe' }, { ...apps, never: ['CalculatorApp'] })).toThrow();
});

it('uses plain, single-line labels in screen data and review prompts', () => {
  expect(cleanLabel('Lin\u200be\tTwo')).toBe('Line Two');
  expect(cleanLabel('  One\n Two ')).toBe('One Two');
});

it('tells the helper the language of its captions and the color of its frame, and nothing else', () => {
  try {
    expect(helperEnvironment()).toEqual({ SystemRoot: process.env.SystemRoot, ORBIT_LANGUAGE: 'en', ORBIT_ACCENT: 'FFC53D' });
    setNativeLanguage('zh-CN');
    expect(helperEnvironment()).toEqual({ SystemRoot: process.env.SystemRoot, ORBIT_LANGUAGE: 'zh-CN', ORBIT_ACCENT: 'FFC53D' });
  } finally { setNativeLanguage('en'); }
});
