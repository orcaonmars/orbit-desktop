import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { githubLimits, GithubProblem, issueText, readIssue, type GithubStatus, type GithubWork, type MergeMethod, type PullList, type PushReview, type WorkEvent, type WorkItem, type WorkModel } from '../../github-work';
import type { FleetTask } from '../../fleet-types';
import { projectRepos, sameRepo, shortName, type ProjectRepos } from '../fleet/github';
import { Workspace } from '../workspace';
import { ghReason, listPulls, mergePull, pullNumber, repoRules, viewPull, type PullView } from './pulls';
import { copyRoot, failedLogs, fetchCommit, pushCommit, readChange, repairGoal, returnGoal, takeWork } from './repair';
import { GithubStore, readModel, type SavedProject } from './store';

/** What the owner's yes is about before anything merges. */
export interface MergeQuestion { repo: string; pull: PullView; method: MergeMethod; /** Merge later, once its checks have passed. */ wait: boolean; deletes: boolean }

/** The Fleet tasks that change files for this work. Each one has its own copy of the project. */
export interface PullWorkers {
  start(input: { folder: string; start: string; title: string; goal: string; reference: string } & WorkModel): Promise<string>;
  task(id: string): Pick<FleetTask, 'status' | 'approval' | 'question' | 'worktree'> | undefined;
  /** Goes on with a task that was paused, as after a restart. */
  resume(id: string): unknown;
  /** Ends the task and leaves its copy in Fleet. */
  stop(id: string): unknown;
  /** Ends the task and removes its copy. Its result is a commit by then. */
  end(id: string): Promise<unknown>;
}

export interface GithubOptions {
  workers?: PullWorkers;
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

/** What a step leads to: the next step at once, another look later, a question for the owner, or the end of this pull request. `soon` looks only at this PC. */
type Next = 'on' | 'wait' | 'soon' | 'ask' | 'finished';
const fixMessage = 'Fix failed checks';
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
    if (this.#asking.has(folder) || this.#works.some(work => work.folder === folder && (work.state === 'working' || work.state === 'review'))) throw new GithubProblem('busy');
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
      const work = this.#add(repos, { kind: 'merge', method: chosen }, [pull]);
      if (wait !== true && pull.checks.state === 'none') this.#unchecked.add(work.id);
      await this.#start(work);
      return true;
    });
  }
  /** Work whose yes covered a commit without any checks. */
  readonly #unchecked = new Set<string>();

  /**
   * Have a model fix the failed checks of one pull request. Each fix waits for the owner before it is pushed. Then the checks
   * run again, and the next attempt starts if they still fail.
   */
  async fix(folder: unknown, input: { number?: unknown; head?: unknown; use?: unknown; attempts?: unknown }) {
    this.#store.check();
    const { number, head, attempts } = input ?? {}, use = readModel(input?.use);
    if (!pullNumber(number)) throw new GithubProblem('pick');
    if (typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 1 || attempts > githubLimits.attempts) throw new GithubProblem('attempts', githubLimits.attempts);
    if (!use) throw new GithubProblem('model');
    const repos = await this.#open(folder);
    await this.#alone(repos.folder, async () => {
      const pull = await viewPull(repos, number);
      if (pull.head !== head) throw new GithubProblem('changed', number);
      if (pull.state !== 'OPEN') throw new GithubProblem('closed', number);
      if (pull.fork) throw new GithubProblem('fork', number);
      if (pull.checks.state !== 'failed') throw new GithubProblem('no_failure', number);
      await this.#start(this.#add(repos, { kind: 'fix', use, attempts }, [pull]));
    });
  }

  #add(repos: ProjectRepos & { folder: string }, how: Pick<GithubWork, 'kind' | 'method' | 'use' | 'attempts'>, pulls: PullView[]): GithubWork {
    const work: GithubWork = { id: randomUUID(), ...how, folder: repos.folder, repo: shortName(repos.base), state: 'working', at: 0, log: [], createdAt: this.#now(),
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
      // A task that ended without a result is replaced by a new one. One that the owner let go on in Fleet is still used.
      if (item.step === 'fixing' && !this.#live(item)) { item.step = 'waiting'; delete item.task; if (item.attempt) item.attempt--; }
      else if (item.step === 'fixing' && this.#live(item)?.status === 'paused') this.options.workers?.resume(item.task!);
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
    const item = work.items[work.at]!;
    // Its copy stays in Fleet, where the owner can keep or discard it.
    if (item.step === 'fixing' && item.task && !['done', 'stopped'].includes(this.options.workers?.task(item.task)?.status ?? 'done')) this.options.workers?.stop(item.task);
    this.#works = this.#works.filter(other => other !== work);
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
    const done = this.#drive(work, controller.signal).catch(error => this.options.onError?.(error)).finally(() => { if (this.#running.get(work.id)?.controller === controller) this.#running.delete(work.id); this.#changed(); });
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
      if (next === 'ask') {
        work.state = 'review';
        await this.#save();
        this.#changed();
      } else if (next === 'finished') {
        if (work.at + 1 < work.items.length) work.at++;
        else work.state = 'done';
        await this.#save();
        this.#changed();
      } else if (next === 'wait' || next === 'soon') {
        const poll = this.options.pollMs ?? 30_000;
        await delay(next === 'soon' ? Math.min(poll, 2000) : poll, undefined, { signal }).catch(() => undefined);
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
    if (item.step === 'fixing') return this.#collect(work, item);
    const repos = await this.#open(work.folder);
    if (item.step === 'pushing') return this.#push(work, item, repos);
    const pull = await viewPull(repos, item.number);
    signal.throwIfAborted();
    // GitHub can take a moment to show a commit that it already has.
    if (pull.state === 'OPEN' && item.previous && pull.head === item.previous && this.#waited(work, item, 'pushed') < githubLimits.settleMs) return 'wait';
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
    if (work.kind === 'fix') {
      if (pull.checks.state === 'failed') return this.#repair(work, item, pull, repos, signal);
      if (!this.#checked(work, item, pull)) return 'wait';
      this.#to(item, 'passed');
      this.#log(work, 'passed', item);
      return 'finished';
    }
    const problem = this.#refusal(pull);
    if (problem) throw new Stop(problem.message, true);
    if (!this.#checked(work, item, pull)) return 'wait';
    return this.#mergeNow(work, item, pull, repos, signal);
  }

  #live(item: WorkItem) {
    const task = item.task ? this.options.workers?.task(item.task) : undefined;
    if (!task?.worktree || task.status === 'stopped') return;
    return task.status === 'needs-attention' && !task.approval && !task.question ? undefined : task;
  }

  /** Starts a worker for the failed checks, once all the others have finished too. */
  async #repair(work: GithubWork, item: WorkItem, pull: PullView, repos: ProjectRepos, signal: AbortSignal): Promise<Next> {
    if (pull.checks.running) {
      if (this.#waited(work, item, 'checks') > githubLimits.waitMs) throw stop(true, 'checks_slow', item.number, githubLimits.waitMs / 3_600_000);
      return 'wait';
    }
    const done = item.attempt ?? 0;
    if (pull.fork) throw stop(false, 'fork', item.number);
    if (!work.use || !this.options.workers) throw stop(false, 'model');
    if (done >= (work.attempts ?? 0)) throw stop(false, 'fix_limit', item.number, done, pull.checks.failed.slice(0, 5).join(', '));
    const reference = await failedLogs(repos.base, pull);
    await fetchCommit(work.folder, repos.pushRemote, item.branch, item.head);
    signal.throwIfAborted();
    await this.#work(work, item, item.head, repairGoal(item.number, done > 0), reference);
    item.attempt = done + 1;
    item.expected = pull.checks.total;
    await this.#save();
    return 'on';
  }

  /** One task in one copy. What keeps it from starting, such as a missing key, is the owner's to fix. */
  async #work(work: GithubWork, item: WorkItem, start: string, goal: string, reference: string) {
    item.task = await this.options.workers!.start({ folder: work.folder, start, title: 'Pull request #' + item.number, goal, reference, ...work.use! })
      .catch(error => { throw new Stop(ghReason(error) || issueText('model'), true); });
    item.start = start;
    this.#to(item, 'fixing');
    this.#log(work, 'fix-started', item);
  }

  /** What the worker left, as one commit that nobody else has yet. */
  async #collect(work: GithubWork, item: WorkItem): Promise<Next> {
    const task = this.#live(item);
    if (!task) throw stop(true, item.task && this.options.workers?.task(item.task)?.worktree ? 'fix_stopped' : 'fix_gone', item.number);
    if (task.status !== 'done') return 'soon';
    const root = await copyRoot(task.worktree!.root, item.number);
    const commit = await takeWork(root, { head: item.head, start: item.start!, parents: [item.head], message: fixMessage, number: item.number })
      .catch(error => { throw new Stop(ghReason(error), true); });
    if (!commit) {
      // Its copy stays in Fleet, where the owner can read why. Going on starts another attempt.
      this.#to(item, 'waiting');
      delete item.task;
      throw stop(true, 'fix_empty', item.number);
    }
    item.commit = commit;
    this.#to(item, 'review');
    this.#log(work, 'fix-ready', item, commit.slice(0, 12));
    return 'ask';
  }

  /** The fix that waits for the owner, with every file it changes. */
  async review(id: unknown): Promise<PushReview> {
    const work = this.#find(id), item = work.items[work.at]!;
    if (work.state !== 'review' || item.step !== 'review' || !item.commit) throw new GithubProblem('review_gone');
    const { head, commit, number, title, branch } = item;
    const change = await readChange(work.folder, head, commit, number);
    if (work.state !== 'review' || item.commit !== commit) throw new GithubProblem('review_gone');
    return { work: work.id, number, title, repo: work.repo, branch, from: head, commit, ...change };
  }

  /** The owner's yes to exactly this commit. `confirm` gets the review again, so the question is about what would really be pushed. */
  async allow(id: unknown, commit: unknown, confirm: (review: PushReview) => Promise<boolean>): Promise<boolean> {
    const review = await this.review(id), work = this.#find(id), item = work.items[work.at]!;
    const same = () => work.state === 'review' && item.commit === commit && this.#works.includes(work) && !this.#asking.has(work.folder);
    if (review.commit !== commit || !same()) throw new GithubProblem('review_gone');
    this.#asking.add(work.folder);
    let yes: boolean;
    try { yes = await confirm(review); } finally { this.#asking.delete(work.folder); }
    if (!yes) return false;
    if (!same() || this.#disposed) throw new GithubProblem('review_gone');
    item.step = 'pushing';
    work.state = 'working';
    this.#log(work, 'fix-allowed', item, item.commit!.slice(0, 12));
    await this.#start(work);
    return true;
  }

  /** The owner wants it done differently. The next worker goes on from this result, and nothing is pushed. */
  async sendBack(id: unknown, commit: unknown, note: unknown) {
    const work = this.#find(id), item = work.items[work.at]!;
    if (typeof note !== 'string' || !note.trim() || note.length > githubLimits.note) throw new GithubProblem('note', githubLimits.note);
    if (work.state !== 'review' || !item.commit || item.commit !== commit || this.#asking.has(work.folder)) throw new GithubProblem('review_gone');
    this.#asking.add(work.folder);
    try {
      const old = item.task;
      await this.#work(work, item, item.commit, returnGoal(item.number, note.trim()), 'Nothing from GitHub goes along this time.');
      if (!this.#works.includes(work)) { this.options.workers!.stop(item.task!); throw new GithubProblem('gone'); }
      if (old) await this.options.workers!.end(old).catch(error => this.options.onError?.(error));
      delete item.commit;
      work.state = 'working';
      this.#log(work, 'fix-returned', item, note.trim());
      await this.#start(work);
    } finally { this.#asking.delete(work.folder); }
  }

  async #push(work: GithubWork, item: WorkItem, repos: ProjectRepos): Promise<Next> {
    if (!item.commit) throw stop(true, 'review_gone');
    const { commit, task } = item;
    try { await pushCommit(work.folder, repos.pushRemote, item.branch, item.head, commit, item.number); } catch (error) {
      // Somebody else's commits make this fix outdated. Any other refusal can be tried again with the same yes.
      if (error instanceof GithubProblem) throw new Stop(error.message, error.issue !== 'changed');
      throw error;
    }
    item.previous = item.head;
    item.head = commit;
    delete item.commit; delete item.task; delete item.start;
    this.#to(item, 'checks');
    this.#log(work, 'pushed', item, commit.slice(0, 12));
    await this.#save();
    if (task) await this.options.workers?.end(task).catch(error => this.options.onError?.(error));
    return 'on';
  }

  #failed(pull: PullView) { return stop(true, 'checks_failed', pull.number, pull.checks.failed.slice(0, 5).join(', ')); }

  /** Whether every check has passed. Stops when they failed, never started or took too long. */
  #checked(work: GithubWork, item: WorkItem, pull: PullView): boolean {
    const { state } = pull.checks;
    if (state === 'failed') throw this.#failed(pull);
    // Right after a push some checks are there before the others. Fewer than last time may mean that more are coming.
    if (state === 'passed') return pull.checks.total >= (item.expected ?? 0) || this.#waited(work, item, 'fewer') > githubLimits.settleMs;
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
      await mergePull(repos, item.number, item.head, work.method!);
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
