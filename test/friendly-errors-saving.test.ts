import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { friendlyError, mainProblemMessage, rendererGoneMessage, rendererUnresponsiveMessage, saveErrorMessage } from '../src/friendly-error';
import type { AppData } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: {} }));
const { defaultData, SaveError, Storage } = await import('../src/main/storage');

const failure = (code: string, path = '/home/someone/.config/Orbit/orbit-v1.json') =>
  Object.assign(new Error(code + ': operation failed, open \'' + path + '\''), { code, path });

describe('saveErrorMessage', () => {
  it.each([
    ['ENOSPC', 'the disk is full. Free up some space.'],
    ['EACCES', "Pagoda can’t write to its data folder. Check its permissions."],
    ['EPERM', "Pagoda can’t write to its data folder."],
    ['EROFS', "Pagoda can’t write to its data folder."],
    ['EBUSY', 'another app, such as a backup tool, is using'],
  ])('says the latest changes were not saved and why for %s', (code, reason) => {
    const message = saveErrorMessage(failure(code));
    expect(message.startsWith("Your latest changes weren’t saved because ")).toBe(true);
    expect(message).toContain(reason);
    expect(message).toMatch(/Keep Pagoda open\. It saves again with your next change\.$/);
  });

  it('reads a code from a cause or from the text', () => {
    expect(saveErrorMessage(new Error('wrapped', { cause: failure('ENOSPC') }))).toContain('the disk is full');
    expect(saveErrorMessage('EBUSY: resource busy or locked')).toContain('another app');
  });

  it('falls back to a short message for anything else', () => {
    expect(saveErrorMessage(new Error('boom'))).toBe("Your latest changes weren’t saved. Keep Pagoda open. It saves again with your next change.");
    expect(saveErrorMessage(undefined)).toContain("weren’t saved");
  });

  it('never names a path, never shouts and never uses an em dash', () => {
    const messages = ['ENOSPC', 'EACCES', 'EPERM', 'EBUSY', 'EIO'].map(code => saveErrorMessage(failure(code)))
      .concat(mainProblemMessage, rendererGoneMessage(), rendererGoneMessage('oom'), rendererUnresponsiveMessage);
    for (const message of messages) {
      expect(message).not.toMatch(/[/\\]|someone|orbit-v1|!|—/);
      expect(message.length).toBeLessThan(180);
    }
  });

  it('passes through friendlyError unchanged in the window', () => {
    const message = saveErrorMessage(failure('ENOSPC'));
    expect(friendlyError(message).message).toBe(message);
  });
});

describe('crash messages', () => {
  it('says the chats are saved and offers a reload', () => {
    expect(rendererGoneMessage('crashed')).toBe('This window stopped working. Your chats are saved. Reload to keep working.');
    expect(rendererGoneMessage('oom')).toContain('ran out of memory');
    expect(rendererUnresponsiveMessage).toContain('wait, or reload');
    expect(mainProblemMessage).toContain('reload the window');
  });
});

describe('Storage.write failures', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orbit-saving-')); });
  afterEach(async () => {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });

  const data = (title: string): AppData => ({ ...defaultData(), threads: [{ id: 't1', title, mode: 'chat', updated: 1, messages: [] }] });

  it('rejects with a plain SaveError, keeps the cause, and saves the next change once the problem is gone', async () => {
    const blocked = join(dir, 'profile');
    await writeFile(blocked, 'not a folder');
    const storage = new Storage(blocked);
    const error = await storage.write(data('First')).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SaveError);
    expect((error as Error).message).toMatch(/^Your latest changes weren’t saved/);
    expect((error as Error).message).not.toContain(dir);
    expect('code' in (error as object)).toBe(false);
    expect((error as { cause?: { code?: string } }).cause?.code).toMatch(/^E[A-Z]+$/);

    await rm(blocked);
    await storage.write(data('Second'));
    expect(JSON.parse(await readFile(join(blocked, 'orbit-v1.json'), 'utf8')).threads[0].title).toBe('Second');
  });

  it('saves queued writes in order', async () => {
    const storage = new Storage(join(dir, 'ordered'));
    const writes = [storage.write(data('One')), storage.write(data('Two')), storage.write(data('Three'))];
    await Promise.all(writes);
    expect(JSON.parse(await readFile(join(dir, 'ordered', 'orbit-v1.json'), 'utf8')).threads[0].title).toBe('Three');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('explains a folder Pagoda may not write to', async () => {
    const storage = new Storage(dir);
    await chmod(dir, 0o500);
    const error = await storage.write(data('Locked')).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain("can’t write to its data folder");
    await chmod(dir, 0o700);
    await storage.write(data('Unlocked'));
    expect(JSON.parse(await readFile(join(dir, 'orbit-v1.json'), 'utf8')).threads[0].title).toBe('Unlocked');
  });
});
