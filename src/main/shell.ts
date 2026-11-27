import { spawn } from 'node:child_process';
import path from 'node:path';

export type ShellReview = { blocked: string; risks?: never } | { blocked?: never; risks: string[] };

type Rule = { test: RegExp; reason: string };

// Never run, whatever the owner chooses: Orbit does not elevate.
const blockedRules: Rule[] = [
  { test: /\brunas\b|-verb\s+['"]?runas|\bsudo\b|\bgsudo\b/i, reason: 'Blocked. Orbit never runs commands as administrator.' },
];

const riskRules: Rule[] = [
  { test: /\b(?:remove-item|rm|ri|del|erase|rmdir|rd)\b[^;|&\n]*\s-(?:r|recurse|rf|fr)\b/i, reason: 'Deletes folders and everything inside them' },
  { test: /\b(?:rmdir|rd)\b[^;|&\n]*\/s\b|\bdel\b[^;|&\n]*\/s\b/i, reason: 'Deletes folders and everything inside them' },
  { test: /\bgit\s+clean\b/i, reason: 'Deletes files git does not track' },
  { test: /\bgit\s+reset\b[^;|&\n]*--hard\b|\bgit\s+checkout\s+(?:--\s+)?\.(?:\s|$)|\bgit\s+restore\b/i, reason: 'Throws away uncommitted changes' },
  { test: /\bgit\s+push\b[^;|&\n]*(?:\s--force(?:-with-lease)?\b|\s-f\b|\s\+\S)/i, reason: 'Force-pushes and can overwrite remote history' },
  { test: /\bgit\s+push\b|\bnpm\s+publish\b|\bgh\s+(?:release|repo)\s+create\b/i, reason: 'Publishes to a remote service' },
  { test: /\breg(?:\.exe)?\s+(?:add|delete|import|load|unload|copy|restore)\b|\bHK(?:LM|CU|CR|U|CC):?\\|registry::/i, reason: 'Changes the Windows registry' },
  { test: /\bnetsh\b|netfirewall/i, reason: 'Changes network or firewall settings' },
  { test: /set-executionpolicy|-executionpolicy\s+(?:bypass|unrestricted)/i, reason: 'Changes the PowerShell execution policy' },
  { test: /\b(?:stop|start|restart|set|new|remove)-service\b|\bsc(?:\.exe)?\s+(?:stop|start|config|delete|create)\b|\bnet\s+(?:stop|start)\b/i, reason: 'Changes Windows services' },
  { test: /\b(?:new|remove|set|add|disable|enable)-local(?:user|group|groupmember)\b|\bnet\s+(?:user|localgroup)\b/i, reason: 'Changes Windows user accounts' },
  { test: /(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget|downloadstring)\b[^\n]*\|\s*(?:iex|invoke-expression|sh|bash|powershell|pwsh|cmd)\b|\b(?:iex|invoke-expression)\b[^\n]*(?:downloadstring|iwr|irm|invoke-webrequest|invoke-restmethod)/i, reason: 'Runs code downloaded from the internet' },
  { test: /\b(?:shutdown|restart-computer|stop-computer|format-volume|clear-disk|diskpart|bcdedit)\b|\bformat\s+[a-z]:/i, reason: 'Changes or restarts the whole computer' },
  { test: /\b(?:stop-process|taskkill|kill)\b/i, reason: 'Stops other programs' },
  { test: /0\.0\.0\.0|--host(?:=|\s+)(?:0\.0\.0\.0|::)/i, reason: 'Opens a port other devices can reach' },
  { test: /(?:^|[^\d])1234(?:[^\d]|$)/, reason: 'Touches port 1234, which LM Studio uses' },
  { test: /\.env\b|id_rsa|\.pem\b|\.key\b|\.keystore\b|\.jks\b|\.p12\b|\.pfx\b|credentials|local\.properties|\.claude\.json/i, reason: 'Touches a file that may hold secrets' },
];

function outsideWorkspace(source: string, workspace: string, api = path.win32) {
  if (/(?:^|[\s'"(=,])\.\.(?:[\\/]|['"\s)]|$)/.test(source)) return true;
  if (/\$env:|\$home\b|%[a-z_]+%|(?:^|[\s'"(])~(?:[\\/]|$)/i.test(source)) return true;
  if (/(?:^|[\s'"(=,])\\\\[^\s\\]/.test(source)) return true;
  const root = api.resolve(workspace);
  for (const match of source.matchAll(/(?:^|[\s'"(=,])([a-z]:[\\/][^\s'";|&)]*)/gi)) {
    const inside = api.relative(root, api.resolve(match[1]));
    if (inside === '..' || inside.startsWith('..\\') || api.isAbsolute(inside)) return true;
  }
  return false;
}

export function reviewShellCommand(source: string, workspace: string): ShellReview {
  if (typeof source !== 'string' || !source.trim()) return { blocked: 'Blocked. The command is empty.' };
  if (source.length > 800) return { blocked: 'Blocked. Keep one command under 800 characters.' };
  if (/[\r\n\u0000]/.test(source)) return { blocked: 'Blocked. Send one command on a single line.' };
  for (const rule of blockedRules) if (rule.test.test(source)) return { blocked: rule.reason };
  const risks = [...new Set(riskRules.filter(rule => rule.test.test(source)).map(rule => rule.reason))];
  if (outsideWorkspace(source, workspace)) risks.push('Uses paths outside the workspace');
  return { risks };
}

const secretVariable = /key|token|secret|password|passwd|credential|auth|session|cookie|private/i;

export function commandEnvironment(source: NodeJS.ProcessEnv = process.env) {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || secretVariable.test(name) || /^(?:ELECTRON|ORBIT)_/i.test(name)) continue;
    env[name] = value;
  }
  return env;
}

export function outputForModel(output: string, limit = 16_000) {
  if (output.length <= limit) return output;
  const head = Math.floor(limit * 0.375);
  const tail = limit - head;
  return output.slice(0, head) + '\n[' + (output.length - limit).toLocaleString('en-US') + ' characters left out by Orbit]\n' + output.slice(-tail);
}

export interface ShellResult { state: 'completed' | 'stopped' | 'timed-out' | 'failed'; output: string; truncated: boolean; exitCode?: number }

function wrapper(command: string) {
  return [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$global:LASTEXITCODE = 0',
    '& { ' + command + ' } 2>&1 | Out-String -Stream -Width 200',
    '$failed = -not $?',
    'if ($global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($failed) { exit 1 } else { exit 0 }',
  ].join('\n');
}

export async function runShellCommand(
  directory: string, command: string, signal: AbortSignal, onOutput: (delta: string) => void,
  timeoutMs = 600_000, outputCap = 65_536,
): Promise<ShellResult> {
  if (signal.aborted) return { state: 'stopped', output: '', truncated: false };
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const executable = path.win32.resolve(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(wrapper(command), 'utf16le').toString('base64');
  return new Promise((done, fail) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      cwd: directory, shell: false, windowsHide: true, env: commandEnvironment(), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let truncated = false;
    let forced: 'stopped' | 'timed-out' | undefined;
    const killTree = () => {
      if (!child.pid) return;
      const killer = spawn(path.win32.resolve(root, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => child.kill());
    };
    const abort = () => { forced ??= 'stopped'; killTree(); };
    const timeout = setTimeout(() => { forced ??= 'timed-out'; killTree(); }, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener('abort', abort); };
    const buffer = (chunk: string) => {
      const allowed = chunk.slice(0, Math.max(0, outputCap - output.length));
      if (allowed.length < chunk.length) truncated = true;
      if (allowed) { output += allowed; onOutput(allowed); }
    };
    child.stdout.setEncoding('utf8').on('data', buffer);
    child.stderr.setEncoding('utf8').on('data', buffer);
    child.once('error', () => { cleanup(); fail(new Error('Windows PowerShell could not start.')); });
    child.once('close', code => {
      cleanup();
      done({ state: forced ?? (code === 0 ? 'completed' : 'failed'), output, truncated, ...(code === null ? {} : { exitCode: code }) });
    });
  });
}
