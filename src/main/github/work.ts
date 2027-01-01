import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { githubLimits, GithubProblem, issueText, readIssue, type GithubStatus, type GithubWork, type MergeMethod, type PullList, type WorkEvent, type WorkItem } from '../../github-work';
import { projectRepos, sameRepo, shortName, type ProjectRepos } from '../fleet/github';
import { Workspace } from '../workspace';
import { ghReason, listPulls, mergePull, pullNumber, repoRules, viewPull, type PullView } from './pulls';
import { GithubStore, type SavedProject } from './store';

/** What the owner's yes is about before anything merges. */
export interface MergeQuestion { repo: string; pull: PullView; method: MergeMethod; /** Merge later, once its checks have passed. */ wait: boolean; deletes: boolean }

export interface GithubOptions {
  /** Orbit's data folder. */
  directory: string;
  changed?: () => void;
  onError?: (error: unknown) => void;
  now?: () => number;
  /** How long to wait before GitHub is asked again. */
  pollMs?: number;
  /** Throws when the owner keeps this folder read-only. */
  allowed?: (folder: { id: string; directory: string }) => void;
}

/** The work stops here, and the owner reads why. `again` says that it can go on from the same place. */
class Stop extends Error {
  constructor(message: string, readonly again: boolean) { super(message); }
}
const stop = (again: boolean, ...issue: ConstructorParameters<typeof GithubProblem>) => new Stop(issueText(...issue), again);

/** A missing program or sign-in doesn't come back by waiting. */
const fixable = (error: unknown) => Boolean(error instanceof Error && readIssue(error.message)?.issue.startsWith('gh_'));

/** What a step leads to: the next step at once, another look later, or the end of this pull request. */
type Next = 'on' | 'wait' | 'finished';
interface Clock { since: number; head?: string }

/**
 * Works on pull requests with the owner's own gh and Git. Orbit's code takes each step. No model decides one, and what
 * GitHub sends, such as titles and check names, is only ever shown or compared.
 */
export class GithubWorks {
  readonly #store: GithubStore;
  readonly #now: () => number;
  #projects: SavedProject[] = [];
  #works: GithubWork[] = [];
  readonly #running = new Map<string, { controller: AbortController; done: Promise<void> }>();
  /** Folders with a question open, so two can't start at once. */
  readonly #asking = new Set<string>();
  /** When a wait began. Kept in memory: after a restart the owner starts it again. */
  readonly #clocks = new Map<string, Clock>();
  #disposed = false;

  constructor(private readonly options: GithubOptions) {
    this.#store = new GithubStore(options.directory);
    this.#now = options.now ?? Date.now;
  }

  async load() {
    const { projects, works } = await this.#store.load();
    this.#projects = projects;
    this.#works = works;
    // Nothing goes on by itself after a restart. The owner looks at it first.
    for (const work of works) if (work.state === 'working') this.#stopped(work, issueText('restarted'), true);
  }

  get busy() { return this.#running.size > 0; }

  status(): GithubStatus {
    return structuredClone({ projects: this.#projects.map(({ folder, base }) => ({ folder, repo: shortName(base) })), works: this.#works });
  }

  /** The owner turns this on once for each project. `confirm` is a prompt on this PC. */
  async enable(folder: unknown, confirm: (repos: ProjectRepos, folder: string) => Promise<boolean>): Promise<boolean> {
    this.#store.check();
    if (typeof folder !== 'string' || !folder) throw new GithubProblem('pick');
    const workspace = await Workspace.open(folder);
    const marker = await lstat(join(workspace.directory, '.git')).catch(() => undefined);
    if (!marker?.isDirectory()) throw new GithubProblem('root');
    this.options.allowed?.(workspace);
    const repos = await projectRepos(workspace.directory);
    const others = this.#projects.filter(project => project.folder !== workspace.directory);
    if (others.length >= githubLimits.projects) throw new GithubProblem('full', githubLimits.projects);
    if (!await confirm(repos, workspace.directory)) return false;
    this.#projects = [...this.#projects.filter(project => project.folder !== workspace.directory), { folder: workspace.directory, workspaceId: workspace.id, base: repos.base, push: repos.push }];
    await this.#save();
    return true;
  }

  async disable(folder: unknown) {
    for (const work of this.#works) if (work.folder === folder && work.state === 'working') await this.cancel(work.id);
    this.#projects = this.#projects.filter(project => project.folder !== folder);
    this.#works = this.#works.filter(work => work.folder !== folder);
    await this.#save();
  }

  /** The project as the owner allowed it. Another folder in its place or another repository behind its remotes needs a new yes. */
  async #open(folder: unknown): Promise<ProjectRepos & { folder: string }> {
    const project = this.#projects.find(item => item.folder === folder);
    if (!project) throw new GithubProblem('off');
    const workspace = await Workspace.open(project.folder, project.workspaceId);
    if (relative(project.folder, workspace.directory)) throw new GithubProblem('moved');
    this.options.allowed?.(workspace);
    const repos = await projectRepos(project.folder);
    if (!sameRepo(repos.base, project.base) || !sameRepo(repos.push, project.push)) throw new GithubProblem('moved');
    return { ...repos, folder: project.folder };
  }

  /** Asks GitHub. Nothing there or here changes. */
  async list(folder: unknown): Promise<PullList> {
    const repos = await this.#open(folder);
    return listPulls(repos.folder, repos);
  }

  /** Why this can't be merged now, whatever its checks say. */
  #refusal(pull: PullView): GithubProblem | undefined {
    if (pull.state !== 'OPEN') return new GithubProblem('closed', pull.number);
    if (pull.draft) return new GithubProblem('draft', pull.number);
    if (pull.merge === 'conflict') return new GithubProblem('conflict', pull.number);
    if (pull.review === 'changes') return new GithubProblem('review_changes', pull.number);
    if (pull.review === 'needed') return new GithubProblem('review_needed', pull.number);
    if (pull.merge === 'behind') return new GithubProblem('behind', pull.number);
    if (pull.checks.state === 'failed') return new GithubProblem('checks_failed', pull.number, pull.checks.failed.slice(0, 5).join(', '));
  }

  /** Refuses a second piece of work in one project, also while the first one's question is still open. */
  async #alone<T>(folder: string, ask: () => Promise<T>): Promise<T> {
    if (this.#asking.has(folder) || this.#works.some(work => work.folder === folder && work.state === 'working')) throw new GithubProblem('busy');
    this.#asking.add(folder);
    try { return await ask(); } finally { this.#asking.delete(folder); }
  }

  /**
   * Merge one pull request, now or once its checks have passed. The yes is for the commit that `confirm` shows. If anyone
   * pushes another one, Orbit stops.
   */
  async merge(folder: unknown, input: { number?: unknown; head?: unknown; method?: unknown; wait?: unknown }, confirm: (question: MergeQuestion) => Promise<boolean>): Promise<boolean> {
    this.#store.check();
    const { number, head, method, wait } = input ?? {};
    if (!pullNumber(number)) throw new GithubProblem('pick');
    const repos = await this.#open(folder);
    return this.#alone(repos.folder, async () => {
      const [pull, rules] = await Promise.all([viewPull(repos, number), repoRules(repos.base)]);
      const chosen = rules.methods.find(item => item === method);
      if (!chosen) throw new GithubProblem('method');
      if (pull.head !== head) throw new GithubProblem('changed', number);
      const problem = this.#refusal(pull) ?? (wait === true ? undefined : pull.checks.state === 'running' ? new GithubProblem('checks_running', number)
        : pull.merge === 'blocked' ? new GithubProblem('blocked', number) : undefined);
      if (problem) throw problem;
      if (!await confirm({ repo: shortName(repos.base), pull, method: chosen, wait: wait === true, deletes: rules.deletes })) return false;
      // A repository without checks is fine when the owner merges now, because the question said so. Waiting for them needs some.
      const work = this.#add(repos, chosen, [pull]);
      if (wait !== true && pull.checks.state === 'none') this.#unchecked.add(work.id);
      await this.#start(work);
      return true;
    });
  }
  /** Work whose yes covered a commit without any checks. */
  readonly #unchecked = new Set<string>();

  #add(repos: ProjectRepos & { folder: string }, method: MergeMethod, pulls: PullView[]): GithubWork {
    const work: GithubWork = { id: randomUUID(), kind: 'merge', folder: repos.folder, repo: shortName(repos.base), method, state: 'working', at: 0, log: [], createdAt: this.#now(),
      items: pulls.map(({ number, title, url, branch, base, head }) => ({ number, title, url, branch, base, head, step: 'waiting' })) };
    this.#log(work, 'started');
    // One card for each project: what ended earlier makes room.
    this.#works = [...this.#works.filter(item => item.folder !== repos.folder), work].slice(-githubLimits.works);
    return work;
  }

  /** Go on with work that stopped. Its yes still holds, for the same commits only. */
  async resume(id: unknown) {
    this.#store.check();
    const work = this.#find(id);
    if (work.state !== 'stopped' || !work.again) throw new GithubProblem('gone');
    await this.#alone(work.folder, async () => {
      await this.#open(work.folder);
      if (!this.#works.includes(work) || work.state !== 'stopped') throw new GithubProblem('gone');
      work.state = 'working';
      delete work.problem; delete work.again;
      const item = work.items[work.at]!;
      if (item.step === 'merging') item.step = 'waiting';
      this.#log(work, 'continued');
      await this.#start(work);
    });
  }

  /** The owner stops it. What was already merged or pushed stays. */
  async cancel(id: unknown) {
    const work = this.#find(id);
    const running = this.#running.get(work.id);
    running?.controller.abort();
    await running?.done;
    this.#works = this.#works.filter(item => item !== work);
    await this.#save();
    this.#changed();
  }

  #find(id: unknown) {
    const work = this.#works.find(item => item.id === id);
    if (!work) throw new GithubProblem('gone');
    return work;
  }

  async #start(work: GithubWork) {
    await this.#save();
    if (this.#disposed) return;
    for (const key of [...this.#clocks.keys()]) if (key.startsWith(work.id)) this.#clocks.delete(key);
    const controller = new AbortController();
    const done = this.#drive(work, controller.signal).catch(error => this.options.onError?.(error)).finally(() => { this.#running.delete(work.id); this.#changed(); });
    this.#running.set(work.id, { controller, done });
    this.#changed();
  }

  async #drive(work: GithubWork, signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted && work.state === 'working') {
      let next: Next;
      try {
        next = await this.#step(work, work.items[work.at]!, signal);
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof Stop || error instanceof GithubProblem) { this.#stopped(work, error.message, error instanceof Stop ? error.again : true); await this.#save(); return; }
        // A lost connection, or GitHub having a bad minute. Nothing is repeated that could count twice: each step looks first.
        if (!fixable(error) && ++failures < githubLimits.failures) next = 'wait';
        else { this.#stopped(work, fixable(error) ? ghReason(error) : issueText('offline', ghReason(error)), true); await this.#save(); return; }
      }
      if (next === 'finished') {
        if (work.at + 1 < work.items.length) work.at++;
        else work.state = 'done';
        await this.#save();
        this.#changed();
      } else if (next === 'wait') {
        await delay(this.options.pollMs ?? 30_000, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  /** How long this has gone on for the same commit. */
  #waited(work: GithubWork, item: WorkItem, what: string) {
    const key = work.id + ' ' + item.number + ' ' + what, clock = this.#clocks.get(key);
    if (clock?.head === item.head) return this.#now() - clock.since;
    this.#clocks.set(key, { since: this.#now(), head: item.head });
    return 0;
  }
  #forget(work: GithubWork, item: WorkItem, what: string) { this.#clocks.delete(work.id + ' ' + item.number + ' ' + what); }

  async #step(work: GithubWork, item: WorkItem, signal: AbortSignal): Promise<Next> {
    const repos = await this.#open(work.folder);
    const pull = await viewPull(repos, item.number);
    signal.throwIfAborted();
    if (pull.state === 'MERGED') {
      // Merged here with its answer lost, or by someone else. Both are what the owner wanted, if it is the same commit.
      if (pull.head !== item.head) throw stop(false, 'changed', item.number);
      this.#to(item, 'merged');
      this.#log(work, 'merged', item);
      return 'finished';
    }
    if (pull.state !== 'OPEN') throw stop(false, 'closed', item.number);
    if (pull.head !== item.head) throw stop(false, 'changed', item.number);
    if (pull.base !== item.base) throw stop(false, 'retargeted', item.number);
    // GitHub has its own queue for some repositories. It took the pull request and merges it when its turn comes.
    if (item.step === 'merging') {
      if (pull.checks.state === 'failed') throw this.#failed(pull);
      if (this.#waited(work, item, 'merging') > githubLimits.waitMs) throw stop(true, 'checks_slow', item.number, githubLimits.waitMs / 3_600_000);
      return 'wait';
    }
    this.#to(item, 'checks');
    const problem = this.#refusal(pull);
    if (problem) throw new Stop(problem.message, true);
    if (!this.#checked(work, item, pull)) return 'wait';
    return this.#mergeNow(work, item, pull, repos, signal);
  }

  #failed(pull: PullView) { return stop(true, 'checks_failed', pull.number, pull.checks.failed.slice(0, 5).join(', ')); }

  /** Whether every check has passed. Stops when they failed, never started or took too long. */
  #checked(work: GithubWork, item: WorkItem, pull: PullView): boolean {
    const { state } = pull.checks;
    if (state === 'failed') throw this.#failed(pull);
    if (state === 'passed') return true;
    if (state === 'none') {
      if (this.#unchecked.has(work.id)) return true;
      if (this.#waited(work, item, 'none') > githubLimits.noChecksMs) throw stop(true, 'checks_none', item.number);
      return false;
    }
    if (this.#waited(work, item, 'checks') > githubLimits.waitMs) throw stop(true, 'checks_slow', item.number, githubLimits.waitMs / 3_600_000);
    return false;
  }

  async #mergeNow(work: GithubWork, item: WorkItem, pull: PullView, repos: ProjectRepos, signal: AbortSignal): Promise<Next> {
    if (pull.merge !== 'ready') {
      // Right after the last check GitHub can still be working this out. A rule that stays in the way is the owner's to look at.
      if (this.#waited(work, item, 'settle') > githubLimits.settleMs) throw stop(true, pull.merge === 'blocked' ? 'blocked' : 'unsettled', item.number);
      return 'wait';
    }
    this.#forget(work, item, 'settle');
    signal.throwIfAborted();
    try {
      await mergePull(repos, item.number, item.head, work.method);
    } catch (error) {
      // The answer can be lost after GitHub did it, so GitHub has the last word.
      const now = await viewPull(repos, item.number).catch(() => undefined);
      if (now?.state !== 'MERGED') throw stop(true, 'refused', item.number, ghReason(error));
      return 'on';
    }
    this.#to(item, 'merging');
    await this.#save();
    return 'on';
  }

  #to(item: WorkItem, step: WorkItem['step']) {
    if (item.step === step) return;
    item.step = step;
    this.#changed();
  }

  #stopped(work: GithubWork, problem: string, again: boolean) {
    work.state = 'stopped';
    work.problem = problem;
    if (again) work.again = true; else delete work.again;
    this.#log(work, 'stopped', work.items[work.at], problem);
  }

  #log(work: GithubWork, kind: WorkEvent['kind'], item?: WorkItem, detail?: string) {
    work.log = [...work.log, { at: this.#now(), kind, ...(item ? { number: item.number } : {}), ...(detail ? { detail: detail.slice(0, 1000) } : {}) }].slice(-githubLimits.log);
  }

  #save() { return this.#store.save({ projects: this.#projects, works: this.#works }); }
  #changed() { this.options.changed?.(); }

  async dispose() {
    this.#disposed = true;
    const running = [...this.#running.values()];
    for (const { controller } of running) controller.abort();
    await Promise.allSettled(running.map(item => item.done));
  }
}
