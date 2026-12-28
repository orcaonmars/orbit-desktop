import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { commandDangers, glob, reasonsFor, stopText } from './danger';
import { launcherScript, noProxy, sandboxEnvironment, type CommandSandbox } from './sandbox';
import { isSecret } from './workspace';

export type ShellReview = { blocked: string; risks?: never } | { blocked?: never; risks: string[] };

type Rule = { test: RegExp; reason: string };

// Never run, whatever the owner chooses: Orbit does not elevate.
const blockedRules: Rule[] = [
  { test: /\brunas\b|-verb\s+['"]?runas|\bsudo\b|\bgsudo\b|\bdoas\b|\bpkexec\b/i, reason: 'Blocked. Orbit never runs commands as administrator.' },
];

const secretRisk = 'Touches a file that may hold secrets';
const outsideRisk = 'Uses paths outside the workspace';
const riskRules: Rule[] = [
  { test: /\b(?:remove-item|rm|ri|del|erase|rmdir|rd)\b[^;|&\n]*\s-(?:r|recurse|rf|fr)\b/i, reason: 'Deletes folders and everything inside them' },
  { test: /\b(?:rmdir|rd)\b[^;|&\n]*\/s\b|\bdel\b[^;|&\n]*\/s\b/i, reason: 'Deletes folders and everything inside them' },
  { test: /\bgit\s+clean\b/i, reason: 'Deletes files git does not track' },
  { test: /\bgit\s+reset\b[^;|&\n]*--hard\b|\bgit\s+checkout\s+(?:--\s+)?\.(?:\s|$)|\bgit\s+restore\b/i, reason: 'Throws away uncommitted changes' },
  { test: /\bgit\s+push\b|\bnpm\s+publish\b|\bgh\s+(?:release|repo)\s+create\b/i, reason: 'Publishes to a remote service' },
  { test: /\breg(?:\.exe)?\s+(?:add|delete|import|load|unload|copy|restore)\b|\bHK(?:LM|CU|CR|U|CC):?\\|registry::/i, reason: 'Changes the Windows registry' },
  { test: /\bnetsh\b|netfirewall/i, reason: 'Changes network or firewall settings' },
  { test: /set-executionpolicy|-executionpolicy\s+(?:bypass|unrestricted)/i, reason: 'Changes the PowerShell execution policy' },
  { test: /\b(?:new|remove|set|add|disable|enable)-local(?:user|group|groupmember)\b|\bnet\s+(?:user|localgroup)\b/i, reason: 'Changes Windows user accounts' },
  { test: /(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget|downloadstring)\b[^\n]*\|\s*(?:iex|invoke-expression|sh|bash|powershell|pwsh|cmd)\b|\b(?:iex|invoke-expression)\b[^\n]*(?:downloadstring|iwr|irm|invoke-webrequest|invoke-restmethod)/i, reason: 'Runs code downloaded from the internet' },
  { test: /\bshell\.application\b|\bshellwindows\b|\bshellexecute\b/i, reason: 'Can start programs outside the sandbox' },
  { test: /\b(?:stop-process|taskkill|kill)\b/i, reason: 'Stops other programs' },
  { test: /0\.0\.0\.0|--host(?:=|\s+)(?:0\.0\.0\.0|::)/i, reason: 'Opens a port other devices can reach' },
  { test: /(?:^|[^\d])1234(?:[^\d]|$)/, reason: 'Touches port 1234, which LM Studio uses' },
  { test: /\.env\b|id_rsa|\.pem\b|\.key\b|\.keystore\b|\.jks\b|\.p12\b|\.pfx\b|credentials|\bauth\.json\b|local\.properties|\.claude\.json/i, reason: secretRisk },
];

const keyFiles = ['.env', '.env.local', '.npmrc', '.netrc', 'id_rsa', 'id_ed25519', 'server.pem', 'server.key'];
/**
 * Whether a command spells out the name of a key file, also in pieces or with a wildcard. A wildcard for every file, a name that is
 * worked out while the command runs and what a program opens by itself can't be seen here.
 */
function namesKeyFile(source: string) {
  const text = source.replace(/[`^]/g, '').replace(/(['"])\s*\+\s*['"]/g, '').replace(/['"]{2}/g, '');
  return text.split(/[\s'"()|;,=<>{}&\\/:]+/).some(part => /[*?[]/.test(part)
    ? part.length < 24 && !/^\*+(?:\.\*+)?$/.test(part) && keyFiles.some(name => glob(part.toLowerCase().replace(/\*+/g, '*'), name))
    : part !== '.git' && isSecret(part));
}

function outsideWorkspace(source: string, workspace: string, api = path.win32) {
  if (/(?:^|[\s'"(=,;|&{])\.\.(?:[\\/'"\s),;|&}]|$)/.test(source)) return true;
  // Folders of the PC that .NET and rooted paths reach without a drive or a variable.
  if (/\b(?:getfolderpath|getenvironmentvariables?|expandenvironmentvariables|getparent|getdirectoryroot)\b|\)\.parent\b/i.test(source)) return true;
  if (/(?:^|[\s'"(=,])(?:\\(?:users|windows|programdata)\b|\/(?:users|home|mnt|[a-z])\/)/i.test(source)) return true;
  // A worker's own port and data folder are the only variables its commands may read.
  source = source.replace(/\$env:(?:PORT|ORBIT_DATA)\b(?!\s*=)/gi, '0');
  if (/\$env:|\$home\b|%[a-z_]+%|(?:^|[\s'"(])~(?:[\\/]|$)/i.test(source)) return true;
  if (/(?:^|[\s'"(=,])\\\\[^\s\\]/.test(source)) return true;
  const root = api.resolve(workspace);
  for (const match of source.matchAll(/(?:^|[\s'"(=,])([a-z]:[\\/][^\s'";|&)]*)/gi)) {
    const inside = api.relative(root, api.resolve(match[1]));
    if (inside === '..' || inside.startsWith('..\\') || api.isAbsolute(inside)) return true;
  }
  return false;
}

export function reviewShellCommand(source: string, workspace: string, dialect: 'ps' | 'sh' = 'ps'): ShellReview {
  if (typeof source !== 'string' || !source.trim()) return { blocked: 'Blocked. The command is empty.' };
  if (source.length > 800) return { blocked: 'Blocked. Keep one command under 800 characters.' };
  if (/[\r\n\u0000]/.test(source)) return { blocked: 'Blocked. Send one command on a single line.' };
  for (const rule of blockedRules) if (rule.test.test(source)) return { blocked: rule.reason };
  const dangers = commandDangers(source, workspace, dialect);
  const blocked = stopText(dangers);
  if (blocked) return { blocked };
  // First what always needs a person, in the words the review shows.
  const risks = [...new Set([...reasonsFor(dangers), ...riskRules.filter(rule => rule.test.test(source)).map(rule => rule.reason)])];
  if (!risks.includes(secretRisk) && namesKeyFile(source)) risks.push(secretRisk);
  if (dialect === 'ps' && outsideWorkspace(source, workspace)) risks.push(outsideRisk);
  return { risks };
}

// Commands that reach the internet or another machine. Only a flag for the review card: it never allows or blocks.
// Options can stand between a program and its command, such as `git -C app pull`. No option can be read two ways, so a long line stays quick.
const options = String.raw`(?:(?:-c|--git-dir|--work-tree|--prefix|--dir|--cwd|--filter|-w|--workspace)\s+[^\s-]\S*\s+|-[\w-]+(?:=\S+)?\s+)*`;
const networkUse = new RegExp([
  String.raw`\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|curl(?:\.exe)?|wget|downloadstring|downloadfile)\b`,
  String.raw`\bnet\.(?:webclient|webrequest|sockets|http)\b`,
  String.raw`\bgit\s+${options}(?:clone|fetch|pull|push|ls-remote|submodule\s+(?:update|add)|remote\s+(?:update|show))\b`,
  String.raw`\b(?:npm|pnpm|yarn|bun|deno)\s+${options}(?:install|i|add|ci|update|upgrade|up|publish|dlx|create|init\s+\w+|x|exec|audit|outdated|view|info|login|whoami)\b|\b(?:npx|pnpx|bunx|corepack)\b|\byarn\s*(?:$|[;|&])`,
  String.raw`\b(?:pip3?|pipx|uv)\s+(?:install|download|sync|add)\b|\buvx\b|\b(?:py|python3?)\s+-m\s+pip\s+(?:install|download)\b|\bpoetry\s+(?:install|add|update|publish)\b`,
  String.raw`\b(?:gem|bundle|composer)\s+(?:install|update|require|push)\b|\bdocker\s+(?:pull|push|login|run|build|compose)\b|(?:^|[;|&]\s*)(?:aws|az|gcloud|kubectl|vercel|netlify|wrangler|rsync)\s`,
  String.raw`\bcargo\s+(?:install|fetch|update|add|publish)\b|\bgo\s+(?:get|install|mod\s+download)\b`,
  String.raw`\bdotnet\s+(?:restore|add\s+package|tool\s+install)\b|\bnuget\b|\b(?:install|save|find|update)-(?:module|package|script)\b`,
  String.raw`\b(?:winget|choco|scoop|gh|ssh|scp|sftp|ftp|telnet|tnc|test-netconnection|test-connection|nslookup|resolve-dnsname|ping)\b`,
  String.raw`\bhttps?://`,
].join('|'), 'i');

export const networkRisk = 'Uses the network';

/** True when a command looks like it downloads, uploads or contacts another machine. */
export function usesNetwork(source: string): boolean {
  return typeof source === 'string' && networkUse.test(source);
}

const gitWrites = new Set(['add', 'am', 'bisect', 'checkout', 'cherry-pick', 'commit', 'fetch', 'filter-branch', 'gc', 'maintenance', 'merge', 'mv', 'notes', 'pull',
  'rebase', 'reset', 'restore', 'revert', 'rm', 'sparse-checkout', 'stash', 'switch', 'update-index', 'update-ref']);
const gitCall = new RegExp(String.raw`(?:^|[;|&({])\s*git(?:\.exe)?\s+${options}([a-z][a-z-]*)([^;|&)}]*)`, 'gi');

/**
 * Whether a command plainly asks Git to change its own folder. The sandbox stops that anyway, also in a script.
 * This only says so before anyone is asked.
 */
export function changesGit(source: string): boolean {
  return [...source.matchAll(gitCall)].some(([, name, text]) => {
    const verb = name.toLowerCase(), args = text.trim().split(/\s+/).filter(Boolean), first = args[0] ?? '';
    if (verb === 'stash') return !/^(?:list|show)$/.test(first);
    if (verb === 'branch' || verb === 'tag') return first !== '' && !first.startsWith('-') ||
      args.some(arg => (verb === 'tag' ? /^-(?:[asdfmFu]|-(?:annotate|sign|delete|force|message|file|local-user)\b)/
        : /^-(?:[dDmMcCfu]|-(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description)\b)/).test(arg));
    if (verb === 'remote') return /^(?:add|remove|rm|rename|set-url|set-head|set-branches|update|prune)$/.test(first);
    if (verb === 'worktree') return first !== 'list';
    if (verb === 'submodule') return /^(?:add|init|deinit|update|set-url|set-branch|sync|absorbgitdirs)$/.test(first);
    return gitWrites.has(verb);
  });
}

export const gitLocked = 'Blocked. Commands can’t change .git. Commit from the Changes panel or in your own terminal.';

/** Task commands must stay inside the chosen folder and away from credential files. */
export function reviewTaskCommand(source: string, directory: string): ShellReview {
  const review = reviewShellCommand(source, directory);
  if (review.risks?.some(item => item === secretRisk || item === outsideRisk)) {
    return { blocked: 'Blocked. Choose a non-sensitive path in the task folder.' };
  }
  return review;
}

/** The same for a command that runs in Orbit's sandbox, where `.git` is locked. */
export function reviewSandboxCommand(source: string, directory: string): ShellReview {
  const review = reviewTaskCommand(source, directory);
  return !review.blocked && changesGit(source) ? { blocked: gitLocked } : review;
}

/** Paths of a server that a command names outside the task's folder. Its programs and the usual output devices are fine. */
function outsideServerFolder(source: string, root: string) {
  if (/(?:^|[\s'"(=,:;|&<>])\.\.(?:[/'"\s),;|&}]|$)|\/\.\.(?:\/|\W|$)/.test(source)) return true;
  if (/\$\{?(?:HOME|OLDPWD)\b|(?:^|[\s'"(=:])~/.test(source)) return true;
  for (const match of source.matchAll(/(?:^|[\s'"(=,:;|&<>`])(\/[^\s'"`;|&()<>]*)/g)) {
    const path = match[1];
    if (path === root || path.startsWith(root + '/') || /^\/dev\/(?:null|stdin|stdout|stderr)$|^\/(?:usr\/(?:local\/)?)?bin\/[\w.+-]+$/.test(path)) continue;
    return true;
  }
  return false;
}

/** A command for `sh` in a task's folder on a server, by the same rules as one on this PC. */
export function reviewServerCommand(source: string, directory: string): ShellReview {
  const review = reviewShellCommand(source, directory, 'sh');
  if (review.risks && (review.risks.includes(secretRisk) || outsideServerFolder(source, directory))) {
    return { blocked: 'Blocked. Choose a non-sensitive path in the task folder.' };
  }
  return review;
}

/**
 * Commands get an allowlisted environment: what Windows, PowerShell and common build tools need to start,
 * and nothing that could carry a credential. PowerShell can hang at startup without SystemDrive,
 * PSModulePath and the processor variables, so those are kept.
 */
const safeVariables = new Set(['path', 'pathext', 'systemroot', 'systemdrive', 'windir', 'temp', 'tmp', 'userprofile',
  'appdata', 'localappdata', 'comspec', 'homedrive', 'homepath', 'programfiles', 'programfiles(x86)', 'programw6432',
  'commonprogramfiles', 'commonprogramfiles(x86)', 'commonprogramw6432', 'programdata', 'allusersprofile', 'public',
  'psmodulepath', 'number_of_processors', 'processor_architecture', 'processor_identifier', 'processor_level',
  'processor_revision', 'os', 'driverdata', 'java_home', 'android_home', 'android_sdk_root', 'lang', 'home', 'term']);
const secretVariable = /key|token|secret|password|passwd|credential|auth|session|cookie|private/i;

export function commandEnvironment(source: NodeJS.ProcessEnv = process.env) {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || !safeVariables.has(name.toLowerCase()) || secretVariable.test(name)) continue;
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

/** What the model hears when a command fails with the network off. It may be why, and only a new request can change it. */
export const offlineHint = 'The network was off for this command. If it needs the network, send it again with network set to true, so the owner can decide.';

const sandboxLimits: Rule[] = [
  // Windows lets a program with a restricted token make a named pipe, but not open its other end. Node uses one for each program it reads from.
  { test: /\bspawn(?:Sync)?\b[^\n]{0,300}\bEPERM\b|\bEPERM\b[^\n]{0,40}\bspawn/, reason: 'Orbit’s sandbox stops Node from starting other programs and reading what they print, so tools such as Vitest, Jest and Vite can’t run in it. This says nothing about the code. The owner can run the command in their own terminal.' },
  { test: /SEC_E_NO_CREDENTIALS|0x8009030e/i, reason: 'Programs that use the TLS built into Windows, such as curl, can’t open https addresses in Orbit’s sandbox. Node, Python and Git can.' },
];

/** Why a failed command may have failed: a limit of the sandbox that its own message doesn't explain. */
export const sandboxLimit = (output: string) => sandboxLimits.find(rule => rule.test.test(output))?.reason;

function wrapper(command: string, offline = false) {
  return [
    // Encoded commands otherwise send progress records, including module startup, to stderr as CLIXML.
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$OutputEncoding = [Text.UTF8Encoding]::new($false)',
    // Windows PowerShell reads the proxy of the Windows account, which would answer on this PC.
    ...(offline ? ["[Net.WebRequest]::DefaultWebProxy = New-Object Net.WebProxy '" + noProxy + "', $true"] : []),
    '$global:LASTEXITCODE = 0',
    '& { ' + command + ' } 2>&1 | Out-String -Stream -Width 200',
    '$failed = -not $?',
    'if ($global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($failed) { exit 1 } else { exit 0 }',
  ].join('\n');
}

/** Stop descendants too, so inherited pipes cannot hold a timed-out process open. */
export function stopCommandTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') { child.kill(); return; }
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const killer = spawn(path.win32.resolve(root, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'],
    { windowsHide: true, stdio: 'ignore' });
  killer.once('error', () => child.kill());
  killer.once('exit', code => { if (code) child.kill(); });
}

export async function runShellCommand(
  directory: string, command: string, signal: AbortSignal, onOutput: (delta: string) => void,
  timeoutMs = 600_000, outputCap = 65_536, sandbox?: CommandSandbox,
): Promise<ShellResult> {
  // The last gate. Whoever approved the command, and however it got here, these never start.
  const blocked = stopText(commandDangers(command, directory));
  if (blocked) throw new Error(blocked);
  if (signal.aborted) return { state: 'stopped', output: '', truncated: false };
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const executable = path.win32.resolve(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(wrapper(command, sandbox?.offline), 'utf16le').toString('base64');
  // In the sandbox, a normal PowerShell starts the command's PowerShell under the write-restricted token.
  const launch = sandbox ? Buffer.from(launcherScript(sandbox.sid, sandbox.offline), 'utf16le').toString('base64') : encoded;
  const env = sandbox ? sandboxEnvironment(commandEnvironment(), sandbox, encoded) : commandEnvironment();
  return new Promise((done, fail) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', launch], {
      cwd: directory, shell: false, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let truncated = false;
    let forced: 'stopped' | 'timed-out' | 'failed' | undefined;
    let finished = false;
    const interrupt = (reason: NonNullable<typeof forced>) => {
      if (forced || finished) return;
      forced = reason;
      stopCommandTree(child);
      // A program the command left in the background keeps the output open after PowerShell exits. It is no
      // longer in the process tree, so close our end rather than wait for it.
      const release = () => { child.stdout.destroy(); child.stderr.destroy(); };
      if (child.exitCode !== null || child.signalCode !== null) release();
      else child.once('exit', release);
    };
    const abort = () => interrupt('stopped');
    const timeout = setTimeout(() => interrupt('timed-out'), timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    const cleanup = () => { finished = true; clearTimeout(timeout); signal.removeEventListener('abort', abort); };
    const buffer = (chunk: string) => {
      if (forced || finished) return;
      const allowed = chunk.slice(0, Math.max(0, outputCap - output.length));
      if (allowed.length < chunk.length) truncated = true;
      if (allowed) {
        output += allowed;
        try { onOutput(allowed); } catch { interrupt('failed'); }
      }
    };
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.setEncoding('utf8').on('error', () => interrupt('failed')).on('data', buffer);
    }
    child.on('error', () => { cleanup(); fail(new Error('Windows PowerShell could not start.')); });
    if (signal.aborted) abort();
    child.once('close', code => {
      const limit = sandbox && !forced && code !== 0 ? sandboxLimit(output) : undefined;
      if (limit) {
        output += (output.endsWith('\n') ? '' : '\n') + limit + '\n';
        try { onOutput(limit + '\n'); } catch { /* The command is over, and the result holds the text. */ }
      }
      cleanup();
      done({ state: forced ?? (code === 0 ? 'completed' : 'failed'), output, truncated, ...(code === null ? {} : { exitCode: code }) });
    });
  });
}
