import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { draftPlanProblem, planLimits, type FleetPlanDraft } from '../../fleet-plan';
import type { GoalReview } from './goal-review';

const version = 1;
const draftFile = 'fleet-lead-draft.json';
const stagedDraft = /^fleet-lead-draft\.json\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;
const byteLimit = 16 * 1024;
const unavailable = () => new Error('lead-draft-unavailable');
const missing = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
const exact = (value: unknown, fields: string[]) => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));

function parse(bytes: Buffer): FleetPlanDraft {
  let record: unknown;
  try { record = JSON.parse(bytes.toString('utf8')); }
  catch { throw unavailable(); }
  if (!exact(record, ['version', 'draft'])) throw unavailable();
  const saved = record as { version: number; draft: FleetPlanDraft };
  if (saved.version !== version || !exact(saved.draft, ['goal', 'tasks', 'parallel', 'turns', 'minutes']) ||
      !Array.isArray(saved.draft.tasks) || saved.draft.tasks.length > planLimits.tasks ||
      !saved.draft.tasks.every(task => exact(task, ['name', 'scope', 'after'])) ||
      draftPlanProblem(saved.draft, planLimits.parallel)) throw unavailable();
  return saved.draft;
}

/** A focused PC can explicitly keep an outline, not a run. No provider or task operations enter this boundary. */
export class LeadDrafts {
  readonly #path: string;
  #enabled = false;
  #epoch = 0;
  #busy = false;

  constructor(private readonly profile: string, private readonly focused: () => boolean, private readonly review: () => GoalReview) {
    this.#path = join(profile, draftFile);
  }

  async handle(action: unknown, revision?: unknown): Promise<FleetPlanDraft | undefined> {
    if (!this.focused()) throw unavailable();
    if (action === 'enable' || action === 'disable') {
      this.#enabled = action === 'enable';
      this.#epoch++;
      return;
    }
    if (!this.#enabled || this.#busy || (action !== 'save' && action !== 'open' && action !== 'remove')) throw unavailable();
    const epoch = this.#epoch;
    const stillAllowed = () => {
      if (!this.focused() || !this.#enabled || this.#epoch !== epoch) throw unavailable();
    };
    this.#busy = true;
    try {
      if (action === 'save') {
        const draft = this.review().checkedDraft(revision);
        if (!draft) throw unavailable();
        await this.#write(draft, () => {
          stillAllowed();
          if (!this.review().checkedDraft(revision)) throw unavailable();
        });
      } else if (action === 'open') {
        const reopen = this.review().prepareDraftReopen();
        const draft = await this.#read();
        stillAllowed();
        // Invalidate only the old selection and check, never one that arrived during the read.
        if (draft && !reopen()) throw unavailable();
        return draft;
      } else await this.#remove(stillAllowed);
    } finally { this.#busy = false; }
  }

  async #write(draft: FleetPlanDraft, canWrite: () => void) {
    const bytes = Buffer.from(JSON.stringify({ version, draft }), 'utf8');
    if (bytes.length > byteLimit) throw unavailable();
    const temporary = this.#path + '.' + randomUUID() + '.tmp';
    canWrite();
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        canWrite();
        await handle.writeFile(bytes);
        await handle.sync();
      } finally { await handle.close(); }
      canWrite();
      await rename(temporary, this.#path);
    } finally { await unlink(temporary).catch(() => undefined); }
  }

  async #remove(stillAllowed: () => void) {
    const remove = (path: string) => {
      stillAllowed();
      return unlink(path).catch(error => { if (!missing(error)) throw error; });
    };
    // The production profile has a single app instance and #busy excludes active saves.
    // Only the exact names we create can be abandoned files from an interrupted save.
    for (const entry of await readdir(this.profile, { withFileTypes: true })) {
      if (entry.isFile() && stagedDraft.test(entry.name)) await remove(join(this.profile, entry.name));
    }
    await remove(this.#path);
  }

  async #read(): Promise<FleetPlanDraft | undefined> {
    const before = await lstat(this.#path).catch(error => { if (!missing(error)) throw error; });
    if (!before) return;
    if (!before.isFile() || before.nlink !== 1 || before.size > byteLimit) throw unavailable();
    // Do not follow a link swapped in between metadata inspection and opening on platforms that support it.
    const handle = await open(this.#path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const current = await handle.stat();
      if (!current.isFile() || current.nlink !== 1 || current.dev !== before.dev ||
          current.ino !== before.ino || current.size !== before.size) throw unavailable();
      const buffer = Buffer.alloc(byteLimit + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== current.size) throw unavailable();
      return parse(buffer.subarray(0, bytesRead));
    } finally { await handle.close(); }
  }
}
