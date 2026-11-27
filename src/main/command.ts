import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { Workspace } from './workspace';

type Operation = 'list' | 'content' | 'search' | 'hash';
export type Command = { operation: Operation; path: string; count?: number; pattern?: string };
export type CommandReview = { command: Command; risk?: never } | { command?: never; risk: string };

const verbs: Record<string, Operation> = {
  'get-childitem': 'list', 'get-content': 'content', 'select-string': 'search', 'get-filehash': 'hash',
};

export function reviewCommand(source: string): CommandReview {
  const blocked = { risk: 'Blocked. Orbit runs only its confined workspace inspection commands.' };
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

const script = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$record = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
switch ($record.operation) {
  'list' {
    foreach ($entry in $record.entries) { [Console]::WriteLine([string]$entry) }
  }
  'content' {
    $lines = ([string]$record.text) -split "\\r?\\n"
    for ($i=0; $i -lt [Math]::Min($lines.Length, [int]$record.count); $i++) {
      [Console]::WriteLine([string]$lines[$i])
    }
  }
  'search' {
    $lines = ([string]$record.text) -split "\\r?\\n"
    for ($i=0; $i -lt $lines.Length; $i++) {
      if ($lines[$i].IndexOf([string]$record.pattern, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        [Console]::WriteLine(("{0}: {1}" -f ($i+1), $lines[$i]))
      }
    }
  }
  'hash' {
    $digest = [Security.Cryptography.SHA256]::Create()
    try { [Console]::WriteLine([BitConverter]::ToString($digest.ComputeHash([Convert]::FromBase64String([string]$record.bytes))).Replace('-','').ToLowerInvariant()) }
    finally { $digest.Dispose() }
  }
  default { exit 2 }
}
`;
const encoded = Buffer.from(script, 'utf16le').toString('base64');

async function makePayload(workspace: Workspace, command: Command) {
  if (command.operation === 'list') return { operation: 'list', entries: (await workspace.list(command.path, 200)).map(entry => entry.kind + '  ' + entry.path) };
  if (command.operation === 'hash') return { operation: 'hash', bytes: (await workspace.bytes(command.path)).toString('base64') };
  const text = await workspace.text(command.path, 128_000);
  return { ...command, text, count: command.count ?? 2000 };
}

export interface CommandResult { state: 'completed' | 'stopped' | 'timed-out' | 'failed'; output: string; truncated: boolean }

export async function runApprovedCommand(
  workspace: Workspace, command: Command, signal: AbortSignal, onOutput: (delta: string) => void,
  timeoutMs = 600_000, outputCap = 32_768,
): Promise<CommandResult> {
  if (signal.aborted) return { state: 'stopped', output: '', truncated: false };
  const data = await makePayload(workspace, command);
  if (signal.aborted) return { state: 'stopped', output: '', truncated: false };
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const executable = resolve(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((done, fail) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      cwd: workspace.directory, shell: false, windowsHide: true,
      env: { SystemRoot: root, WINDIR: root, PATH: resolve(root, 'System32') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let truncated = false;
    let forced: 'stopped' | 'timed-out' | undefined;
    const abort = () => { forced ??= 'stopped'; child.kill(); };
    const timeout = setTimeout(() => { forced ??= 'timed-out'; child.kill(); }, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener('abort', abort); };
    const buffer = (chunk: string) => {
      const allowed = chunk.slice(0, Math.max(0, outputCap - output.length));
      if (allowed.length < chunk.length) truncated = true;
      if (allowed) { output += allowed; onOutput(allowed); }
    };
    child.stdout.setEncoding('utf8').on('data', buffer);
    child.stderr.setEncoding('utf8').on('data', () => {});
    child.stdin.on('error', () => undefined);
    child.once('error', () => { cleanup(); fail(new Error('Windows PowerShell could not start.')); });
    child.once('close', code => {
      cleanup();
      done({ state: forced ?? (code === 0 ? 'completed' : 'failed'), output, truncated });
    });
    child.stdin.end(JSON.stringify(data), 'utf8');
  });
}
