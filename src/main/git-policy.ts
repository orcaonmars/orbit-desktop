import { checkCopy, linkedCopy } from './git-worktree';
import settings from './git-settings.json';

/** Disable both configured hook events and the traditional hooks directory. */
const policy = ['--no-pager', '--no-replace-objects', ...settings.flatMap(value => ['-c', value])];
const patches = new Set(['diff', 'diff-tree', 'log', 'show']);
const files = new Set(['add', 'checkout', 'commit', 'diff', 'hash-object', 'ls-files', 'merge', 'reset',
  'restore', 'status', 'update-index', 'worktree', 'fetch', 'push', 'ls-remote']);

/** Ask Git for names only, including conditional and worktree config. Never execute or log a value.
 * Leave required filters required. If Git cannot convert a file safely it must refuse to stage it. */
function suppressDrivers(names: string, changesContext: boolean) {
  const flags = new Set<string>();
  const entries = names.split('\0');
  for (let at = 0; at + 1 < entries.length; at += 2) {
    const scope = entries[at], key = entries[at + 1];
    // The repository could select a different set of programs only when Git creates a worktree.
    if (changesContext && (scope === 'local' || scope === 'worktree') && /^includeif\..+\.path$/i.test(key)) {
      throw new Error('Conditional Git settings can change during checkout. Use a local copy with fixed settings.');
    }
    if (/^remote\..+\.(vcs|uploadpack|receivepack|proxy)$/i.test(key) || /^core\.alternateRefsCommand$/i.test(key)) {
      throw new Error('This project asks Git to run a custom program. Use a clean local copy.');
    }
    if (!/^filter\.[\s\S]*\.(clean|smudge|process)$/i.test(key)) continue;
    if (!/^filter\.[a-z0-9_.-]+\.(clean|smudge|process)$/i.test(key) || key.length > 256 || flags.size >= 64) {
      throw new Error('Pagoda cannot safely turn off the Git filters in this project. Use a clean local copy.');
    }
    flags.add(key);
  }
  return [...flags].flatMap(key => ['-c', key + '=']);
}

type Run = (args: string[], input?: Buffer) => Promise<string>;

/** Run the probe and the operation with the same repository, environment and fixed protections. */
export async function protectedGit(run: Run, args: string[], folder: string, input?: Buffer, linked = false) {
  let at = 0;
  while (args[at] === '-c' || args[at] === '--literal-pathspecs') at += args[at] === '-c' ? 2 : 1;
  const command = args[at];
  const touchesFiles = files.has(command) && !(command === 'hash-object' && args.at(-1) === '--stdin' && input)
    && !(command === 'worktree' && ['list', 'prune'].includes(args[at + 1]));
  const copy = await linkedCopy(folder);
  if (linked && !copy) throw new Error('This task’s copy is no longer linked to its project. Check the copy on this PC.');
  if (copy && touchesFiles) await checkCopy(copy.root);
  const flags = [...args.slice(0, at), ...policy];
  if (touchesFiles) {
    const keys = await run([...flags, 'config', '--includes', '--null', '--show-scope', '--name-only', '--list']);
    flags.push(...suppressDrivers(keys, command === 'worktree' && args[at + 1] === 'add'));
  }
  const diff = patches.has(command) ? ['--no-ext-diff', '--no-textconv'] : [];
  return run([...flags, command, ...diff, ...args.slice(at + 1)], input);
}
