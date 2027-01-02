import { createHash } from 'node:crypto';
import { EOL } from 'node:os';
import type { Workspace } from './workspace';

type Operation = 'list' | 'content' | 'search' | 'hash';
export type Command = { operation: Operation; path: string; count?: number; pattern?: string };
export type CommandReview = { command: Command; risk?: never } | { command?: never; risk: string };

const verbs: Record<string, Operation> = {
  'get-childitem': 'list', 'get-content': 'content', 'select-string': 'search', 'get-filehash': 'hash',
};

export function reviewCommand(source: string): CommandReview {
  const blocked = { risk: 'Blocked. Pagoda runs only its confined workspace inspection commands.' };
  if (!source.trim() || source.length > 800 || /[\r\n\u0000]/.test(source)) return blocked;
  let remaining = source.trim();
  const tokens: string[] = [];
  while (remaining) {
    const token = /^('(?:''|[^'])*'|[A-Za-z0-9_.:\\/\-]+)(?=\s|$)/.exec(remaining)?.[1];
    if (!token) return blocked;
    tokens.push(token.startsWith("'") ? token.slice(1, -1).replaceAll("''", "'") : token);
    remaining = remaining.slice(token.length).trimStart();
  }
  const verb = tokens.shift()?.toLowerCase() ?? '';
  if (!Object.hasOwn(verbs, verb)) return blocked;
  const operation = verbs[verb];
  const options = new Map<string, string | true>();
  while (tokens.length) {
    const option = tokens.shift()!.toLowerCase();
    if (options.has(option)) return blocked;
    if (option === '-simplematch' && operation === 'search') options.set(option, true);
    else if (option === '-literalpath' || (option === '-totalcount' && operation === 'content') ||
        (option === '-pattern' && operation === 'search') || (option === '-algorithm' && operation === 'hash')) {
      const value = tokens.shift();
      if (!value) return blocked;
      options.set(option, value);
    } else return blocked;
  }
  const file = options.get('-literalpath') as string | undefined;
  if (!file && operation !== 'list') return blocked;
  const count = options.get('-totalcount');
  if (count && (typeof count !== 'string' || !/^[1-9]\d{0,3}$/.test(count) || Number(count) > 2000)) return blocked;
  if (options.has('-algorithm') && String(options.get('-algorithm')).toUpperCase() !== 'SHA256') return blocked;
  const pattern = options.get('-pattern') as string | undefined;
  if (operation === 'search' && (!pattern || pattern.length > 180 || !options.has('-simplematch'))) return blocked;
  return { command: { operation, path: file ?? '.', ...(count ? { count: Number(count) } : {}), ...(pattern ? { pattern } : {}) } };
}

// Interpret the four read-only verbs directly. All inputs come from a bounded,
// identity-checked workspace snapshot. Nothing is passed to a shell or interpreter.
async function inspection(workspace: Workspace, command: Command): Promise<string[]> {
  switch (command.operation) {
    case 'list':
      return (await workspace.list(command.path, 200)).map(entry => entry.kind + '  ' + entry.path);
    case 'hash':
      return [createHash('sha256').update(await workspace.bytes(command.path)).digest('hex')];
    case 'content':
      return (await workspace.text(command.path, 128_000)).split(/\r?\n/, command.count ?? 2000);
    case 'search': {
      const needle = command.pattern?.toLowerCase();
      if (!needle) throw new Error('Choose a search pattern.');
      return (await workspace.text(command.path, 128_000)).split(/\r?\n/)
        .flatMap((line, index) => line.toLowerCase().includes(needle) ? [(index + 1) + ': ' + line] : []);
    }
    default:
      throw new Error('Unsupported inspection.');
  }
}

export interface CommandResult { state: 'completed' | 'stopped' | 'timed-out' | 'failed'; output: string; truncated: boolean }

export async function runApprovedCommand(
  workspace: Workspace, command: Command, signal: AbortSignal, onOutput: (delta: string) => void,
  timeoutMs = 600_000, outputCap = 32_768,
): Promise<CommandResult> {
  let output = '';
  let truncated = false;
  const result = (state: CommandResult['state']): CommandResult => ({ state, output, truncated });
  if (signal.aborted) return result('stopped');
  if (timeoutMs <= 0) return result('timed-out');
  const deadline = performance.now() + timeoutMs;
  // A filesystem read may still be pending when the owner stops. Race only
  // the snapshot, never the writer: late reads cannot emit any more output.
  let stop!: () => void;
  let timeout!: NodeJS.Timeout;
  const interrupted = new Promise<'stopped' | 'timed-out'>(resolve => {
    stop = () => resolve('stopped');
    timeout = setTimeout(() => resolve('timed-out'), timeoutMs);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    const lines = await Promise.race([inspection(workspace, command), interrupted]);
    if (typeof lines === 'string') return result(lines);
    const text = lines.length ? lines.join(EOL) + EOL : '';
    const limit = Math.min(text.length, Math.max(0, outputCap));
    truncated = text.length > limit;
    for (let i = 0; i < limit; i += 4096) {
      if (signal.aborted) return result('stopped');
      if (performance.now() >= deadline) return result('timed-out');
      const chunk = text.slice(i, Math.min(i + 4096, limit));
      output += chunk;
      onOutput(chunk);
    }
    return result(signal.aborted ? 'stopped' : performance.now() >= deadline ? 'timed-out' : 'completed');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}
