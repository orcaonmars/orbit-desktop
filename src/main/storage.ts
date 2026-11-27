import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import type { AppData } from '../shared';
import { decodeHistory, defaultData, type DecodedHistory } from './history-codec';

export { defaultData } from './history-codec';
export type HistoryStartup = DecodedHistory & { sessionOnly: boolean; keptCopy?: string };

type HistoryFiles = {
  read: (path: string) => Promise<Buffer>;
  writeExclusive: (path: string, bytes: Buffer) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  pause: (ms: number) => Promise<unknown>;
};
const historyFiles: HistoryFiles = {
  read: readFile,
  async writeExclusive(path, bytes) {
    const file = await open(path, 'wx');
    try { await file.writeFile(bytes); }
    catch (error) {
      await file.close().catch(() => undefined);
      await rm(path, { force: true }).catch(() => undefined);
      throw error;
    }
    await file.close();
  },
  rename,
  pause: ms => new Promise(resolve => setTimeout(resolve, ms)),
};

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code;
}

function credentialName(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Orbit could not open this saved credential.');
  return 'credential-' + id + '.bin';
}

export function maskKey(key: string) {
  return '••••' + (key.length >= 8 ? key.slice(-4) : '');
}

export class Storage {
  readonly #dir: string;
  #queue: Promise<unknown> = Promise.resolve();
  #sessionOnly = false;

  constructor(directory: string, private readonly files: HistoryFiles = historyFiles) { this.#dir = directory; }

  get sessionOnly() { return this.#sessionOnly; }

  private inMemory(data: AppData = defaultData(), hadSavedData = false): HistoryStartup {
    this.#sessionOnly = true;
    return { data, hadSavedData, sessionOnly: true };
  }

  async load(): Promise<AppData> { return (await this.loadProfile()).data; }

  async loadProfile(): Promise<HistoryStartup> {
    if (this.#sessionOnly) return this.inMemory();
    const path = join(this.#dir, 'orbit-v1.json');
    let bytes: Buffer | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { bytes = await this.files.read(path); break; }
      catch (error) {
        if (!attempt && errorCode(error) === 'ENOENT') return { data: defaultData(), hadSavedData: false, sessionOnly: false };
        if (attempt < 2) await this.files.pause(150);
      }
    }
    if (!bytes) return this.inMemory();
    let raw = '';
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { /* Invalid text takes the same path as invalid JSON. Keep the original bytes. */ }
    const decoded = decodeHistory(raw);
    if (!decoded.problem) return { ...decoded, sessionOnly: false };
    const keptCopy = await this.keepProfile(path, bytes);
    if (!keptCopy) return this.inMemory(decoded.data, decoded.hadSavedData);
    return { ...decoded, sessionOnly: false, keptCopy };
  }

  private async keepProfile(source: string, bytes: Buffer): Promise<string | undefined> {
    const epoch = Date.now();
    for (let index = 0; index < 128; index++) {
      const destination = join(this.#dir, 'orbit-v1.unreadable-' + (epoch + index) + '.json');
      try {
        await this.files.writeExclusive(destination, bytes);
        return destination;
      } catch (error) {
        if (errorCode(error) === 'EEXIST') continue;
      }
      // Reserve the destination first so Windows rename cannot replace someone else's kept copy.
      try { await this.files.writeExclusive(destination, Buffer.alloc(0)); }
      catch (error) { if (errorCode(error) === 'EEXIST') continue; else return undefined; }
      try {
        await this.files.rename(source, destination);
        return destination;
      } catch {
        await rm(destination, { force: true }).catch(() => undefined);
        return undefined;
      }
    }
  }

  write(data: AppData): Promise<void> {
    if (this.#sessionOnly) return Promise.resolve();
    const snapshot = JSON.stringify({ ...data, threads: data.threads.filter(thread => !thread.temporary) });
    const pending = this.#queue.then(() => this.#atomic('orbit-v1.json', snapshot));
    this.#queue = pending.catch(() => undefined);
    return pending;
  }

  async storeKey(id: string, key: string) {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows could not protect this credential.');
    const encrypted = await safeStorage.encryptStringAsync(key);
    await this.#atomic(credentialName(id), encrypted);
  }

  async key(id: string): Promise<string> {
    let encrypted: Buffer;
    try { encrypted = await readFile(join(this.#dir, credentialName(id))); }
    catch {
      throw new Error('Orbit could not open this saved credential.');
    }
    try {
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      if (typeof decrypted.result !== 'string') throw new Error();
      if (decrypted.shouldReEncrypt) await this.storeKey(id, decrypted.result);
      return decrypted.result;
    } catch { throw new Error('Windows could not unlock this saved credential.'); }
  }

  async #atomic(name: string, contents: string | Buffer) {
    await mkdir(this.#dir, { recursive: true });
    const destination = join(this.#dir, name);
    const temp = destination + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, contents, { flag: 'wx' });
      await rename(temp, destination);
    } finally {
      await rm(temp, { force: true });
    }
  }
}
