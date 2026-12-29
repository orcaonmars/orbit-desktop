import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checkCopy } from '../git-worktree';
import { isSecret, relativeWorkspacePath, Workspace } from '../workspace';
import { pinProject, projectGit, type CheckedGoal } from './goal-review';

const tooLarge = () => new Error('Choose a smaller task folder with up to 128 text files and 4 MB in total.');
const changed = () => new Error('Could not prepare that project copy. Check the project and try again.');

/** Read only regular committed files in the approved folder, never a checkout, smudge filter or working draft. */
async function files(goal: CheckedGoal, scope: string, signal: AbortSignal) {
  const { folder, commit } = goal.pin;
  const git = projectGit(folder);
  const entries = (await git(['ls-tree', '-rlz', commit, '--', ':(literal)' + scope])).split('\0').filter(Boolean);
  const material = new Map<string, string>();
  let total = 0;
  for (const row of entries) {
    signal.throwIfAborted();
    const item = /^(?:100644|100755) blob ([a-f0-9]{40,64}) +([0-9]+)\t(.+)$/u.exec(row);
    if (!item) continue;
    const [, hash, size, name] = item;
    if (!name.startsWith(scope + '/') || /[\\~\uFFFD]/.test(name) ||
        name.split('/').some(part => part.startsWith('.') || isSecret(part))) continue;
    try { relativeWorkspacePath(folder, name); } catch { continue; }
    if (Number(size) > 512 * 1024) continue;
    if (material.size >= 128 || (total += Number(size)) > 4 * 1024 * 1024) throw tooLarge();
    const text = await git(['cat-file', 'blob', hash]);
    if (text.includes('\0') || text.includes('\uFFFD') || Buffer.byteLength(text) !== Number(size)) continue;
    material.set(name, text);
  }
  if (!material.size) throw new Error('Choose a folder with committed text files.');
  return material;
}

/**
 * An isolated, detached worktree. Build the index without checking out repository-controlled
 * files or running hooks. Populate only the chosen text files, leaving other entries sparse.
 */
export async function makeGoalCopy(goal: CheckedGoal, number: number, data: string, signal: AbortSignal) {
  signal.throwIfAborted();
  await pinProject(goal.plan, goal.pin);
  return materializePinnedScope(goal, number, data, signal);
}

// Internal plumbing: callers must verify their own pinned workspace and commit first.
// The ordinary PC caller above still requires its original HEAD.
export async function materializePinnedScope(goal: CheckedGoal, number: number, data: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { plan, pin } = goal;
  const { scope } = plan.tasks[number - 1];
  const selected = await files(goal, scope, signal);
  signal.throwIfAborted();
  const parent = await mkdtemp(join(data, 'task-' + number + '-'));
  const root = join(parent, 'copy');
  try {
    signal.throwIfAborted();
    await projectGit(pin.folder)(['worktree', 'add', '--quiet', '--detach', '--no-checkout', root, pin.commit]);
    const git = projectGit(root, true);
    await git(['read-tree', pin.commit]);
    const excluded = (await git(['ls-files', '-z'])).split('\0').filter(path => path && !selected.has(path));
    // Bound command lengths on Windows. No path is ever parsed as an option or a shell command.
    let batch: string[] = [];
    let length = 0;
    for (const path of excluded) {
      signal.throwIfAborted();
      if (path.length > 4096 || path.includes('\uFFFD')) throw changed();
      if (length + path.length > 12_000) {
        await git(['update-index', '--skip-worktree', '--', ...batch]);
        batch = [];
        length = 0;
      }
      batch.push(path);
      length += path.length + 3;
    }
    if (batch.length) await git(['update-index', '--skip-worktree', '--', ...batch]);
    const tree = await Workspace.open(root);
    for (const [name, text] of selected) {
      signal.throwIfAborted();
      await mkdir(dirname(join(root, name)), { recursive: true });
      const { location } = await tree.resolve(name, true);
      await writeFile(location, text, { flag: 'wx' });
    }
    await checkCopy(root);
    const workspace = await Workspace.open((await tree.resolve(scope)).location);
    return { root, workspace };
  } catch {
    signal.throwIfAborted();
    throw changed();
  }
}
