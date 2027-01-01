import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { screenTurn, windowData } from '../src/main/drive/context';
import { cleanLabel, helperEnvironment, openScreen, ScreenReader } from '../src/main/drive/screen';
import { setNativeLanguage } from '../src/main/native-text';

const item = { kind: 'button', label: 'Plus', focused: false, x: 9, y: 10, width: 40, height: 22 };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=';
const raw = { app: 'Calculator', exe: 'CalculatorApp.exe', items: [item], png };

describe('Drive screen boundary', () => {
  it.runIf(process.platform === 'win32')('masks native fixture pixels without reading the desktop', () => {
    execFileSync(process.execPath, ['scripts/build-drive.mjs', '--test-screen'], { windowsHide: true });
  }, 30_000);

  it('does not open a disabled or cancelled session', () => {
    expect(() => openScreen(false, new AbortController().signal)).toThrow();
    expect(() => openScreen(true, AbortSignal.abort())).toThrow();
  });

  it('sends changed frames once per session and keeps numbered text on every reading', () => {
    const screen = new ScreenReader();
    expect(screen.decode(raw, false).frame).toBeUndefined();
    expect(screen.decode({ ...raw, png: '' }, false).controls[0].label).toBe('Plus');
    expect(() => screen.decode({ ...raw, png: '' }, true)).toThrow();
    expect(screen.decode(raw, true).frame).toBeInstanceOf(Buffer);
    expect(screen.decode(raw, true)).toEqual({ app: raw.app, exe: raw.exe, controls: [{ ...item, id: 1 }] });
    expect(screen.decode({ ...raw, png: png.replace('CAAAAC0', 'CAAAAD0') }, true).frame).toBeDefined();
    expect(new ScreenReader().decode(raw, true).frame).toBeDefined();
  });

  it('uses the provider with just the safe controls and at most one changed image', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    try {
      const screen = new ScreenReader();
      const connection = { id: 'local', kind: 'lmstudio' as const, name: 'Test', model: 'fixture', url: '' };
      for (const vision of [false, true, true]) {
        await screenTurn(screen.decode(raw, vision), connection, undefined, AbortSignal.timeout(1000), 'Read controls');
      }
      const bodies = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      for (const body of bodies) {
        expect(body.messages).toHaveLength(2);
        expect(body.tools).toBeUndefined();
        expect(JSON.stringify(body)).toContain('Plus');
      }
      expect(bodies.map(body => JSON.stringify(body).includes('data:image/png;base64,'))).toEqual([false, true, false]);
      expect(() => screenTurn(screen.decode(raw, true), connection, undefined, AbortSignal.abort(), '')).toThrow();
      expect(send).toHaveBeenCalledTimes(3);
    } finally { send.mockRestore(); }
  });

  it('never offers a control that the helper would refuse', async () => {
    const title = 'A long link title that says a lot about its page. '.repeat(3).slice(0, 100);
    const items = [{ ...item, hidden: false }, { ...item, kind: 'link', label: title, hidden: true }];
    const reading = new ScreenReader().decode({ ...raw, items, png: '' }, false);
    expect(reading.controls.map(({ label, hidden }) => [label, hidden])).toEqual([['Plus', undefined], ['link', true]]);
    expect(windowData(reading)).not.toContain('A long link');
    expect(() => new ScreenReader().decode({ ...raw, items: [{ ...item, hidden: 'no' }], png: '' }, false)).toThrow();
  });

  it('refuses always-refused programs, extra data, unknown kinds and invalid geometry', () => {
    for (const change of [{ exe: 'WindowsTerminal.exe' }, { exe: 'powershell.EXE' }, { exe: 'Orbit.exe' }, { exe: 'tool' },
      { app: 'Bad\u202ename' }, { error: true }, { items: [] }, { png: 'invalid' },
      ...[{ value: 'private' }, { isPassword: true }, { kind: 'editor' }, { kind: 'window' }, { label: 'x'.repeat(121) },
        { x: NaN }, { width: 0 }].map(extra => ({ items: [{ ...item, ...extra }] }))]) {
      expect(() => new ScreenReader().decode({ ...raw, ...change }, true)).toThrow();
    }
  });

  it('hides private-looking names but keeps their numbers so the helper and Orbit agree', () => {
    const names = ['Password', 'Card number 4111 1111', '338427511+orcaonmars@users.noreply.github.com', 'https://bank.example', '', '\u200b'];
    const items = [...names.map(label => ({ ...item, label })), { ...item, label: 'Equals' }];
    const reading = new ScreenReader().decode({ ...raw, items, png: '' }, false);
    expect(reading.controls.slice(0, names.length).every(control => control.hidden)).toBe(true);
    expect(reading.controls.at(-1)).toMatchObject({ id: names.length + 1, label: 'Equals' });
    expect(reading.controls.at(-1)?.hidden).toBeUndefined();
  });
});

it('requires the two-field identity and refuses blocked programs even if explicitly listed', () => {
  const reader = new ScreenReader();
  const apps = { only: ['Calculator', 'Orbit'], never: [] };
  expect(reader.identify({ app: 'Calculator', exe: 'CalculatorApp.exe' }, apps)).toEqual({ app: 'Calculator', exe: 'CalculatorApp.exe' });
  for (const value of [raw, null, { app: 'Orbit', exe: 'Orbit.exe' }, { app: 'Unknown', exe: 'Unknown.exe' }])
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
