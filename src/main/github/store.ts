import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { githubLimits, GithubProblem, mergeMethods, workEvents, type GithubWork, type WorkEvent, type WorkItem } from '../../github-work';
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
const steps: WorkItem['step'][] = ['waiting', 'checks', 'merging', 'merged'];

function item(value: unknown): WorkItem | undefined {
  const { number, title, url, branch, base, head, step } = (value ?? {}) as WorkItem;
  if (!pullNumber(number) || typeof title !== 'string' || !line(url, 1000) || !line(branch, 1000) || !line(base, 1000) || !commitId.test(head) || !steps.includes(step)) return;
  return { number, title, url, branch, base, head, step };
}

function work(value: unknown): GithubWork | undefined {
  const saved = (value ?? {}) as GithubWork;
  if (!line(saved.id, 64) || saved.kind !== 'merge' || !line(saved.folder) || !line(saved.repo, 400) || !mergeMethods.includes(saved.method) || !['working', 'stopped', 'done'].includes(saved.state)
    || !Array.isArray(saved.items) || !saved.items.length || !whole(saved.at) || saved.at >= saved.items.length || !whole(saved.createdAt)) return;
  const items = saved.items.map(item);
  if (items.some(found => !found)) return;
  const log = (Array.isArray(saved.log) ? saved.log : []).filter((entry): entry is WorkEvent => whole(entry?.at) && workEvents.includes(entry.kind)).slice(-githubLimits.log)
    .map(({ at, number, kind, detail }) => ({ at, kind, ...(pullNumber(number) ? { number } : {}), ...(line(detail, 1000) ? { detail } : {}) }));
  return { id: saved.id, kind: saved.kind, folder: saved.folder, repo: saved.repo, method: saved.method, state: saved.state, items: items as WorkItem[], at: saved.at,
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
