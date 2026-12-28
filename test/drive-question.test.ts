import { afterEach, expect, it, vi } from 'vitest';
import { isKeylessProvider, isLocalProvider, presets, type Connection, type ProviderKind } from '../src/shared';
import { isScreenQuestion, questionAllowed, screenMessages } from '../src/main/drive/question';
import { DriveSession } from '../src/main/drive/session';
import { ScreenReader } from '../src/main/drive/screen';

const local: Connection = { kind: 'ollama', id: 'test', model: 'fixture', name: 'Local', url: '', webSearch: true };
const item = { kind: 'button', label: 'Plus', focused: false, x: 9, y: 10, width: 40, height: 22 };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=';
const raw = { app: 'Calculator', exe: 'CalculatorApp.exe', items: [item, { ...item, label: 'Password' }], png };

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), execute: vi.fn(), point: vi.fn(),
    read: vi.fn().mockImplementation(async () => new ScreenReader().decode(raw, true)) };
  const controller = new AbortController();
  const readKey = vi.fn();
  const restore = vi.fn();
  const access = { consent: vi.fn().mockResolvedValue(true), hide: vi.fn(() => restore) };
  const open = vi.fn(() => port);
  const planner = vi.fn();
  const apps = { only: [] as string[], never: [] as string[] };
  const drive = new DriveSession(open, planner, () => apps);
  const ask = (connection = local) => drive.answer(connection, readKey, controller.signal, access);
  const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
    'data: {"choices":[{"delta":{"content":"Calculator has a Plus button."}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }));
  return { port, controller, access, restore, open, planner, apps, drive, ask, send, readKey };
}

it('recognizes a standalone screen question only for a direct local chat request', () => {
  for (const question of ["What's on my screen?", 'What’s on my screen?', 'what is on my screen', ' What is on my screen? '])
    expect(isScreenQuestion(question)).toBe(true);
  for (const other of ['What is on my screen? Click Plus', 'Quote “what’s on my screen?”', 'What is a screen?'])
    expect(isScreenQuestion(other)).toBe(false);
  expect(questionAllowed('desktop', 'chat', undefined, 0)).toBe(true);
  expect(questionAllowed('phone', 'chat', false, 0)).toBe(false);
  expect(questionAllowed('desktop', 'act', false, 0)).toBe(false);
  expect(questionAllowed('desktop', 'chat', true, 0)).toBe(false);
  expect(questionAllowed('desktop', 'chat', false, 1)).toBe(false);
});

it('closes the preview before sending only masked pixels and public control text for one answer', async () => {
  const { ask, send, access, open, port, restore, planner, readKey } = fixture();
  expect(await ask()).toBe('Calculator has a Plus button.');
  expect(access.consent).toHaveBeenCalledWith('fixture at http://127.0.0.1:11434');
  expect(open).toHaveBeenCalledWith(true, expect.any(AbortSignal), expect.any(Function), 'any', true, expect.any(Function));
  expect(port.read).toHaveBeenCalledExactlyOnceWith(true);
  expect(port.close).toHaveBeenCalledBefore(restore);
  expect(restore).toHaveBeenCalledBefore(send);
  expect(send).toHaveBeenCalledOnce();
  const body = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(body.messages).toHaveLength(2);
  expect(JSON.stringify(body)).toContain('data:image/png;base64,' + png);
  expect(JSON.stringify(body)).toContain('Plus');
  expect(JSON.stringify(body)).not.toContain('Password');
  expect(body.tools).toBeUndefined();
  expect(body.web_search_options).toBeUndefined();
  for (const action of [readKey, port.execute, port.point, planner]) expect(action).not.toHaveBeenCalled();
});

it('does not capture on cancel, unsupported models or an aborted request', async () => {
  const { ask, access, send, open, controller } = fixture();
  const textOnly = (Object.keys(presets) as ProviderKind[]).find(kind => isKeylessProvider(kind) && !isLocalProvider(kind));
  expect(textOnly).toBeDefined();
  expect(await ask({ ...local, kind: textOnly! })).toContain('image-capable');
  expect(await ask({ ...local, model: 'fixture:online' })).toContain('image-capable');
  expect(access.consent).not.toHaveBeenCalled();
  access.consent.mockResolvedValueOnce(false);
  expect(await ask()).toBe('Nothing was shared.');
  controller.abort();
  expect(await ask()).toContain('Stopped');
  expect(send).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(access.hide).not.toHaveBeenCalled();
});

it('applies the app lists, requires an actual frame and restores the chat on read errors', async () => {
  const { ask, apps, send, port, restore, drive } = fixture();
  apps.never = ['Calculator'];
  expect(await ask()).toContain('Nothing was sent');
  apps.never = [];
  port.read.mockResolvedValueOnce(new ScreenReader().decode({ ...raw, png: '' }, false));
  expect(await ask()).toContain('read enough');
  port.read.mockRejectedValueOnce(new Error('native detail'));
  expect(await ask()).not.toContain('native detail');
  expect(port.close).toHaveBeenCalledTimes(3);
  expect(restore).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
  expect(drive.busy).toBe(false);
});

it('Stop during capture discards late results and tool-shaped replies never enter the action loop', async () => {
  const { ask, drive, port, send, planner } = fixture();
  port.read.mockImplementationOnce(async () => {
    drive.stop();
    return new ScreenReader().decode(raw, true);
  });
  expect(await ask()).toContain('Stopped');
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"unexpected","tool_calls":[{"index":0,"id":"bad"}]}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }));
  expect(await ask()).not.toContain('unexpected');
  expect(send).toHaveBeenCalledOnce();
  expect(planner).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});

it('discards an answer that arrives after the owner stops the provider request', async () => {
  const { ask, send, controller, port } = fixture();
  send.mockImplementationOnce(async () => {
    controller.abort();
    return new Response('data: {"choices":[{"delta":{"content":"Late answer"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  });
  expect(await ask()).toContain('Stopped');
  expect(port.close).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledOnce();
  expect(port.execute).not.toHaveBeenCalled();
});

it('returns a plain chat exchange, not a saved attachment, tool call or future model context', () => {
  const question = { id: 'question', text: 'What is on my screen?', attachments: [{ id: 'unused' }] };
  const exchange = screenMessages(question, 'Calculator is open.', 'fixture', false);
  expect(exchange).toEqual([
    { id: 'question', role: 'user', text: question.text, displayOnly: true, status: 'done' },
    { id: expect.any(String), role: 'assistant', model: 'fixture', text: 'Calculator is open.', displayOnly: true, status: 'done' },
  ]);
  expect(screenMessages(question, 'Late answer', 'fixture', true)[1]).toMatchObject({ status: 'cancelled', text: '' });
});
