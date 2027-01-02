import { spawn, type ChildProcess } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, win32 } from 'node:path';

export type InstalledCli = { executable: string; prefix: string[] };

export async function executable(path: string) {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch { return false; }
}

/** Apply the same search policy to discovery and any helpers the installed program starts. */
export function cliSearchPath(value: string, cwd = process.cwd()): string[] {
  const directories = new Set<string>();
  for (const part of value.split(delimiter)) {
    const dir = part.replace(/^"|"$/g, '');
    if (!isAbsolute(dir) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(dir))) continue;
    const target = resolve(dir);
    if (!relative(cwd, target) || /[\\/]node_modules[\\/]\.bin$/i.test(target)) continue;
    directories.add(target);
  }
  return [...directories];
}

// The Codex app for Windows ships the CLI inside its Store package and does not add it to PATH.
// Only OpenAI's package, under the protected WindowsApps folder, is accepted.
const codexPackage = /^OpenAI\.Codex_\d+(?:\.\d+){1,3}_(?:x64|arm64|neutral)__2p2nqsd0c76g0$/i;

/** The CLI inside a reported Codex app install folder, or undefined when the folder is not OpenAI's package. */
export function codexAppExecutable(location: string, programFiles: string | undefined) {
  if (!programFiles || !win32.isAbsolute(programFiles) || !win32.isAbsolute(location)) return;
  const folder = win32.normalize(location.trim()).replace(/\\+$/, '');
  const parent = win32.dirname(folder);
  if (parent.toLowerCase() !== win32.join(programFiles, 'WindowsApps').toLowerCase()) return;
  if (!codexPackage.test(win32.basename(folder))) return;
  return win32.join(folder, 'app', 'resources', 'codex.exe');
}

let codexAppLookup: { at: number; found: Promise<string | undefined> } | undefined;
/** Tests replace the package lookup so a Codex app on the developer's PC is never used. */
export const cliTestHooks: { codexAppLocation?: () => Promise<string | undefined> } = {};

function codexAppLocation(): Promise<string | undefined> {
  const system = process.env.SystemRoot;
  if (!system || !win32.isAbsolute(system)) return Promise.resolve(undefined);
  const powershell = win32.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = "@(Get-AppxPackage -Name 'OpenAI.Codex')[0].InstallLocation";
  return new Promise(done => {
    let output = '';
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { SystemRoot: system }, timeout: 15_000 });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (text: string) => { if (output.length < 4096) output += text; });
    child.on('error', () => done(undefined));
    child.on('close', code => done(code === 0 ? output.trim() || undefined : undefined));
  });
}

async function codexAppCli(): Promise<string | undefined> {
  // One lookup a minute at most; installing the app needs no Pagoda restart.
  if (cliTestHooks.codexAppLocation || !codexAppLookup || Date.now() - codexAppLookup.at > 60_000) {
    codexAppLookup = { at: Date.now(), found: (cliTestHooks.codexAppLocation ?? codexAppLocation)().then(location => location && codexAppExecutable(location, process.env.ProgramFiles)) };
  }
  const file = await codexAppLookup.found;
  return file && await executable(file) ? file : undefined;
}

/** Search explicit, absolute PATH entries, never the task folder or shell aliases. */
export async function installedCli(name: 'codex' | 'ollama'): Promise<InstalledCli | undefined> {
  const windows = process.platform === 'win32';
  const directories = cliSearchPath(process.env.PATH ?? process.env.Path ?? '');
  const local = process.env.LOCALAPPDATA;
  if (windows && name === 'ollama' && local && isAbsolute(local)) directories.push(...cliSearchPath(join(local, 'Programs', 'Ollama')));
  for (const directory of directories) {
    const file = join(directory, name + (windows ? '.exe' : ''));
    if (await executable(file)) return { executable: file, prefix: [] };
    // npm on Windows installs a .cmd shim. Run its JS entry with node.exe instead
    // of passing a model, prompt or directory through cmd.exe.
    if (windows && name === 'codex') {
      const script = join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      if (!(await executable(script))) continue;
      for (const dir of directories) {
        const node = join(dir, 'node.exe');
        if (await executable(node)) return { executable: node, prefix: [script] };
      }
    }
  }
  if (windows && name === 'codex') {
    const app = await codexAppCli();
    if (app) return { executable: app, prefix: [] };
  }
}

// Sign-in and replies go through the same proxy and certificate settings as the rest of the PC.
const proxySettings = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'];
const networkSettings = [...proxySettings, 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'];

/** Do not forward provider credentials, interpreter overrides or shell startup hooks. */
export function cliEnvironment() {
  const env: NodeJS.ProcessEnv = { PATH: cliSearchPath(process.env.PATH ?? process.env.Path ?? '').join(delimiter) };
  for (const name of ['HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'PROGRAMFILES', 'PROGRAMDATA', 'LANG', 'LC_ALL',
    'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'CODEX_HOME', ...networkSettings]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  // Windows names are case-insensitive, so the lower-case forms would only duplicate the upper-case ones.
  if (process.platform !== 'win32') {
    for (const name of proxySettings.map(name => name.toLowerCase())) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
  }
  return env;
}

/** How the system would reach an address, such as "PROXY 127.0.0.1:7890;DIRECT". Set once the app is ready. */
export const systemNetwork: { resolveProxy?: (address: string) => Promise<string> } = {};

/**
 * Codex reads only environment variables, so on Windows it would miss a proxy set in the system's settings. Variables the
 * owner set come first. Codex gets one proxy for all its addresses, so this asks for the one it uses most.
 */
export async function systemProxyEnvironment(wait = 3000): Promise<NodeJS.ProcessEnv> {
  const set = [...proxySettings, ...proxySettings.map(name => name.toLowerCase())].some(name => process.env[name] !== undefined);
  if (process.platform !== 'win32' || !systemNetwork.resolveProxy || set) return {};
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<string>(resolve => { timer = setTimeout(resolve, wait, ''); });
    const answer = await Promise.race([systemNetwork.resolveProxy('https://chatgpt.com/'), late]);
    const [, kind, place] = /^\s*(PROXY|HTTPS)\s+((?:[\w.-]+|\[[\da-f:.]+\]):\d{1,5})\s*(?:;|$)/i.exec(answer) ?? [];
    if (!place) return {};
    const proxy = (kind.toUpperCase() === 'HTTPS' ? 'https://' : 'http://') + place;
    return { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1,::1' };
  } catch { return {}; } finally { clearTimeout(timer); }
}

function terminate(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    // The npm launcher starts a native child. Stopping only the parent leaves the turn running.
    const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    killer.on('exit', code => { if (code) child.kill(); });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export function stopped(signal: AbortSignal) {
  return new Error(signal.reason?.name === 'TimeoutError' ? 'The program took too long to respond. Try again.' : 'Stopped.');
}

/** Without `env`, this is Codex: every other program brings its own. */
export async function runCli(cli: InstalledCli, args: string[], signal: AbortSignal, options: {
  input?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
} = {}) {
  if (signal.aborted) throw stopped(signal);
  if (!isAbsolute(cli.executable) || cli.prefix.some(part => !isAbsolute(part))) throw new Error('Choose an installed program.');
  const env = options.env ?? { ...cliEnvironment(), ...await systemProxyEnvironment() };
  const directory = await mkdtemp(join(tmpdir(), 'orbit-cli-'));
  try {
    return await new Promise<number | null>((resolve, reject) => {
      if (signal.aborted) return reject(stopped(signal));
      const child = spawn(cli.executable, [...cli.prefix, ...args], {
        shell: false, windowsHide: true, detached: process.platform !== 'win32',
        env, cwd: directory, stdio: 'pipe',
      });
      let failure: Error | undefined;
      const fail = (error: Error) => {
        if (failure) return;
        failure = error;
        terminate(child);
        // A helper can keep the output open after the program exits. Close our end rather than wait for it.
        const release = () => { child.stdout.destroy(); child.stderr.destroy(); };
        if (child.exitCode !== null || child.signalCode !== null) release();
        else child.once('exit', release);
      };
      const abort = () => fail(stopped(signal));
      signal.addEventListener('abort', abort, { once: true });
      const programError = () => fail(new Error('Could not run the installed program. Check the installation and try again.'));
      child.on('error', programError);
      child.stdin.on('error', error => {
        if ((error as NodeJS.ErrnoException).code !== 'EPIPE') programError();
      });
      for (const stream of ['stdout', 'stderr'] as const) {
        child[stream].setEncoding('utf8').on('error', programError).on('data', (chunk: string) => {
          if (failure) return;
          try { options[stream]?.(chunk); } catch (error) { fail(error as Error); }
        });
      }
      child.on('close', code => {
        signal.removeEventListener('abort', abort);
        if (failure) reject(failure); else resolve(code);
      });
      child.stdin.end(options.input);
    });
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
