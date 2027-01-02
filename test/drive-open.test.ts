import { expect, it, vi } from 'vitest';
import { arrived, linkToOpen, openPlace, placesToOpen } from '../src/main/drive/open';
import { DriveSession } from '../src/main/drive/session';
import type { Reading } from '../src/main/drive/screen';
import type { Action } from '../src/main/drive/planner';

const electron = vi.hoisted(() => ({ shell: { openExternal: vi.fn(async (_address: string) => {}), openPath: vi.fn(async (_path: string) => '') }, app: { getPath: vi.fn((name: string) => 'C:/Users/me/' + name) } }));
vi.mock('electron', () => electron);

const any = { only: [], never: [] };
const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const first = (goal: string, policy: { only: string[]; never: string[] } = any) => placesToOpen(goal, policy)[0];

it('finds what a request starts with opening, and what comes after it', () => {
  expect(placesToOpen('open Notepad and type "bread and butter"', any)).toEqual([{ what: 'app', name: 'Notepad', rest: 'type "bread and butter"' }]);
  expect(first('open Calculator, then add two')).toMatchObject({ what: 'app' });
  expect(placesToOpen('open Calculator, then add two', any).at(-1)).toEqual({ what: 'app', name: 'Calculator', rest: 'add two' });
  expect(first('Launch Paint.')).toEqual({ what: 'app', name: 'Paint', rest: '', named: true });
  expect(first('open the app Settings')).toEqual({ what: 'app', name: 'Settings', rest: '', named: true });
  for (const goal of ['open Downloads', 'open my downloads', 'go to the Downloads folder']) expect(first(goal), goal).toMatchObject({ what: 'folder', folder: 'downloads' });
  expect(first('open the Pictures folder and scroll down')).toEqual({ what: 'folder', folder: 'pictures', name: 'Pictures', rest: 'scroll down' });
  // The list of the owner comes first, whatever else the words could mean.
  expect(first('open Word and Excel', { only: ['Word'], never: [] })).toEqual({ what: 'app', name: 'Word', rest: 'Excel', listed: true });
});

it('leaves what names something in the window, and what is refused, alone', () => {
  for (const goal of ['open the Home tab', 'open Save button', 'open Settings', 'open Calendar', 'start a new game', 'open Pictures', 'go to Paint', 'click Paint',
    'open powershell', 'launch cmd', 'open the app Bitwarden', 'launch regedit.exe', 'open C:\\Windows\\notepad.exe', 'open'])
    expect(placesToOpen(goal, any), goal).toEqual([]);
  expect(placesToOpen('open Paint', { only: ['Notepad'], never: [] })).toEqual([]);
  expect(placesToOpen('open Paint', { only: [], never: ['paint'] })).toEqual([]);
  expect(placesToOpen('open Downloads', { only: [], never: ['explorer'] })).toEqual([]);
});

it('opens only plain web addresses', () => {
  expect(linkToOpen('open https://example.com/a?b=1, then scroll down')).toEqual({ what: 'link', name: 'example.com', address: 'https://example.com/a?b=1', rest: 'scroll down' });
  expect(linkToOpen('go to example.com and click News')).toMatchObject({ address: 'https://example.com/', rest: 'click News' });
  expect(linkToOpen('Open www.example.org.')).toMatchObject({ address: 'https://www.example.org/', rest: '' });
  for (const goal of ['open report.docx', 'open notes.txt', 'open file:///c:/x', 'open javascript:alert(1)', 'open ms-settings:x', 'open Notepad', 'read example.com', 'open example.com now'])
    expect(linkToOpen(goal), goal).toBeUndefined();
  expect(() => linkToOpen('open https://me:word@example.com')).toThrow('plain web address');
});

it('hands a page to the checked web opener and a folder to Windows, and says when Windows can\u2019t', async () => {
  await openPlace({ what: 'link', name: 'example.com', address: 'https://example.com/', rest: '' });
  expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  await expect(openPlace({ what: 'link', name: 'x', address: 'file:///C:/x.exe', rest: '' })).rejects.toThrow('Only web links');
  await openPlace({ what: 'folder', folder: 'music', name: 'Music', rest: '' });
  expect(electron.shell.openPath).toHaveBeenCalledExactlyOnceWith('C:/Users/me/music');
  electron.shell.openPath.mockResolvedValueOnce('Not found');
  await expect(openPlace({ what: 'folder', folder: 'music', name: 'Music', rest: '' })).rejects.toThrow();
});

it('goes on only in the place that was opened', () => {
  const app = { what: 'app', name: 'Word', rest: 'x' } as const, word = { app: 'Microsoft Word', exe: 'WINWORD.EXE' }, mail = { app: 'Outlook', exe: 'olk.exe' };
  // Native proof is the executable of the exact resolved Start entry, not a fuzzy match on 'Word'.
  expect(arrived(app, word, 'winword.exe')).toBe(true);
  expect(arrived(app, mail, 'winword.exe')).toBe(false);
  expect(arrived(app, mail, undefined)).toBe(false);
  expect(arrived({ ...app, name: 'New Mail' }, mail, 'olk.exe')).toBe(true);
  const link = { what: 'link', name: 'example.com', address: 'https://example.com/', rest: 'x' } as const;
  expect(arrived(link, { app: 'Chrome', exe: 'chrome.exe' }, 'chrome.exe')).toBe(true);
  expect(arrived(link, mail, 'chrome.exe')).toBe(false);
  expect(arrived({ what: 'folder', folder: 'music', name: 'Music', rest: 'x' }, { app: 'File Explorer', exe: 'explorer.exe' })).toBe(true);
});

const notepad: Reading = { app: 'Notepad', exe: 'Notepad.exe', controls: [{ id: 1, kind: 'document', label: 'Text editor', focused: true, x: 0, y: 0, width: 10, height: 10 }] };
function setup(fronts: { app: string; exe: string }[], known = ['Notepad']) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(), again: vi.fn(),
    identify: vi.fn(async () => fronts.length > 1 ? fronts.shift()! : fronts[0]), read: vi.fn().mockResolvedValue(notepad) };
  const open = vi.fn(async () => {}), places = { find: vi.fn(async (name: string) => known.includes(name)), open: vi.fn(async () => {}),
    proof: vi.fn(async (name: string) => known.includes(name) ? name + '.exe' : undefined),
    browser: vi.fn(async () => ({ app: 'Chrome', exe: 'chrome.exe' })) };
  const next = vi.fn(async (...options: unknown[]) => ((options[4] as Action[]).length ? { op: 'done' } : { op: 'type', id: 1, text: 'Hello' }) as Action);
  const consent = vi.fn(async () => true);
  const session = new DriveSession(() => port as never, next as never, undefined, undefined, undefined, undefined, undefined, open, consent, async () => true, places as never);
  session.enable(true);
  const run = async (goal: string, mode = 'drive') => {
    vi.useFakeTimers();
    try {
      const work = session.run({ mode, goal, vision: false }, local, vi.fn(), vi.fn());
      work.catch(() => {});
      await vi.advanceTimersByTimeAsync(40_000);
      return await work;
    } finally { vi.useRealTimers(); }
  };
  return { port, open, places, next, consent, session, run };
}
const chat = { app: 'Chat', exe: 'chat.exe' };

it('opens the app, waits for it and then does the rest there', async () => {
  const { run, open, next, consent } = setup([chat, chat, { app: 'Notepad', exe: 'Notepad.exe' }]);
  expect(await run('open Notepad and type "Hello"')).toMatch(/^Finished in Notepad after 1 step: Open Notepad; /);
  expect(open).toHaveBeenCalledWith('Notepad', expect.any(AbortSignal));
  expect(consent).toHaveBeenCalledExactlyOnceWith({ app: 'Notepad', exe: 'Notepad.exe' }, expect.objectContaining({ goal: 'type "Hello"' }), local, expect.any(AbortSignal));
  expect(next.mock.calls[0][2]).toBe('type "Hello"');
});

it('sends nothing to the window that stays in front', async () => {
  const { run, port, next, consent } = setup([chat]);
  expect(await run('open Notepad and type "Hello"')).toContain('didn’t come to the front');
  expect([port.read, port.execute, next, consent].every(mock => !mock.mock.calls.length)).toBe(true);
});

it('keeps an address from the model and refuses it where nothing opens', async () => {
  const { run, places, port, next } = setup([chat]);
  port.identify.mockResolvedValue({ app: 'Chrome', exe: 'chrome.exe' });
  port.read.mockResolvedValue({ ...notepad, app: 'Chrome', exe: 'chrome.exe' });
  expect(await run('open https://example.com/private-page then type "Hello"')).toContain('Open example.com');
  expect(places.open).toHaveBeenCalledWith(expect.objectContaining({ address: 'https://example.com/private-page' }));
  expect(port.execute).toHaveBeenCalledOnce();
  expect(JSON.stringify(next.mock.calls.map(call => call[2]))).not.toContain('example');
  await expect(run('open example.com', 'ask')).rejects.toThrow('Choose Drive or Dry-run');
  await expect(run('open example.com, then type "sign in with my password"')).rejects.toThrow();
  expect(places.open).toHaveBeenCalledOnce();
});

it('treats a name Windows does not know as something in the window, unless it was called an app', async () => {
  const { run, open, next } = setup([notepad]);
  await run('open Reports');
  expect(open).not.toHaveBeenCalled();
  expect(next.mock.calls[0][2]).toBe('open Reports');
  open.mockRejectedValueOnce(new Error('private detail'));
  expect(await run('launch Reports')).toBe('Drive couldn’t open Reports. Use its exact name from the Start menu.');
});

it('only says what it would open in a dry run, and opens nothing for a task', async () => {
  const { run, open, places, session } = setup([notepad]);
  expect(await run('open Notepad', 'dry')).toBe('Dry-run · Open Notepad · No input sent.');
  expect(await run('open my music', 'dry')).toBe('Dry-run · Open Music · No input sent.');
  await expect(session.runForTask({ mode: 'drive', goal: 'open https://example.com', vision: false }, local, vi.fn(), vi.fn())).rejects.toThrow();
  await session.runForTask({ mode: 'dry', goal: 'open Notepad', vision: false }, local, vi.fn(), vi.fn());
  expect(open).not.toHaveBeenCalled();
  expect(places.open).not.toHaveBeenCalled();
});

it('does not treat a different persistent executable or a partial app name as the requested program', () => {
  const goal = { what: 'app', name: 'Notepad', rest: 'type "Hello"' } as const;
  expect(arrived(goal, { app: 'Mail', exe: 'mail.exe' }, undefined)).toBe(false);
  expect(arrived(goal, { app: 'Notepad Helper', exe: 'helper.exe' }, 'Notepad.exe')).toBe(false);
});

it('does not switch to a different program between the arrival check and the consent probe', async () => {
  const { run, next, port, consent } = setup([chat, notepad, chat]);
  await run('open Notepad and type "Hello"');
  expect(consent).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  expect(port.read).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});

it('does not open a place when Stop wins before its delayed lookup returns', async () => {
  const { session, open, places, port } = setup([chat]);
  let release!: (found: boolean) => void;
  places.find.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const pending = session.run({ mode: 'drive', goal: 'open Notepad', vision: false }, local, vi.fn(), vi.fn());
  await vi.waitFor(() => expect(places.find).toHaveBeenCalled());
  session.stop();
  release(true);
  await pending;
  expect(open).not.toHaveBeenCalled();
  expect(port.read).not.toHaveBeenCalled();
});

it('requires a fresh confirmation of the destination before continuing inside a browser', async () => {
  const { run, consent, next, port } = setup([{ app: 'Chrome', exe: 'chrome.exe' }]);
  consent.mockResolvedValueOnce(false);
  await run('open https://example.com/private-page then type "Hello"');
  expect(consent).toHaveBeenCalledExactlyOnceWith({ app: 'Chrome', exe: 'chrome.exe' }, expect.objectContaining({ goal: 'type "Hello"' }),
    local, expect.any(AbortSignal), 'https://example.com/private-page');
  expect(port.read).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
});

it('does not hand an address to a default browser outside the allowed app list', async () => {
  const { session, run, places, port } = setup([chat]);
  Object.assign(session, { apps: () => ({ only: ['Notepad'], never: [] }) });
  await run('open example.com');
  expect(places.browser).toHaveBeenCalledOnce();
  expect(places.open).not.toHaveBeenCalled();
  expect(port.read).not.toHaveBeenCalled();
});

it('does not open a link or folder after cancellation, including across the import boundary', async () => {
  electron.shell.openExternal.mockClear();
  electron.shell.openPath.mockClear();
  const stop = new AbortController();
  const link = openPlace({ what: 'link', address: 'https://example.com/', name: 'example.com', rest: '', signal: stop.signal });
  stop.abort();
  await expect(link).rejects.toThrow();
  await expect(openPlace({ what: 'folder', folder: 'music', name: 'Music', rest: '', signal: stop.signal })).rejects.toThrow();
  expect(electron.shell.openExternal).not.toHaveBeenCalled();
  expect(electron.shell.openPath).not.toHaveBeenCalled();
});

it('rechecks the exact Start entry after consent before reading the foreground', async () => {
  const { run, places, consent, port, next } = setup([notepad]);
  places.proof.mockResolvedValueOnce('Notepad.exe').mockResolvedValueOnce(undefined);
  expect(await run('open Notepad and type "Hello"')).toContain('could not be confirmed');
  expect(consent).toHaveBeenCalledOnce();
  expect(port.read).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});
