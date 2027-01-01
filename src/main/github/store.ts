import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { githubLimits, GithubProblem, mergeMethods, workEvents, workKinds, workSteps, type GithubWork, type WorkEvent, type WorkItem, type WorkModel } from '../../github-work';
import { spendCapFromUsd } from '../../fleet-types';
import { isKeylessProvider, keyedConnections } from '../../shared';
import type { Repo } from '../fleet/github';
import { commitId, pullNumber } from './pulls';

/** A project the owner turned pull requests on for. Both repositories are kept, so a changed remote needs a new yes. */
export interface SavedProject { folder: string; workspaceId: string; base: Repo; push: Repo }
export interface SavedGithub { projects: SavedProject[]; works: GithubWork[] }

const line = (value: unknown, limit = 4096): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit;
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const repo = (value: unknown): value is Repo => {
  const { host, owner, name } = (value ?? {}) as Repo;
  return [host, owner, name].every(part => line(part, 200) && /^\w[\w.-]*$/.test(part));
};

/** A provider, a model and a cap that Fleet would take, or nothing. */
export function readModel(value: unknown): WorkModel | undefined {
  const { provider, model, spendCapUsd } = (value ?? {}) as WorkModel;
  if (provider !== 'any' && !isKeylessProvider(provider) && !(keyedConnections as readonly unknown[]).includes(provider)) return;
  if (typeof model !== 'string' || !model.trim() || model.length > 256 || /\p{Cc}/u.test(model)) return;
  if (spendCapUsd !== undefined) { try { if (spendCapFromUsd(spendCapUsd) === undefined) return; } catch { return; } }
  return { provider, model: model.trim(), ...(spendCapUsd !== undefined ? { spendCapUsd } : {}) };
}

function item(value: unknown): WorkItem | undefined {
  const { number, title, url, branch, base, head, step, attempt, task, start, commit, previous, expected, merge, updates, allowed, against } = (value ?? {}) as WorkItem;
  if (!pullNumber(number) || typeof title !== 'string' || !line(url, 1000) || !line(branch, 1000) || !line(base, 1000) || !commitId.test(head) || !workSteps.includes(step)) return;
  const ids = { start, commit, previous, allowed, against, ...(merge ? { onto: merge.onto, marked: merge.marked } : {}) };
  if (Object.values(ids).some(id => id !== undefined && !commitId.test(id)) || [attempt, expected, updates].some(count => count !== undefined && !whole(count)) || (task !== undefined && !line(task, 64))) return;
  if (merge && (!commitId.test(merge.onto) || !commitId.test(merge.marked) || !Array.isArray(merge.files) || !merge.files.every(path => line(path)))) return;
  if ((step === 'fixing' && (!task || !start)) || ((step === 'review' || step === 'pushing') && !commit)) return;
  return { number, title, url, branch, base, head, step, ...(attempt ? { attempt } : {}), ...(task ? { task } : {}), ...(start ? { start } : {}), ...(commit ? { commit } : {}), ...(previous ? { previous } : {}), ...(expected ? { expected } : {}),
    ...(merge ? { merge: { onto: merge.onto, marked: merge.marked, files: merge.files } } : {}), ...(updates ? { updates } : {}), ...(allowed ? { allowed } : {}), ...(against ? { against } : {}) };
}

function work(value: unknown): GithubWork | undefined {
  const saved = (value ?? {}) as GithubWork;
  if (!line(saved.id, 64) || !workKinds.includes(saved.kind) || !line(saved.folder) || !line(saved.repo, 400) || !['working', 'review', 'stopped', 'done'].includes(saved.state)
    || !Array.isArray(saved.items) || !saved.items.length || !whole(saved.at) || saved.at >= saved.items.length || !whole(saved.createdAt)) return;
  const use = readModel(saved.use), { method, attempts } = saved;
  const helped = use && whole(attempts) && attempts > 0 && attempts <= githubLimits.attempts;
  if (saved.kind !== 'merge' && (use || attempts !== undefined || saved.kind === 'fix') && !helped) return;
  if (saved.kind !== 'fix' && (!method || !mergeMethods.includes(method))) return;
  const items = saved.items.map(item);
  if (items.some(found => !found) || saved.state === 'review' && !['review', 'asking'].includes(items[saved.at]!.step)) return;
  const log = (Array.isArray(saved.log) ? saved.log : []).filter((entry): entry is WorkEvent => whole(entry?.at) && workEvents.includes(entry.kind)).slice(-githubLimits.log)
    .map(({ at, number, kind, detail }) => ({ at, kind, ...(pullNumber(number) ? { number } : {}), ...(line(detail, 1000) ? { detail } : {}) }));
  return { id: saved.id, kind: saved.kind, folder: saved.folder, repo: saved.repo, ...(method ? { method } : {}), ...(use ? { use } : {}), ...(whole(attempts) ? { attempts } : {}),
    ...(saved.each === true ? { each: true as const } : {}), ...(saved.mainless === true ? { mainless: true as const } : {}), ...(whole(saved.mainChecks) ? { mainChecks: saved.mainChecks } : {}), state: saved.state, items: items as WorkItem[], at: saved.at,
    ...(line(saved.problem, 2000) ? { problem: saved.problem } : {}), ...(saved.again === true ? { again: true as const } : {}), log, createdAt: saved.createdAt };
}

/** Projects and work in one file. What can't be read stops everything that would write over it. */
export class GithubStore {
  readonly #file: string;
  #writes: Promise<unknown> = Promise.resolve();
  #readable = true;
  constructor(private readonly directory: string) { this.#file = join(directory, 'github.json'); }

  async load(): Promise<SavedGithub> {
    let text: string;
    try { text = await readFile(this.#file, 'utf8'); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#readable = false;
      return { projects: [], works: [] };
    }
    try {
      const data = JSON.parse(text) as { version?: unknown; projects?: unknown; works?: unknown };
      if (data?.version !== 1 || !Array.isArray(data.projects) || !Array.isArray(data.works)) throw new Error('Unknown format');
      const projects = data.projects.filter((project: SavedProject) => line(project?.folder) && isAbsolute(project.folder) && line(project.workspaceId, 200) && repo(project.base) && repo(project.push))
        .map(({ folder, workspaceId, base, push }: SavedProject) => ({ folder, workspaceId, base, push }));
      return { projects, works: data.works.flatMap(value => work(value) ?? []) };
    } catch {
      this.#readable = false;
      return { projects: [], works: [] };
    }
  }

  check() { if (!this.#readable) throw new GithubProblem('unreadable'); }

  save(data: SavedGithub): Promise<void> {
    this.check();
    const contents = JSON.stringify({ version: 1, ...data }, null, 2);
    const write = this.#writes.then(async () => {
      await mkdir(this.directory, { recursive: true });
      const temporary = this.#file + '.' + randomUUID() + '.tmp';
      try {
        const file = await open(temporary, 'wx', 0o600);
        try { await file.writeFile(contents, 'utf8'); await file.sync(); } finally { await file.close(); }
        await rename(temporary, this.#file);
      } catch (error) { await rm(temporary, { force: true }).catch(() => undefined); throw error; }
    });
    this.#writes = write.catch(() => undefined);
    return write;
  }
}
