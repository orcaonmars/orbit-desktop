import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { FleetSnapshot } from '../../fleet-types';
import type { ManualFleetRecordView, ManualFleetRunState, ManualFleetWorkerState } from '../../shared';

const filename = 'fleet-manual-record.json';
const stagedName = /^fleet-manual-record\.json\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/;
const id = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const integer = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= low && value <= high;
const maxTime = 8_640_000_000_000_000;
const maxEvents = 32;
const maxBytes = 16 * 1024;
const workerStatus = (value: unknown): value is ManualFleetWorkerState =>
  value === 'queued' || value === 'done' || value === 'stopped' || value === 'needs-attention';
const runState = (value: unknown): value is ManualFleetRunState =>
  value === 'running' || value === 'complete' || value === 'failed' || value === 'stopped';
const exact = (value: unknown, fields: readonly string[]) => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const missing = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
const unavailable = () => new Error('manual-fleet-record-unavailable');
const discard = (path: string) => unlink(path).catch(error => { if (!missing(error)) throw error; });

// Electron owns the production profile's instance lock. Serialize by file even if another
// caller in this process uses a second file object for the same profile.
const mutations = new Map<string, Promise<void>>();
function mutate(path: string, write: () => Promise<void>) {
  const result = (mutations.get(path) ?? Promise.resolve()).then(write);
  const barrier = result.then(() => undefined, () => undefined);
  mutations.set(path, barrier);
  return result.finally(() => { if (mutations.get(path) === barrier) mutations.delete(path); });
}

type Event = Readonly<{ at: number; number: number; task: string; status: ManualFleetWorkerState }>;
type RecordFile = Readonly<{ version: 1; run: string; total: number; state: ManualFleetRunState;
  startedAt: number; updatedAt: number; events: readonly Event[] }>;
type Observation = { file: RecordFile; tasks: Map<number, { id: string; status?: ManualFleetWorkerState }> };

export interface ManualFleetHistoryStorage {
  read(): Promise<RecordFile | undefined>;
  write(file: RecordFile): Promise<void>;
  remove(): Promise<void>;
}

function parse(bytes: Buffer): RecordFile {
  let data: unknown;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw unavailable(); }
  if (!exact(data, ['version', 'run', 'total', 'state', 'startedAt', 'updatedAt', 'events'])) throw unavailable();
  const record = data as RecordFile;
  if (record.version !== 1 || !id(record.run) || !integer(record.total, 2, 6) || !runState(record.state) ||
      !integer(record.startedAt, 0, maxTime) || !integer(record.updatedAt, record.startedAt, maxTime) ||
      !Array.isArray(record.events) || record.events.length > maxEvents) throw unavailable();
  const byNumber = new Map<number, Event>(), byTask = new Map<string, number>();
  let at = record.startedAt;
  for (const event of record.events) {
    if (!exact(event, ['at', 'number', 'task', 'status']) || !integer(event.at, at, record.updatedAt) ||
        !integer(event.number, 1, record.total) || !id(event.task) || !workerStatus(event.status) ||
        (byTask.has(event.task) && byTask.get(event.task) !== event.number)) throw unavailable();
    const prior = byNumber.get(event.number);
    if (prior && (prior.task !== event.task || prior.status === event.status ||
        prior.status === 'done' || prior.status === 'stopped')) throw unavailable();
    byNumber.set(event.number, event);
    byTask.set(event.task, event.number);
    at = event.at;
  }
  return record;
}

/** Local history only. No recovered checkpoint can be passed to Fleet or authorize an action. */
export class ManualFleetHistoryFile implements ManualFleetHistoryStorage {
  readonly #path: string;
  constructor(private readonly profile: string) { this.#path = join(profile, filename); }

  async read() {
    const before = await lstat(this.#path).catch(error => { if (!missing(error)) throw error; });
    if (!before) return;
    if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes) throw unavailable();
    const handle = await open(this.#path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const actual = await handle.stat();
      if (!actual.isFile() || actual.nlink !== 1 || actual.dev !== before.dev ||
          actual.ino !== before.ino || actual.size !== before.size) throw unavailable();
      const bytes = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== actual.size) throw unavailable();
      return parse(bytes.subarray(0, bytesRead));
    } finally { await handle.close(); }
  }

  write(file: RecordFile) {
    return mutate(this.#path, async () => {
      const bytes = Buffer.from(JSON.stringify(file), 'utf8');
      if (bytes.length > maxBytes) throw unavailable();
      // No active stage exists while we clear old ones: create this write's stage only after cleanup.
      await this.#clearStages();
      const staged = this.#path + '.' + randomUUID() + '.tmp';
      const handle = await open(staged, 'wx', 0o600);
      try {
        try { await handle.writeFile(bytes); await handle.sync(); }
        finally { await handle.close(); }
        await rename(staged, this.#path);
      } finally { await discard(staged).catch(() => undefined); }
    });
  }

  remove() {
    return mutate(this.#path, async () => {
      await this.#clearStages();
      await discard(this.#path);
    });
  }

  async #clearStages() {
    for (const entry of await readdir(this.profile, { withFileTypes: true })) {
      if (entry.isFile() && stagedName.test(entry.name)) await discard(join(this.profile, entry.name));
    }
  }
}

/** Observes emitted host facts for one opted-in manual plan at a time. It has no Fleet action APIs. */
export class ManualFleetHistory {
  #active?: Observation;
  #generation = 0;
  #tail: Promise<void> = Promise.resolve();
  #pending?: { epoch: number; file: RecordFile };
  #failed = false;
  constructor(private readonly storage: ManualFleetHistoryStorage, private readonly now = Date.now) {}

  async start(start: () => Promise<string>, keep: unknown, snapshot: () => FleetSnapshot) {
    const prior = this.#generation;
    const run = await start();
    // A Delete or a newer opt-in during a pending Start invalidates this observation only.
    if (prior !== this.#generation) return run;
    if (keep !== true) {
      if (this.#active?.file.run !== run) this.#active = undefined;
      return run;
    }
    try {
      const first = snapshot(), host = first.goalRun, time = this.now();
      if (!id(run) || host?.id !== run || !integer(host.total, 2, 6) || !runState(host.state) ||
          !integer(time, 0, maxTime)) throw unavailable();
      this.#generation++;
      this.#failed = false;
      this.#active = { file: { version: 1, run, total: host.total, startedAt: time, updatedAt: time,
        state: host.state, events: [] }, tasks: new Map() };
      this.#capture(first, true);
    } catch { this.#failed = true; }
    // Persistence is not part of Start. A late history error must not suggest repeating the operation.
    return run;
  }

  observe(snapshot: () => FleetSnapshot) {
    if (!this.#active) return;
    try { this.#capture(snapshot(), false); } catch { this.#failed = true; }
  }

  #capture(snapshot: FleetSnapshot, first: boolean) {
    const active = this.#active, host = snapshot.goalRun;
    if (!active || host?.id !== active.file.run || host.total !== active.file.total || !runState(host.state)) return;
    const observedAt = first ? active.file.updatedAt : this.now();
    // Wall-clock adjustments cannot discard a host-attested event or make the journal go backward.
    const time = integer(observedAt, active.file.updatedAt, maxTime) ? observedAt : active.file.updatedAt;
    const events: Event[] = [];
    const candidates = snapshot.tasks.filter(task => task.group?.id === active.file.run && task.group.total === active.file.total &&
      integer(task.group.number, 1, active.file.total) && id(task.id));
    for (let number = 1; number <= active.file.total; number++) {
      const matching = candidates.filter(task => task.group?.number === number);
      if (matching.length !== 1) continue;
      const task = matching[0];
      if (candidates.some(other => other.id === task.id && other.group?.number !== number)) continue;
      const bound = active.tasks.get(number);
      if (bound ? bound.id !== task.id : [...active.tasks.values()].some(old => old.id === task.id)) continue;
      const current = bound ?? { id: task.id };
      active.tasks.set(number, current);
      if (!workerStatus(task.status) || current.status === task.status || current.status === 'done' || current.status === 'stopped') continue;
      current.status = task.status;
      events.push({ at: time, number, task: task.id, status: task.status });
    }
    if (first || events.length || host.state !== active.file.state) {
      active.file = { ...active.file, updatedAt: time, state: host.state, events: [...active.file.events, ...events].slice(-maxEvents) };
      this.#save(active.file);
    }
    if (host.state !== 'running') this.#active = undefined;
  }

  #save(file: RecordFile) {
    const epoch = this.#generation;
    if (this.#pending?.epoch === epoch) { this.#pending.file = file; return; }
    const pending = this.#pending = { epoch, file };
    this.#tail = this.#tail.then(async () => {
      if (this.#pending === pending) this.#pending = undefined;
      if (epoch !== this.#generation) return;
      try { await this.storage.write(pending.file); if (epoch === this.#generation) this.#failed = false; }
      catch { if (epoch === this.#generation) this.#failed = true; }
    });
  }

  async latest(): Promise<ManualFleetRecordView> {
    const epoch = this.#generation;
    await this.#tail;
    try {
      if (this.#failed || epoch !== this.#generation) return { state: 'unavailable' };
      const file = await this.storage.read();
      if (this.#failed || epoch !== this.#generation) return { state: 'unavailable' };
      if (!file) return { state: 'empty' };
      return {
        state: file.state === 'running' && this.#active?.file.run !== file.run ? 'interrupted' : file.state,
        startedAt: file.startedAt, updatedAt: file.updatedAt,
        events: file.events.map(({ at, number, status }) => ({ at, number, status })),
      };
    } catch { return { state: 'unavailable' }; }
  }

  async remove() {
    this.#active = undefined;
    const epoch = ++this.#generation;
    const removed = this.#tail.then(() => this.storage.remove());
    this.#tail = removed.then(() => {
      if (epoch === this.#generation) this.#failed = false;
    }, () => { if (epoch === this.#generation) this.#failed = true; });
    await removed;
  }
}
