import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { planLimits, previewPlan, type FleetPlan, type FleetPlanDraft } from '../../fleet-plan';
import { checkedPlanDisplayDeadline, type FleetCheckedPlanPreview, type FleetGoalCheckResult } from '../../fleet-types';
import { execFile } from 'node:child_process';
import { Workspace } from '../workspace';
import { protectedGit } from '../git-policy';

export interface GoalPin { folder: string; workspaceId: string; commit: string }
export type CheckedGoal = { plan: FleetPlan; pin: GoalPin; model: string; waves: number[][] };

const stale = () => new Error('The project or plan changed. Check it again on this PC.');
const invalid = () => new Error('Choose the root of a local Git project with a first commit.');

/** Ignore inherited repository, index, credential and tool settings. Only run fixed local Git plumbing. `cause` holds what Git said, which can name local paths, and `stdout` what it printed before it ended. Read as `latin1`, every byte of a file survives. `input` is what Git reads as its standard input. */
export function projectGit(folder: string, linked = false, extra: Record<string, string> = {}, encoding: 'utf8' | 'latin1' = 'utf8') {
  // Windows workers can preserve mixed-case keys in a case-sensitive environment.
  const names = Object.keys(process.env);
  const read = (key: string) => process.env[key] ?? process.env[names.find(name => name.toUpperCase() === key.toUpperCase()) ?? key];
  // Git for Windows translates /dev/null itself; Node's native device path is not Git's sentinel.
  // GIT_NO_LAZY_FETCH is what --no-lazy-fetch sets. Git before 2.44, as macOS and many Linux systems have, refuses that
  // option but ignores the variable, and protocol.allow=never already keeps it from fetching anything.
  if (Object.keys(extra).some(key => !/^GIT_(INDEX_FILE|(AUTHOR|COMMITTER)_(NAME|EMAIL))$/.test(key))) throw invalid();
  const env = { PATH: read('PATH'), SystemRoot: read('SystemRoot'), TEMP: read('TEMP'), TMP: read('TMP'),
    GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '', LC_ALL: 'C', ...extra };
  const flags = ['-C', folder,
    ...(linked ? [] : ['--git-dir=' + join(folder, '.git')]), '--work-tree=' + folder,
    '-c', 'core.sparseCheckout=false',
    // Worker copies sit deep in Pagoda's data folder. Git for Windows needs this for paths over 260 characters.
    '-c', 'core.longpaths=true'];
  const run = (args: string[], input?: Buffer) => new Promise<string>((resolve, reject) => {
    const child = execFile('git', [...flags, ...args], { env, windowsHide: true, timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024, encoding }, (error, stdout, stderr) => error ? reject(Object.assign(invalid(), { cause: stderr, code: error.code, stdout })) : resolve(stdout));
    // Git may end before it has read everything. Its exit code says why.
    if (input) child.stdin!.on('error', () => {}).end(input);
  });
  return (args: string[], input?: Buffer) => protectedGit(run, args, folder, input, linked);
}

/** Inspect metadata only. Never follow a link to a different project or accept a parent repository. */
export async function pinProject(plan: FleetPlan, previous?: GoalPin): Promise<GoalPin> {
  const workspace = await Workspace.open(plan.folder, previous?.workspaceId);
  if (relative(plan.folder, workspace.directory) !== '') throw invalid();
  const gitDir = await lstat(join(workspace.directory, '.git')).catch(() => undefined);
  if (!gitDir?.isDirectory() || gitDir.isSymbolicLink()) throw invalid();
  const git = projectGit(workspace.directory);
  const commit = (await git(['rev-parse', '--verify', 'HEAD^{commit}']).catch(() => '')).trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw invalid();
  if (previous && (previous.folder !== workspace.directory || previous.commit !== commit)) throw stale();
  for (const [index, { scope }] of plan.tasks.entries()) {
    const target = await workspace.resolve(scope).catch(() => undefined);
    const entry = target?.stat?.isDirectory() && await git(['ls-tree', '-dz', commit, '--', ':(literal)' + scope]).catch(() => '');
    if (!entry || !entry.startsWith('040000 tree ') || !entry.endsWith('\t' + scope + '\0')) {
      throw new Error('Choose a committed folder in this project for task ' + (index + 1) + '.');
    }
  }
  return { folder: workspace.directory, workspaceId: workspace.id, commit };
}

const exact = (value: unknown, keys: string[]) => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

/** Never spread renderer fields into a task request. Only the main process retains the plan. */
function parsePlan(input: unknown, slots: number) {
  const plan = input as FleetPlan;
  if (!exact(plan, ['goal', 'folder', 'tasks', 'parallel', 'turns', 'minutes']) || !Array.isArray(plan.tasks)
    || plan.tasks.length > planLimits.tasks || !plan.tasks.every(part => exact(part, ['name', 'scope', 'after']))) throw stale();
  const waves = previewPlan(plan, slots).waves;
  return { plan: structuredClone(plan), waves };
}

type Receipt = CheckedGoal & { id: string; displayRevision: string; expires: number };

/** A PC-only, single-use review. No calls to a provider or project until the owner chooses Check. */
export class GoalReview {
  #selected?: string;
  #sequence = 0;
  #receipt?: Receipt;

  constructor(private readonly capacity: () => number, private readonly models: () => Promise<string[]>,
    private readonly now = Date.now) {}

  /** The folder the owner chose in this window's picker, if any. */
  get selected() { return this.#selected; }

  picked(folder?: string) {
    this.#selected = folder;
    this.cancel();
  }

  cancel() {
    this.#receipt = undefined;
    this.#sequence++;
  }

  /** Project only a current completed check, without returning its one-use receipt. */
  checkedPlanPreview(): FleetCheckedPlanPreview | undefined {
    const receipt = this.#receipt;
    if (!receipt || receipt.plan.folder !== this.#selected || !checkedPlanDisplayDeadline(this.now(), receipt.expires)) return;
    return {
      displayRevision: receipt.displayRevision, taskCount: receipt.plan.tasks.length,
      parallel: receipt.plan.parallel, validUntil: receipt.expires,
    };
  }

  /** Save only the exact current outline. An outline carries no workspace, model, pin or approval. */
  checkedDraft(displayRevision: unknown): FleetPlanDraft | undefined {
    const receipt = this.#receipt;
    if (!receipt || !displayRevision || receipt.displayRevision !== displayRevision || !this.checkedPlanPreview()) return;
    const { goal, tasks, parallel, turns, minutes } = receipt.plan;
    return structuredClone({ goal, tasks, parallel, turns, minutes });
  }

  /** A disk read cannot revoke a project selected or a receipt completed after the read started. */
  prepareDraftReopen(): () => boolean {
    const sequence = this.#sequence;
    const receipt = this.#receipt;
    return () => {
      if (this.#sequence !== sequence || this.#receipt !== receipt) return false;
      this.picked();
      return true;
    };
  }

  async check(input: unknown, model: unknown): Promise<FleetGoalCheckResult> {
    this.#receipt = undefined;
    const sequence = ++this.#sequence;
    const { plan, waves } = parsePlan(input, this.capacity());
    if (!this.#selected || plan.folder !== this.#selected) throw stale();
    if (typeof model !== 'string' || model.length > 180 || !/^[a-z0-9][a-z0-9._/-]*$/i.test(model)
      || /(?:^|[./_-])cloud(?:$|[./_-])/i.test(model) || model.includes('..')) throw new Error('Choose an installed local model.');
    const pin = await pinProject(plan);
    if (sequence !== this.#sequence) throw stale();
    if (!(await this.models()).includes(model)) throw new Error('Choose a model currently loaded in LM Studio.');
    if (sequence !== this.#sequence) throw stale();
    const id = randomUUID(), displayRevision = randomUUID();
    this.#receipt = { id, displayRevision, plan, waves, model, pin, expires: this.now() + 120_000 };
    return { id, commit: pin.commit, displayRevision };
  }

  async take(id: unknown): Promise<CheckedGoal> {
    const receipt = this.#receipt;
    this.#receipt = undefined;
    const sequence = this.#sequence;
    if (!receipt || receipt.id !== id || this.now() >= receipt.expires) throw stale();
    const { pin, plan, model, waves } = receipt;
    await pinProject(plan, pin);
    if (sequence !== this.#sequence || !(await this.models()).includes(model)) throw stale();
    if (sequence !== this.#sequence || this.now() >= receipt.expires || this.capacity() < plan.parallel) throw stale();
    return { pin, plan, model, waves };
  }
}
