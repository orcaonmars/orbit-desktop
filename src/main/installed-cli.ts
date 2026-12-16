import { spawn, type ChildProcess } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';

export type InstalledCli = { executable: string; prefix: string[] };

async function executable(path: string) {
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
}

// Sign-in and replies go through the same proxy and certificate settings as the rest of the PC.
const proxySettings = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'];
const networkSettings = [...proxySettings, 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'];

/** Do not forward provider credentials, interpreter overrides or shell startup hooks. */
function cliEnvironment() {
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

export async function runCli(cli: InstalledCli, args: string[], signal: AbortSignal, options: {
  input?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
} = {}) {
  if (signal.aborted) throw stopped(signal);
  if (!isAbsolute(cli.executable) || cli.prefix.some(part => !isAbsolute(part))) throw new Error('Choose an installed program.');
  const directory = await mkdtemp(join(tmpdir(), 'orbit-cli-'));
  try {
    return await new Promise<number | null>((resolve, reject) => {
      if (signal.aborted) return reject(stopped(signal));
      const child = spawn(cli.executable, [...cli.prefix, ...args], {
        shell: false, windowsHide: true, detached: process.platform !== 'win32',
        env: cliEnvironment(), cwd: directory, stdio: 'pipe',
      });
      let failure: Error | undefined;
      const fail = (error: Error) => {
        if (failure) return;
        failure = error;
        terminate(child);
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
