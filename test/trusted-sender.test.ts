import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WebContents } from 'electron';
import { expect, it } from 'vitest';
import { trustedSender } from '../src/main/trusted-sender';

const page = 'orbit://app/';
type Frame = { url: string; detached: boolean; parent: Frame | null; isDestroyed(): boolean };
const frame = (url = page, parent: Frame | null = null): Frame => ({ url, parent, detached: false, isDestroyed: () => false });
function contents(mainFrame = frame(), destroyed = false) {
  return { mainFrame, isDestroyed: () => destroyed } as unknown as WebContents & { mainFrame: Frame };
}
function check(sender: WebContents, senderFrame: unknown, own: WebContents | undefined = sender) {
  return trustedSender({ sender, senderFrame } as never, page, value => value === own);
}

it('accepts the top frame of Pagoda’s own page, with any query', () => {
  for (const url of [page, page + '?quick-ask=1', page + '?drive-companion=1']) {
    const own = contents(frame(url));
    expect(check(own, own.mainFrame)).toBe(true);
  }
});

it('refuses another window, even one showing Pagoda’s page', () => {
  const other = contents();
  expect(check(other, other.mainFrame, contents())).toBe(false);
  expect(trustedSender({ sender: other, senderFrame: other.mainFrame } as never, page, () => false)).toBe(false);
});

it('refuses child frames, including a Canvas preview and a frame with Pagoda’s address', () => {
  const own = contents();
  for (const url of ['orbit-preview://' + 'a'.repeat(32) + '/', 'about:srcdoc', page]) {
    expect(check(own, frame(url, own.mainFrame))).toBe(false);
  }
  expect(check(own, frame())).toBe(false); // a top frame, but not this window's
});

it('refuses any other page in the top frame', () => {
  for (const url of ['https://app/', 'orbit://app.example/', 'orbit://other/', 'orbit://app/other.html', 'orbit://user@app/',
    'orbit-preview://app/', 'file:///orbit://app/', 'about:blank', '']) {
    const own = contents(frame(url));
    expect(check(own, own.mainFrame), url).toBe(false);
  }
});

it('refuses missing, detached and destroyed frames and windows', () => {
  const own = contents();
  expect(check(own, null)).toBe(false);
  const detached = contents({ ...frame(), detached: true });
  expect(check(detached, detached.mainFrame)).toBe(false);
  const gone = contents({ ...frame(), isDestroyed: () => true });
  expect(check(gone, gone.mainFrame)).toBe(false);
  const closed = contents(frame(), true);
  expect(check(closed, closed.mainFrame)).toBe(false);
  const throwing = contents({ ...frame(), get url(): string { throw new Error('Render frame was disposed'); } });
  expect(check(throwing, throwing.mainFrame)).toBe(false);
});

it('registers every handler in one place, behind the check', () => {
  const root = resolve('src');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name));
  const text = (name: string) => readFileSync(join(root, name), 'utf8').replace(/\r\n/g, '\n');
  // ipcMain itself, the per-window and per-frame variants, and raw message events.
  const listening = files.filter(name => /\bipcMain\b|\.ipc\b|ipc-message/.test(text(name)));
  expect(listening).toEqual([join('main', 'index.ts')]);
  const source = text(listening[0]);
  expect(source.match(/\bipcMain\b/g)).toHaveLength(2); // the import and the one registration
  expect(source).toMatch(/ipcMain\.handle\('orbit:' \+ channelName, async \([^\n]*\n\s*const trusted = trustedSender\(event, origin \+ '\/',/);
  expect(source).toMatch(/if \(!trusted\) return \{ ok: false, error: 'Pagoda rejected this request\.' \};\n\s*try \{/);
});
