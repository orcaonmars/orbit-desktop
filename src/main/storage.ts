import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import type { AppData } from '../shared';
import { saveErrorMessage } from '../friendly-error';
import { decodeHistory, defaultData, type DecodedHistory } from './history-codec';
import { KeyStoreError, openWithKeyStore, requireKeyStore, sealWithKeyStore } from './key-store';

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
    try { await file.writeFile(bytes); await file.sync(); }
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

/**
 * A save that did not reach the disk. Its message is written for people and names no path; the
 * original error stays in cause for diagnostics. It has no code, so the IPC layer passes the message on.
 */
export class SaveError extends Error {
  constructor(cause: unknown) {
    super(saveErrorMessage(cause), { cause });
    this.name = 'SaveError';
  }
}

const historyName = 'orbit-v1.json';
const draftsName = 'orbit-drafts-v1.json';
const credentialPrefix = 'orbit-credential-v1:';

function credentialName(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Pagoda could not open this saved credential.');
  return 'credential-' + id + '.bin';
}

export function maskKey(key: string) {
  return '••••' + (key.length >= 8 ? key.slice(-4) : '');
}

/** Saves that overlap are written together, this long after the last write began. */
const saveGap = 300;

export class Storage {
  readonly #dir: string;
  /** The chats and settings a waiting save will write, as they are when it begins. */
  #unsaved?: AppData;
  #waiting?: Promise<void>;
  #saving?: Promise<void>;
  #lastSave = -saveGap;
  #hurry?: () => void;
  #queue: Promise<unknown> = Promise.resolve();
  #sessionOnly = false;
  #draftsReadOnly = false;

  constructor(directory: string, private readonly files: HistoryFiles = historyFiles, private readonly platform: string = process.platform) { this.#dir = directory; }

  get sessionOnly() { return this.#sessionOnly; }
  get draftsReadOnly() { return this.#sessionOnly || this.#draftsReadOnly; }

  private inMemory(data: AppData = defaultData(), hadSavedData = false): HistoryStartup {
    this.#sessionOnly = true;
    return { data, hadSavedData, sessionOnly: true };
  }

  async load(): Promise<AppData> { return (await this.loadProfile()).data; }

  async #readSaved(name: string) {
    const path = join(this.#dir, name);
    for (let attempt = 0; ; attempt++) {
      try { return await this.files.read(path); }
      catch (error) {
        if (!attempt && errorCode(error) === 'ENOENT') return;
        if (attempt >= 2) throw error;
        await this.files.pause(150);
      }
    }
  }

  async loadProfile(): Promise<HistoryStartup> {
    if (this.#sessionOnly) return this.inMemory();
    let bytes: Buffer | undefined;
    try { bytes = await this.#readSaved(historyName); }
    catch { return this.inMemory(); }
    if (!bytes) return { data: defaultData(), hadSavedData: false, sessionOnly: false };
    let raw = '';
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { /* Invalid text takes the same path as invalid JSON. Keep the original bytes. */ }
    const decoded = decodeHistory(raw);
    if (!decoded.problem) return { ...decoded, sessionOnly: false };
    const keptCopy = await this.keepProfile(bytes);
    if (!keptCopy) return this.inMemory(decoded.data, decoded.hadSavedData);
    return { ...decoded, sessionOnly: false, keptCopy };
  }

  /** Read without repairing or moving a profile in use by another window. */
  private async readOnlyProfile() {
    try {
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await this.files.read(join(this.#dir, historyName)));
      const decoded = decodeHistory(raw);
      return decoded.problem ? undefined : decoded.data;
    } catch { return undefined; }
  }

  async savedConnections() {
    return (await this.readOnlyProfile())?.connections ?? [];
  }

  async savedBrowsing() {
    return (await this.readOnlyProfile())?.browsePages === true;
  }

  async savedNeverRun() {
    return (await this.readOnlyProfile())?.neverRun;
  }

  private async keepProfile(bytes: Buffer, stem = 'orbit-v1'): Promise<string | undefined> {
    const epoch = Date.now();
    for (let index = 0; index < 128; index++) {
      const destination = join(this.#dir, stem + '.unreadable-' + (epoch + index) + '.json');
      try {
        await this.files.writeExclusive(destination, bytes);
        return destination;
      } catch (error) {
        if (errorCode(error) === 'EEXIST') continue;
        // Keep the only copy where a new process will look for it after space is freed.
        // The caller can still show readable chats without saving this session.
        return undefined;
      }
    }
  }

  /**
   * Resolves once the data is on disk. A lone save starts at once. While one is running, any number of others
   * share a single next one, so a large history is not turned into text again for each of them.
   */
  write(data: AppData): Promise<void> {
    if (this.#sessionOnly) return Promise.resolve();
    this.#unsaved = data;
    if (this.#waiting) return this.#waiting;
    if (!this.#saving) return this.#save();
    const pause = new Promise<void>(resolve => {
      const timer = setTimeout(resolve, Math.max(0, this.#lastSave + saveGap - performance.now()));
      this.#hurry = () => { clearTimeout(timer); resolve(); };
    });
    return this.#waiting = Promise.all([pause, this.#saving]).then(() => this.#save());
  }

  /** Starts a waiting save now, and resolves when nothing is left to save. A failed save has already told its caller. */
  async flush(): Promise<void> {
    this.#hurry?.();
    await (this.#waiting ?? this.#saving)?.catch(() => undefined);
  }

  #save(): Promise<void> {
    const data = this.#unsaved!;
    this.#unsaved = this.#waiting = this.#hurry = undefined;
    this.#lastSave = performance.now();
    const snapshot = JSON.stringify({ ...data, threads: data.threads.filter(thread => !thread.temporary) });
    // Cleared before the caller hears of it, so its next save is not held back.
    const saving = this.#enqueue(historyName, snapshot).finally(() => { this.#saving = undefined; });
    this.#saving = saving.catch(() => undefined);
    return saving;
  }

  async readDrafts(): Promise<unknown> {
    try {
      const bytes = await this.#readSaved(draftsName);
      if (!bytes) return;
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch {
        if (await this.keepProfile(bytes, 'orbit-drafts-v1')) return;
      }
    } catch { /* A locked file may still contain other chats' drafts. */ }
    this.#draftsReadOnly = true;
  }

  writeDrafts(snapshot: string) {
    return this.draftsReadOnly ? Promise.resolve() : this.#enqueue(draftsName, snapshot);
  }

  #enqueue(name: string, snapshot: string): Promise<void> {
    // The app keeps the data in memory, so a failed save is retried with the next change.
    const pending = this.#queue.then(() => this.#atomic(name, snapshot))
      .catch((error: unknown) => { throw new SaveError(error); });
    this.#queue = pending.catch(() => undefined);
    return pending;
  }

  async storeKey(id: string, key: string, binding = 'identity') {
    if (binding !== 'identity' && /^phone-identity$/i.test(id)) throw new Error('Choose a model credential.');
    const record = credentialPrefix + JSON.stringify({ id, binding, key });
    if (this.platform === 'linux') return this.#atomic(credentialName(id), await sealWithKeyStore(safeStorage, record));
    if (!await safeStorage.isAsyncEncryptionAvailable())
      throw new Error('Your system could not protect this credential. Unlock the system key store or choose a model that needs no key.');
    const encrypted = await safeStorage.encryptStringAsync(record);
    await this.#atomic(credentialName(id), encrypted);
  }

  async forgetKey(id: string) {
    await rm(join(this.#dir, credentialName(id)), { force: true });
  }

  async key(id: string, binding = 'identity'): Promise<string> {
    if (binding !== 'identity' && /^phone-identity$/i.test(id)) throw new Error('Choose a model credential.');
    const linux = this.platform === 'linux';
    if (linux) requireKeyStore(safeStorage);
    let encrypted: Buffer;
    try { encrypted = await readFile(join(this.#dir, credentialName(id))); }
    catch (error) {
      // The cause lets a caller tell a missing credential from one that is briefly locked.
      throw new Error('Pagoda could not open this saved credential.', { cause: error });
    }
    try {
      // Linux has no unbound records and nothing to encrypt again, so reading never writes there.
      const decrypted = linux ? { result: await openWithKeyStore(safeStorage, encrypted, credentialPrefix), shouldReEncrypt: false }
        : await safeStorage.decryptStringAsync(encrypted);
      if (typeof decrypted.result !== 'string') throw new Error();
      const legacy = !decrypted.result.startsWith(credentialPrefix);
      let key = decrypted.result;
      if (!legacy) {
        const record = JSON.parse(decrypted.result.slice(credentialPrefix.length));
        if (record.id !== id || record.binding !== binding || typeof record.key !== 'string') throw new Error();
        key = record.key;
      }
      // Bind legacy encrypted records on their first successful read.
      if (legacy || decrypted.shouldReEncrypt) await this.storeKey(id, key, binding);
      return key;
    } catch (error) {
      if (error instanceof KeyStoreError) throw error;
      throw new Error('Your system could not unlock this saved credential.');
    }
  }

  async #atomic(name: string, contents: string | Buffer) {
    await mkdir(this.#dir, { recursive: true });
    const destination = join(this.#dir, name);
    const temp = destination + '.' + randomUUID() + '.tmp';
    try {
      // Without the flush, a power cut right after the rename can leave an empty file where the chats were.
      await writeFile(temp, contents, { flag: 'wx', flush: true });
      // On Windows a reader can briefly prevent replacing the history file. Keep the old
      // snapshot intact and retry only the rename, in the original save queue.
      if (name !== historyName && name !== draftsName) return await rename(temp, destination);
      for (let attempt = 0; ; attempt++) {
        try { await this.files.rename(temp, destination); break; }
        catch (error) {
          if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error) ?? '')) throw error;
          await this.files.pause(25 * 2 ** attempt);
        }
      }
    } finally {
      await rm(temp, { force: true });
    }
  }
}
