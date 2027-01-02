import { execFile } from 'node:child_process';
import { lstat, readlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { linkOnTheWay, readInside } from './links';
import { protectedGit } from './git-policy';
import { isSecret } from './workspace';
import type { GitChange, GitChanges, WorkspaceChange } from '../shared';

/** Text larger than this is not shown as a diff. */
const diffLimit = 512 * 1024;
const maxFiles = 500;

type Run = (args: string[], options?: { timeout?: number; remote?: boolean }) => Promise<string>;

/** Keep the owner's identity and PATH, never inherited repository, index or program overrides. */
function gitEnvironment(remote: boolean) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA', 'LOCALAPPDATA']) {
    env[key] = process.env[key];
  }
  // Only the reviewed remote flow uses the owner's SSH transport. It takes precedence over repository config.
  if (remote) {
    env.GIT_SSH_COMMAND = process.env.GIT_SSH_COMMAND || 'ssh';
    env.GIT_SSH_VARIANT = process.env.GIT_SSH_VARIANT;
    env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK;
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: remote ? 'https:ssh' : '', LC_ALL: 'C' };
}

export function gitIn(directory: string): Run {
  return (args, { timeout = 15_000, remote = false } = {}) => protectedGit(argv => new Promise((resolve, reject) => {
    execFile('git', ['-C', directory, '-c', 'core.quotepath=false', '-c', 'color.ui=false', ...argv], {
      timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8', env: gitEnvironment(remote),
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('Install Git to see and commit changes here.'));
      reject(Object.assign(new Error(gitMessage(String(stderr || error.message)), { cause: String(stderr) }), { git: true }));
    });
  }), args, directory);
}

/** Plain words for the git failures an owner can fix. */
export function gitMessage(stderr: string): string {
  if (/please tell me who you are|unable to auto-detect email|empty ident/i.test(stderr)) {
    return 'Git needs your name and email before it can commit. Set user.name and user.email in Git, then try again.';
  }
  if (/index\.lock|another git process/i.test(stderr)) return 'Another Git program is using this repository. Wait for it to finish, then try again.';
  if (/nothing (added )?to commit|no changes added to commit/i.test(stderr)) return 'There is nothing to commit in the chosen files.';
  if (/hook/i.test(stderr) && /fail|declined|exit/i.test(stderr)) return 'A Git hook in this repository stopped the commit. ' + lastLine(stderr);
  if (/dubious ownership/i.test(stderr)) return 'Git does not trust this folder because another account owns it. Mark it as safe in Git, then try again.';
  if (/timed out|ETIMEDOUT|SIGTERM/i.test(stderr)) return 'Git took too long to answer. Try again.';
  return 'Git could not finish. ' + lastLine(stderr);
}

function lastLine(text: string) {
  const line = text.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
  return line.replace(/^(fatal|error):\s*/i, '').slice(0, 300);
}

const states: Record<string, GitChange['state']> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'added', T: 'modified' };

/** Parse `git status --porcelain=v1 -z` and keep the entries inside `prefix`, relative to it. */
export function parseStatus(output: string, prefix: string): GitChange[] {
  const parts = output.split('\0');
  const changes: GitChange[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const x = entry[0], y = entry[1];
    const path = entry.slice(3);
    // Git can report a rename in either column. After `git add -N` it is in the second one.
    const from = [x, y].some(code => code === 'R' || code === 'C') ? parts[++i] : undefined;
    if (!path.startsWith(prefix)) continue;
    const local = path.slice(prefix.length);
    const source = from?.startsWith(prefix) ? from.slice(prefix.length) : undefined;
    const conflicted = x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D');
    const state: GitChange['state'] = conflicted ? 'conflicted' : x === '?' ? 'untracked'
      : states[y !== ' ' ? y : x] ?? states[x] ?? 'modified';
    changes.push({
      path: local, state,
      ...(source !== undefined ? { from: source } : {}),
      // A renamed secrets file still holds what it held, and its diff shows the old text.
      ...([local, source ?? ''].some(name => name.split('/').some(isSecret)) ? { secret: true } : {}),
    });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

async function repository(git: Run) {
  try {
    const [top, prefix] = (await git(['rev-parse', '--show-toplevel', '--show-prefix'])).split(/\r?\n/);
    return { top, prefix: prefix ?? '' };
  } catch (error) {
    if (error instanceof Error && 'git' in error) return undefined;
    throw error;
  }
}

export async function gitChanges(directory: string, git = gitIn(directory)): Promise<GitChanges> {
  const repo = await repository(git);
  if (!repo) return { repository: false, files: [] };
  const [branch, status] = await Promise.all([
    git(['branch', '--show-current']).then(name => name.trim()),
    git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']),
  ]);
  const files = parseStatus(status, repo.prefix);
  return { repository: true, branch: branch || undefined, files: files.slice(0, maxFiles), ...(files.length > maxFiles ? { truncated: true } : {}) };
}

const commitId = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The commit a folder is at, or undefined outside a repository, before its first commit and without Git. */
export async function gitHead(directory: string, git = gitIn(directory)): Promise<string | undefined> {
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD']).then(value => value.trim(), () => '');
  return commitId.test(head) ? head : undefined;
}

/**
 * The files whose committed text is not what it was at the commit noted for each. A commit that is gone, as after
 * the history was rewritten, can't show that its files are the same, so those count too.
 */
export async function committedSince(directory: string, noted: ReadonlyMap<string, string>, git = gitIn(directory)): Promise<string[]> {
  const head = noted.size ? await gitHead(directory, git) : undefined;
  if (!head) return [];
  const byCommit = new Map<string, string[]>();
  for (const [file, commit] of noted) if (commit !== head) byCommit.set(commit, [...byCommit.get(commit) ?? [], file]);
  const found: string[] = [];
  for (const [commit, files] of byCommit) {
    // In parts, because a Windows command line has a length limit.
    for (let at = 0; at < files.length; at += 50) {
      const part = files.slice(at, at + 50);
      if (!commitId.test(commit)) { found.push(...part); continue; }
      const names = await git(['--literal-pathspecs', 'diff', '--name-only', '--no-renames', '--no-ext-diff', '--relative', '-z', commit, head, '--', ...part]).catch(() => part.join('\0'));
      found.push(...names.split('\0').filter(Boolean));
    }
  }
  return found;
}

function text(bytes: Buffer, label: string) {
  if (bytes.length > diffLimit) throw new Error(label + ' is too large to show here.');
  if (bytes.includes(0)) throw new Error(label + ' is not a text file.');
  return bytes.toString('utf8');
}

/**
 * A changed file's current bytes. A link is read as Git stores it, as the path it points to, and a file
 * reached through a linked folder is refused. Either could lead outside this folder.
 */
async function currentBytes(directory: string, path: string) {
  const parts = path.split('/');
  for (let count = 1; count <= parts.length; count++) {
    const place = join(directory, ...parts.slice(0, count));
    if (!(await lstat(place)).isSymbolicLink()) continue;
    if (count < parts.length) throw new Error(basename(path) + ' is inside a linked folder, so Pagoda does not read it.');
    return Buffer.from(await readlink(place), 'utf8');
  }
  const bytes = await readInside(directory, path);
  if (!bytes) throw new Error(basename(path) + ' changed while Pagoda was opening it.');
  return bytes;
}

/** Whether a file is reached through a folder link that leads outside. Git on Windows reads such files as if they were here. */
async function behindLink(directory: string, change: GitChange) {
  if (change.state === 'deleted') return false;
  for (const path of [change.path, ...(change.from ? [change.from] : [])]) {
    const link = await linkOnTheWay(directory, [path]);
    if (link !== undefined && link !== path) return true;
  }
  return false;
}

/** The committed and current text of one changed file, for the same diff view as a proposed edit. */
export async function gitDiff(directory: string, path: string, git = gitIn(directory)): Promise<WorkspaceChange> {
  const changes = await gitChanges(directory, git);
  const change = changes.files.find(file => file.path === path);
  if (!change) throw new Error('This file no longer has changes.');
  if (change.secret) throw new Error('Pagoda does not show files that may hold secrets.');
  const label = basename(path);
  const prefix = (await repository(git))?.prefix ?? '';
  let before: string | null = null;
  if (change.state !== 'added' && change.state !== 'untracked') {
    try {
      before = text(Buffer.from(await git(['show', 'HEAD:' + prefix + (change.from ?? path)]), 'utf8'), label);
    } catch (error) {
      if (!(error instanceof Error && 'git' in error)) throw error;
    }
  }
  let after: string | null = null;
  if (change.state !== 'deleted') after = text(await currentBytes(directory, path), label);
  return { path, before, after };
}

/** Stage exactly the chosen files and commit them with the owner's message. Nothing is pushed. */
export async function gitCommit(directory: string, message: unknown, paths: unknown, git = gitIn(directory)) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('Write a commit message first.');
  if (message.length > 5000) throw new Error('Keep the commit message under 5,000 characters.');
  if (!Array.isArray(paths) || !paths.length || paths.some(path => typeof path !== 'string')) throw new Error('Choose at least one file to commit.');
  const changes = await gitChanges(directory, git);
  if (!changes.repository) throw new Error('This folder is not in a Git repository.');
  const chosen = changes.files.filter(file => (paths as string[]).includes(file.path));
  if (chosen.length !== new Set(paths).size) throw new Error('Some chosen files no longer have changes. Check the list and try again.');
  if (chosen.some(file => file.state === 'conflicted')) throw new Error('Resolve the merge conflicts in the chosen files before committing.');
  for (const file of chosen) {
    if (await behindLink(directory, file)) throw new Error(basename(file.path) + ' is inside a linked folder that leads outside, so Pagoda does not commit it.');
  }
  // Literal pathspecs, so a file name is never read as a glob or an option.
  const specs = chosen.flatMap(file => [file.path, ...(file.from ? [file.from] : [])]).map(path => ':(literal)' + path);
  // A staged removal or the old name of a staged rename is in neither the index nor the folder, so `git add`
  // would refuse it. The commit below records removals by itself; only files that exist need staging.
  const present = chosen.filter(file => file.state !== 'deleted').map(file => ':(literal)' + file.path);
  if (present.length) await git(['add', '-A', '--', ...present]);
  await git(['commit', '--quiet', '-m', message.trim(), '--', ...specs], { timeout: 120_000 });
  const [hash, subject] = (await git(['log', '-1', '--format=%h%n%s'])).split(/\r?\n/);
  return { hash, subject };
}

/** How much diff text a review sends to the model. */
export const reviewLimit = 120_000;

export interface ReviewDiff { text: string; files: number; skipped: string[]; truncated: boolean }

/**
 * The uncommitted work as one unified diff for a code review. Files that may hold secrets, binary
 * files and conflicts are left out and named, so the review never sees a key.
 */
export async function gitReviewDiff(directory: string, git = gitIn(directory)): Promise<ReviewDiff> {
  const changes = await gitChanges(directory, git);
  if (!changes.repository) throw new Error('This folder is not in a Git repository.');
  const skipped: string[] = [];
  const tracked: GitChange[] = [];
  const created: GitChange[] = [];
  for (const file of changes.files) {
    if (file.secret || file.state === 'conflicted' || await behindLink(directory, file)) skipped.push(file.path);
    else if (file.state === 'untracked' || file.state === 'added') created.push(file);
    else tracked.push(file);
  }
  const parts: string[] = [];
  if (tracked.length) {
    const specs = tracked.flatMap(file => [file.path, ...(file.from ? [file.from] : [])]).map(path => ':(literal)' + path);
    try {
      parts.push(await git(['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--find-renames', '--', ...specs]));
    } catch (error) {
      if (!(error instanceof Error && 'git' in error)) throw error;
      // No commit yet: every file is new.
      created.push(...tracked);
    }
    for (const file of tracked) if (await behindLink(directory, file)) throw new Error('The files changed while Pagoda was reading them. Try again.');
  }
  for (const file of created) {
    let content: string;
    try {
      content = text(await currentBytes(directory, file.path), basename(file.path));
    } catch {
      skipped.push(file.path);
      continue;
    }
    const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    parts.push(`diff --git a/${file.path} b/${file.path}\nnew file\n--- /dev/null\n+++ b/${file.path}\n@@ -0,0 +1,${lines.length} @@\n` +
      lines.map(line => '+' + line).join('\n') + '\n');
  }
  let joined = parts.join('');
  const truncated = joined.length > reviewLimit;
  if (truncated) joined = joined.slice(0, reviewLimit);
  return { text: joined, files: changes.files.length - skipped.length, skipped: skipped.sort(), truncated };
}

export interface BranchReviewDiff extends ReviewDiff { branch: string; base: string; commits: number }

/** The branch Pagoda reviews against: the remote's default branch, or a usual name for one. */
async function reviewBase(git: Run, current: string): Promise<string | undefined> {
  const candidates: string[] = [];
  try { candidates.push((await git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).trim()); } catch { /* no remote default */ }
  candidates.push('main', 'master', 'origin/main', 'origin/master');
  for (const candidate of candidates) {
    if (!candidate || candidate === current || !/^[\w./-]{1,200}$/.test(candidate) || candidate.startsWith('-')) continue;
    try {
      await git(['rev-parse', '--verify', '--quiet', candidate + '^{commit}']);
      return candidate;
    } catch { /* try the next name */ }
  }
  return undefined;
}

/**
 * The commits on the current branch that its base branch does not have, as one diff, limited to
 * this folder. Undefined when the branch has nothing of its own. Files that may hold secrets are left out.
 */
export async function gitBranchReviewDiff(directory: string, git = gitIn(directory)): Promise<BranchReviewDiff | undefined> {
  let branch: string;
  try { branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim(); } catch { return undefined; }
  const base = await reviewBase(git, branch);
  if (!base) return undefined;
  let fork: string;
  let head: string;
  try {
    fork = (await git(['merge-base', 'HEAD', base])).trim();
    head = (await git(['rev-parse', 'HEAD'])).trim();
  } catch { return undefined; }
  if (!/^[0-9a-f]{40,64}$/.test(fork) || fork === head) return undefined;
  const commits = Number((await git(['rev-list', '--count', fork + '..HEAD'])).trim()) || 0;
  const names = (await git(['diff', '--relative', '--name-only', '-z', '--no-renames', fork, 'HEAD'])).split('\0').filter(Boolean);
  const skipped = names.filter(path => path.split('/').some(isSecret)).sort();
  const text = names.length === skipped.length ? '' : await git(['diff', '--relative', '--no-ext-diff', '--no-textconv', '--find-renames', fork, 'HEAD', '--',
    '.', ...skipped.map(path => ':(exclude,literal)' + path)]);
  const truncated = text.length > reviewLimit;
  return {
    text: truncated ? text.slice(0, reviewLimit) : text,
    files: names.length - skipped.length,
    skipped,
    truncated,
    branch: branch === 'HEAD' ? 'this commit' : branch,
    base,
    commits,
  };
}

export const reviewInstructions = [
  'You are reviewing uncommitted changes in a project before they are committed.',
  'Lead with findings, most serious first. For each one give the file and line, what is wrong, a concrete case where it fails, and the fix.',
  'Look for bugs, security problems, missing error handling, broken edge cases and missing tests. Skip style preferences.',
  'If you find nothing that needs fixing, say so in one sentence. Then add at most three short notes on risk or follow-up.',
  'Use Markdown with a short heading per finding. Do not use tools.',
].join(' ');

/** The same review, for the commits on a branch instead of uncommitted work. */
export const branchReviewInstructions = reviewInstructions.replace('uncommitted changes in a project before they are committed', 'the commits on a branch before it is merged');

/** The message a review sends: the diff, and what was left out. */
export function reviewPrompt(diff: ReviewDiff, focus = '') {
  return [
    focus.trim() ? 'Focus on: ' + focus.trim() + '\n' : '',
    diff.skipped.length ? 'Left out (secrets, binary or conflicted): ' + diff.skipped.join(', ') + '\n' : '',
    diff.truncated ? 'The diff was cut short at ' + reviewLimit.toLocaleString('en-US') + ' characters.\n' : '',
    '```diff\n' + diff.text.replace(/```/g, '`​``') + '\n```',
  ].join('');
}
