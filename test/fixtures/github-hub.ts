import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';
import { createWorktree, finishWorktree } from '../../src/main/fleet/worktree';
import type { PullWorkers } from '../../src/main/github/work';

export interface HubPull { number: number; title: string; branch: string; base: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; draft?: boolean; review?: string; owner?: string; status?: string; mergeable?: string; merged?: string }
export interface HubCheck { __typename?: string; name?: string; workflowName?: string; status?: string; conclusion?: string; startedAt?: string; detailsUrl?: string; context?: string; state?: string }
export interface Hub { pulls: HubPull[]; /** By commit or branch. Anything else has one check that passed. */ checks: Record<string, HubCheck[]>; rules?: Record<string, unknown>; fail?: Record<string, string>;
  signedOut?: boolean; queued?: boolean; loseAnswer?: boolean; logs?: Record<string, string> }

export const check = (name: string, conclusion?: string, run = 1, job = 1, startedAt = '2026-01-01T00:00:00Z'): HubCheck => ({ __typename: 'CheckRun', name, workflowName: 'CI', startedAt,
  status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '', detailsUrl: `https://github.com/museum/receipts/actions/runs/${run}/job/${job}` });

/** A project, a bare repository in the place of GitHub, and a gh program on the PATH that knows only that one. */
export async function openHub() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-github-'))), root = join(directory, 'Receipts'), server = join(directory, 'museum', 'receipts.git'), file = join(directory, 'hub.json');
  const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (...args: string[]) => run(root, ...args), remote = (...args: string[]) => run(server, ...args);
  const read = async (): Promise<Hub> => JSON.parse(await readFile(file, 'utf8'));
  const set = async (change: Partial<Hub>) => { const next = file + '.test'; await writeFile(next, JSON.stringify({ ...await read().catch(() => ({ pulls: [], checks: {} })), ...change })); await rename(next, file); };
  const put = async (path: string, text: string) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
  const head = (branch: string) => remote('rev-parse', 'refs/heads/' + branch);
  for (const folder of [root, server, join(directory, 'data')]) await mkdir(folder, { recursive: true });
  await set({});
  await writeFile(join(directory, 'calls.jsonl'), '');
  // A program on the PATH the way npm puts one there, so Pagoda finds it like the real one.
  const bin = join(directory, 'bin'), script = join(bin, 'node_modules', 'gh', 'cli.js');
  await mkdir(dirname(script), { recursive: true });
  await writeFile(script, `process.argv.splice(2, 0, ${JSON.stringify(directory)}); void import(${JSON.stringify(pathToFileURL(resolve('test/fixtures/github-cli.mjs')).href)});\n`);
  await writeFile(join(bin, 'gh.cmd'), 'SET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\gh\\cli.js" %*\r\n');
  if (process.platform !== 'win32') { await writeFile(join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`); await chmod(join(bin, 'gh'), 0o755); }
  vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
  const slashes = (path: string) => '"' + path.replaceAll('\\', '/') + '"';
  vi.stubEnv('GIT_SSH_COMMAND', [process.execPath, resolve('test/fixtures/git-ssh.mjs'), directory].map(slashes).join(' '));
  vi.stubEnv('GIT_SSH_VARIANT', 'simple');
  git('init', '--quiet', '--initial-branch=main');
  for (const [key, value] of [['user.name', 'Orcaonmars'], ['user.email', '338427511+orcaonmars@users.noreply.github.com'], ['core.autocrlf', 'false']]) git('config', key, value);
  await put('notes.md', 'one\ntwo\nthree\n');
  git('add', '-A'); git('commit', '--quiet', '-m', 'First');
  remote('init', '--quiet', '--bare', '--initial-branch=main');
  git('remote', 'add', 'origin', 'git@github.com:museum/receipts.git');
  git('push', '--quiet', 'origin', 'main');
  /** Commits these files to a branch on the server, from `from`, and leaves the project on main. */
  async function push(branch: string, files: Record<string, string>, from = 'main') {
    git('fetch', '--quiet', 'origin', from);
    git('checkout', '--quiet', '-B', 'temporary', head(from));
    for (const [path, text] of Object.entries(files)) await put(path, text);
    git('add', '-A'); git('commit', '--quiet', '-m', 'Change ' + branch);
    git('push', '--quiet', 'origin', 'temporary:refs/heads/' + branch);
    git('checkout', '--quiet', 'main'); git('branch', '--quiet', '-D', 'temporary');
    return head(branch);
  }
  async function pull(number: number, files: Record<string, string>, more: Partial<HubPull> = {}) {
    const branch = more.branch ?? 'change-' + number, commit = await push(branch, files);
    await set({ pulls: [...(await read()).pulls, { number, title: 'Change ' + number, branch, base: 'main', state: 'OPEN', ...more }] });
    return commit;
  }
  return { directory, root, data: join(directory, 'data'), git, remote, read, set, put, head, push, pull,
    calls: async (what: string) => (await readFile(join(directory, 'calls.jsonl'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as string[]).filter(args => args.join(' ').startsWith(what)),
    close: () => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

type Start = Parameters<PullWorkers['start']>[0];
/** Stands in for Fleet. Copies are real. Each start runs the next step of `script` in its copy. */
export function openTeam(hub: { data: string }, script: ((root: string, input: Start) => Promise<unknown>)[]) {
  const tasks = new Map<string, NonNullable<ReturnType<PullWorkers['task']>>>(), started: Start[] = [], ended: string[] = [], stopped: string[] = [], resumed: string[] = [];
  const workers: PullWorkers = {
    async start(input) {
      const id = 'task-' + (started.length + 1), { worktree } = await createWorktree(input.folder, hub.data, started.length + 'a'.repeat(8), input.title, undefined, input.start);
      started.push(input);
      tasks.set(id, { status: 'running', worktree });
      const result = await script[started.length - 1]?.(worktree.root, input);
      tasks.get(id)!.status = (result ?? 'done') as 'done';
      return id;
    },
    task: id => tasks.get(id), resume: id => { resumed.push(id); tasks.get(id)!.status = 'done'; }, stop: id => { stopped.push(id); tasks.get(id)!.status = 'stopped'; },
    async end(id) { ended.push(id); await finishWorktree(tasks.get(id)!.worktree!, 'x', 'discard'); delete tasks.get(id)!.worktree; },
  };
  return { workers, tasks, started, ended, stopped, resumed };
}
