import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pictureSize } from '../src/main/drive/computer-use';
import { windowData } from '../src/main/drive/context';
import { plan, planSteps, type Action, type Step } from '../src/main/drive/planner';
import { controlAt } from '../src/main/drive/pointing';
import { ScreenReader, type Control, type Reading } from '../src/main/drive/screen';
import type { WireFrame } from '../src/main/drive/wire-v2';
import { decodeWindow, frameOf } from './drive/wire';
import { DriveSession } from '../src/main/drive/session';
import type { Connection } from '../src/shared';
import replies from './fixtures/drive-computer-use.json';

// The replies in the fixture were written from each provider's published format. They are not recordings of a live model.

const control = (id: number, kind: Control['kind'], label: string, x: number, y: number, width: number, height: number, more: Partial<Control> = {}): Control =>
  ({ id, kind, label, x, y, width, height, focused: false, ...more });
/** A window 2000 x 1000 at (-500, 100) on the desktop, in a picture half that size. */
const view = { x: -500, y: 100, width: 2000, height: 1000, pictureWidth: 1000, pictureHeight: 500 };
const back = control(1, 'button', 'Back', -480, 120, 80, 40);
const search = control(2, 'text field', 'Search', -300, 120, 600, 40);
const page = control(3, 'document', 'document', -500, 200, 2000, 900);
const save = control(4, 'button', 'Save', 1300, 120, 100, 40);
const reading: Reading = { app: 'Editor', exe: 'Editor.exe', controls: [back, search, page, save], frame: Buffer.from('picture'), view };

const connections = {
  anthropic: { id: 'a', kind: 'anthropic', name: 'Claude', url: '', model: 'claude-sonnet-5-5', keyMask: 'x' },
  openai: { id: 'o', kind: 'openai', name: 'OpenAI', url: '', model: 'gpt-5.6', keyMask: 'x' },
  google: { id: 'g', kind: 'google', name: 'Gemini', url: '', model: 'gemini-3.5-flash', keyMask: 'x' },
} satisfies Record<string, Connection>;
type Service = keyof typeof connections;
const services = Object.keys(connections) as Service[];
const readKey = async () => 'fixture-key';
const goal = 'Search for blue boats';

afterEach(() => { vi.restoreAllMocks(); });

function answer(...bodies: unknown[]) {
  const send = vi.spyOn(globalThis, 'fetch');
  for (const body of bodies) send.mockImplementationOnce(async () => body instanceof Response ? body : Response.json(body));
  return send;
}
const bodyOf = (send: ReturnType<typeof answer>, call = 0) => JSON.parse(String(send.mock.calls[call][1]?.body));
async function steps(connection: Connection, at = reading, request = goal) {
  const found: Step[] = [];
  for await (const step of planSteps(connection, readKey, request, at, [], AbortSignal.timeout(5000))) found.push(step);
  return found;
}

const anthropic = (...calls: [string, object][]) => ({ stop_reason: 'tool_use',
  content: calls.map(([name, input], index) => ({ type: 'tool_use', id: 't' + index, name, toolset_name: 'computer', input })) });
const openai = (actions: object[], more = {}) => ({ status: 'completed',
  output: [{ type: 'computer_call', id: 'c', call_id: 'call', status: 'completed', pending_safety_checks: [], actions, ...more }] });
const google = (...calls: [string, object][]) => ({ status: 'requires_action',
  steps: calls.map(([name, input], index) => ({ type: 'function_call', id: 'f' + index, name, arguments: input })) });

describe('a point in the picture', () => {
  it('means the smallest listed control there, in desktop pixels of any monitor', () => {
    expect(controlAt(reading, 30, 20)?.id).toBe(1);
    expect(controlAt(reading, 920, 20)?.id).toBe(4);
    const inner = control(5, 'link', 'Clear search', 200, 125, 60, 30);
    expect(controlAt({ ...reading, controls: [inner, ...reading.controls] }, 360, 20)?.id).toBe(5);
  });

  it('snaps only across a small gap to the only control nearby', () => {
    // 6 desktop pixels right of Back, then 20.
    expect(controlAt(reading, 52, 20)?.id).toBe(1);
    expect(controlAt(reading, 60, 20)).toBeUndefined();
    const twin = control(5, 'button', 'Forward', -390, 120, 80, 40);
    expect(controlAt({ ...reading, controls: [...reading.controls, twin] }, 52, 20)).toBeUndefined();
  });

  it('never clicks a document, a private control or anything through one', () => {
    expect(controlAt(reading, 500, 300)).toBeUndefined();
    expect(controlAt(reading, 500, 300, 'scroll')?.id).toBe(3);
    const secret = control(5, 'text field', 'text field', 0, 125, 60, 30, { hidden: true });
    expect(controlAt({ ...reading, controls: [...reading.controls, secret] }, 265, 20)).toBeUndefined();
    expect(controlAt({ ...reading, controls: [...reading.controls, secret] }, 265, 20, 'scroll')).toBeUndefined();
  });

  it('refuses points outside the picture and readings without one', () => {
    for (const [x, y] of [[-1, 20], [1000, 20], [30, 500], [NaN, 20], [30, Infinity]]) expect(controlAt(reading, x, y)).toBeUndefined();
    expect(controlAt({ ...reading, view: undefined }, 30, 20)).toBeUndefined();
  });
});

describe('the request for each service', () => {
  it('sends one picture, places controls in it and tells nothing about the desktop', async () => {
    for (const service of services) {
      const send = answer(replies[service].done);
      expect(await steps(connections[service])).toEqual([{ op: 'done' }]);
      expect(send).toHaveBeenCalledTimes(1);
      const [url, init] = send.mock.calls[0], text = String(init?.body);
      expect(url).toBe({ anthropic: 'https://api.anthropic.com/v1/messages', openai: 'https://api.openai.com/v1/responses',
        google: 'https://generativelanguage.googleapis.com/v1beta/interactions' }[service]);
      expect(init?.redirect).toBe('error');
      expect(text.split(reading.frame!.toString('base64'))).toHaveLength(2);
      expect(text).toContain('Search for blue boats');
      expect(text).toContain('\\"picture\\":{\\"width\\":1000,\\"height\\":500}');
      expect(text).not.toContain('-500');
      expect(text).not.toContain('fixture-key');
      if (service !== 'anthropic') expect(bodyOf(send).store).toBe(false);
      send.mockRestore();
    }
    expect(JSON.parse(windowData(reading).split('\n')[1]).controls[3]).toMatchObject({ id: 4, x: 900, y: 10, width: 50, height: 20 });
  });

  it('turns off the parts of each tool that Drive never uses', async () => {
    let send = answer(replies.anthropic.done);
    await steps(connections.anthropic);
    const [toolset] = bodyOf(send).tools;
    expect(toolset.type).toBe('computer_toolset_20260801');
    for (const name of ['screenshot', 'zoom', 'right_click', 'left_click_drag', 'hold_key']) expect(toolset.configs[name]).toEqual({ enabled: false });
    send.mockRestore();
    send = answer(replies.google.done);
    await steps(connections.google);
    expect(bodyOf(send).tools[0]).toMatchObject({ type: 'computer_use', environment: 'desktop', enable_prompt_injection_detection: true });
    expect(bodyOf(send).tools[0].excluded_predefined_functions).toContain('hotkey');
  });

  it('asks for a picture each model can read without shrinking it', () => {
    const large = { edge: 1920, kilopixels: 3700 }, small = { edge: 1568, kilopixels: 1150 };
    for (const service of services) expect(pictureSize(connections[service])).toEqual(large);
    for (const model of ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5']) expect(pictureSize({ ...connections.anthropic, model })).toEqual(small);
    expect(pictureSize({ ...connections.openai, kind: 'openrouter' })).toEqual(small);
    expect(pictureSize({ ...connections.openai, model: 'gpt-5.2' })).toEqual(small);
  });
});

describe('the reply of each service', () => {
  it('becomes the same steps on listed controls', async () => {
    for (const service of services) {
      const send = answer(replies[service].search);
      expect(await steps(connections[service])).toEqual([{ op: 'click', id: 2 }, { op: 'type', id: 2, text: 'blue boats' }, { op: 'press', id: 2, key: 'Enter' }]);
      send.mockRestore();
      const other = answer(replies[service].scroll);
      expect(await steps(connections[service])).toEqual([{ op: 'scroll', id: 3, ticks: -3 }, { op: 'wait', ms: 1000 }]);
      other.mockRestore();
    }
  });

  it('gives a dry run its first step only', async () => {
    answer(replies.anthropic.search);
    expect(await plan(connections.anthropic, readKey, goal, reading, [], AbortSignal.timeout(5000))).toEqual({ op: 'click', id: 2 });
  });

  it('refuses a first action outside Pagoda’s own, and drops everything after a later one', async () => {
    const bad: [Service, object][] = [
      ['anthropic', anthropic(['double_click', { coordinate: [30, 20] }])],
      ['anthropic', anthropic(['left_click', { coordinate: [30, 20], text: 'ctrl' }])],
      ['anthropic', anthropic(['left_click', { coordinate: [500, 300] }])],
      ['anthropic', anthropic(['left_click', { coordinate: ['30', 20] }])],
      ['anthropic', anthropic(['key', { text: 'ctrl+s' }])],
      ['anthropic', anthropic(['key', { text: 'super+r' }])],
      ['anthropic', anthropic(['key', { text: 'ctrl+v' }])],
      ['anthropic', anthropic(['key', { text: 'ctrl+s', repeat: 3 }])],
      ['anthropic', anthropic(['type', { text: 'blue boats' }])],
      ['anthropic', anthropic(['screenshot', {}])],
      ['anthropic', { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'left_click', input: { coordinate: [30, 20] } }] }],
      ['anthropic', { ...anthropic(['left_click', { coordinate: [30, 20] }]), stop_reason: 'max_tokens' }],
      ['anthropic', { stop_reason: 'refusal', content: [] }],
      ['openai', openai([{ type: 'click', button: 'right', x: 30, y: 20 }])],
      ['openai', openai([{ type: 'click', button: 'left', x: 30, y: 20, keys: ['SHIFT'] }])],
      ['openai', openai([{ type: 'keypress', keys: ['CTRL', 'S'] }])],
      ['openai', openai([{ type: 'keypress', keys: ['CTRL', 'ALT', 'DELETE'] }])],
      ['openai', openai([{ type: 'drag', path: [{ x: 30, y: 20 }, { x: 40, y: 20 }] }])],
      ['openai', { ...openai([{ type: 'click', button: 'left', x: 30, y: 20 }]), status: 'incomplete' }],
      ['google', google(['hotkey', { keys: ['ctrl', 's'] }])],
      ['google', google(['hotkey', { keys: ['alt', 'tab'] }])],
      ['google', google(['click', { x: 1000, y: 40 }])],
      ['google', google(['click', { x: 30, y: 40, safety_decision: { decision: 'block' } }])],
      ['google', { ...google(['click', { x: 30, y: 40 }]), status: 'failed' }],
    ];
    for (const [service, body] of bad) {
      const send = answer(body);
      await expect(steps(connections[service]), JSON.stringify(body)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
      send.mockRestore();
    }
    const send = answer(anthropic(['left_click', { coordinate: [30, 20] }], ['key', { text: 'alt+Tab' }], ['left_click', { coordinate: [920, 20] }]));
    expect(await steps(connections.anthropic)).toEqual([{ op: 'click', id: 1 }]);
    send.mockRestore();
    // Keep the accepted prefix, never an unsolicited shortcut or any following step.
    const unsolicited = answer(anthropic(['left_click', { coordinate: [30, 20] }], ['key', { text: 'ctrl+s' }], ['left_click', { coordinate: [920, 20] }]));
    expect(await steps(connections.anthropic)).toEqual([{ op: 'click', id: 1 }]);
    unsolicited.mockRestore();
    // A combination becomes one step that waits for F8.
    for (const [service, body] of [['anthropic', anthropic(['key', { text: 'ctrl+s' }])], ['openai', openai([{ type: 'keypress', keys: ['CTRL', 'S'] }])],
      ['google', google(['hotkey', { keys: ['ctrl', 's'] }])]] as [Service, object][]) {
      const sent = answer(body);
      expect(await steps(connections[service], reading, 'Press Ctrl+S to save'), service).toEqual([{ op: 'keys', chord: 'Ctrl+S' }]);
      expect(sent).toHaveBeenCalledOnce();
      sent.mockRestore();
    }
    for (const request of ['Do not press Ctrl+S', 'Describe Ctrl+S', 'Press Ctrl+B to format']) {
      const sent = answer(openai([{ type: 'keypress', keys: ['CTRL', 'S'] }]));
      await expect(steps(connections.openai, reading, request)).rejects.toThrow();
      sent.mockRestore();
    }
    // Words that are not in the goal are never typed.
    answer(anthropic(['left_click', { coordinate: [200, 20] }], ['type', { text: 'something else' }]));
    expect(await steps(connections.anthropic)).toEqual([{ op: 'click', id: 2 }]);
  });

  it('takes at most six steps, and looks again after a pointer move', async () => {
    const send = answer(openai(Array.from({ length: 20 }, () => ({ type: 'click', button: 'left', x: 30, y: 20 }))));
    expect(await steps(connections.openai)).toHaveLength(6);
    send.mockRestore();
    answer(openai([{ type: 'move', x: 30, y: 20 }]));
    expect(await steps(connections.openai)).toEqual([{ op: 'wait', ms: 100 }]);
  });

  it('gives OpenAI the same picture once if it asks for one', async () => {
    const send = answer(replies.openai.picture, replies.openai.search);
    expect(await steps(connections.openai)).toHaveLength(3);
    expect(bodyOf(send, 1).input.slice(1)).toEqual([...replies.openai.picture.output, { type: 'computer_call_output', call_id: 'call_0',
      output: { type: 'computer_screenshot', image_url: 'data:image/png;base64,' + reading.frame!.toString('base64'), detail: 'original' } }]);
    send.mockRestore();
    const again = answer(replies.openai.picture, replies.openai.picture);
    await expect(steps(connections.openai)).rejects.toThrow();
    expect(again).toHaveBeenCalledTimes(2);
    again.mockRestore();
    // A safety check on that call isn't answered for the person.
    const checked = answer(openai([{ type: 'screenshot' }], { pending_safety_checks: [{ id: 's', code: 'x', message: 'y' }] }));
    await expect(steps(connections.openai)).rejects.toThrow();
    expect(checked).toHaveBeenCalledTimes(1);
  });
});

describe('without a computer tool', () => {
  const lines = (content: string) => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } });

  it('lets any vision model point in Pagoda’s own lines, with the same snapping', async () => {
    const local: Connection = { id: 'l', kind: 'lmstudio', name: 'Local', url: '', model: 'fixture' };
    let send = answer(lines('click @920,20\n'));
    expect(await steps(local)).toEqual([{ op: 'click', id: 4 }]);
    expect(String(send.mock.calls[0][1]?.body)).toContain('click @X,Y');
    send.mockRestore();
    for (const bad of ['click @500,300', 'click @5000,20', 'click @1,2,3', 'press @30,20 Enter']) {
      send = answer(lines(bad + '\n'));
      await expect(steps(local)).rejects.toThrow();
      send.mockRestore();
    }
    // Without a picture there is nothing to point at.
    send = answer(lines('click @920,20\n'));
    await expect(steps(local, { ...reading, view: undefined, frame: undefined })).rejects.toThrow();
    expect(String(send.mock.calls[0][1]?.body)).not.toContain('click @X,Y');
  });

  it('falls back once a service says the model has no such tool, and remembers it', async () => {
    for (const [status, model] of [[400, 'gpt-5.4-one'], [404, 'gpt-5.4-two']] as const) {
      const connection = { ...connections.openai, model };
      const send = answer(new Response('{}', { status }), lines('click 1\n'), lines('click 1\n'));
      expect(await steps(connection)).toEqual([{ op: 'click', id: 1 }]);
      expect(await steps(connection)).toEqual([{ op: 'click', id: 1 }]);
      expect(send.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(['responses', 'completions', 'completions']);
      expect(pictureSize(connection).edge).toBe(1568);
      send.mockRestore();
    }
  });

  it('does not ask twice after any other failure', async () => {
    for (const status of [401, 429, 500]) {
      const send = answer(new Response('{}', { status }));
      await expect(steps(connections.google)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
      send.mockRestore();
    }
  });
});

describe('in a Drive session', () => {
  async function run(service: Service, body: object, mode = 'drive') {
    const send = answer(body, replies[service].done);
    const executed: [Action, boolean][] = [];
    let now = reading;
    const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(),
      read: vi.fn(async () => now = reading),
      listening: vi.fn(), identify: vi.fn(), again: vi.fn(async () => {
        const last = executed.at(-1)![0];
        return now = { ...now, frame: undefined, controls: now.controls.map(item => ({ ...item, focused: 'id' in last && last.id === item.id })) };
      }),
      execute: vi.fn(async (action: Action, ask: boolean) => { executed.push([action, ask]); return { approval: 0, execution: 0 }; }) };
    const session = new DriveSession(() => port as never, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, vi.fn().mockResolvedValue(true));
    session.enable(true);
    const result = await session.run({ mode, goal, vision: true }, connections[service], readKey, vi.fn());
    send.mockRestore();
    return { port, executed, result };
  }

  it('runs each service’s steps through the gate and the helper', async () => {
    for (const service of services) {
      const { port, executed, result } = await run(service, replies[service].search);
      expect(port.read).toHaveBeenCalledWith({ edge: 1920, kilopixels: 3700 });
      expect(executed.map(([action]) => action.op)).toEqual(['click', 'type', 'press']);
      expect(executed.every(([, ask]) => !ask)).toBe(true);
      expect(result).toContain('Finished');
    }
  });

  it('waits for F8 when a service wants a person to confirm, even for a harmless step', async () => {
    const openAi = await run('openai', openai([{ type: 'click', button: 'left', x: 30, y: 20 }], { pending_safety_checks: [{ id: 's', code: 'x', message: 'y' }] }));
    expect(openAi.executed).toEqual([[{ op: 'click', id: 1 }, true]]);
    const gemini = await run('google', google(['click', { x: 30, y: 40, safety_decision: { decision: 'require_confirmation', explanation: 'x' } }]));
    expect(gemini.executed).toEqual([[{ op: 'click', id: 1 }, true]]);
    const plain = await run('google', google(['click', { x: 30, y: 40 }]));
    expect(plain.executed).toEqual([[{ op: 'click', id: 1 }, false]]);
  });

  it('sends no input in a dry run', async () => {
    const { executed, result } = await run('anthropic', replies.anthropic.search, 'dry');
    expect(executed).toEqual([]);
    expect(result).toContain('No input sent');
  });
});

describe('the picture from the Windows helper', () => {
  const item = { kind: 'button', label: 'Plus', focused: false, x: 9, y: 10, width: 40, height: 22 };
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=';
  const raw = { app: 'Calculator', exe: 'CalculatorApp.exe', items: [item], png, view: { x: -8, y: 0, width: 300, height: 200 } };
  const size = { edge: 1920, kilopixels: 3700 };

  it('comes with every reading and its own size', () => {
    const reader = new ScreenReader();
    for (let turn = 0; turn < 2; turn++)
      expect(decodeWindow(raw, size, reader)).toMatchObject({ view: { ...raw.view, pictureWidth: 1, pictureHeight: 1 }, frame: expect.any(Buffer) });
  });

  it('is refused when anything about it is missing, extra or too large', () => {
    const wide = Buffer.from(png, 'base64');
    wide.writeUInt32BE(1921, 16);
    for (const bad of [{ ...raw, png: '' }, { ...raw, png: wide.toString('base64') }, { ...raw, auto: true },
      ...[{ width: 0 }, { x: 1.5 }].map(more => ({ ...raw, view: { ...raw.view, ...more } }))])
      expect(() => decodeWindow(bad, size)).toThrow();
    // What the frame says about its picture has to be true.
    const { fields, image } = frameOf(raw);
    const record = { v: 2 as const, session: 1, seq: 1, type: 'frame' as const, ...fields } as WireFrame;
    for (const bad of [{ width: 2 }, { bytes: image.length + 1 }]) expect(() => new ScreenReader().decode({ ...record, ...bad }, image, raw, size)).toThrow();
    // Controls alone never come with a picture, and the masked overview is never this large.
    expect(() => decodeWindow(raw, false)).toThrow();
    const large = Buffer.from(png, 'base64');
    large.writeUInt32BE(801, 16);
    expect(() => decodeWindow({ ...raw, png: large.toString('base64') }, true)).toThrow();
  });

  it.runIf(process.platform === 'win32')('covers only its own test window, with private fields black', () => {
    execFileSync(process.execPath, ['scripts/build-drive.mjs', '--test-capture'], { windowsHide: true });
  }, 60_000);
});
