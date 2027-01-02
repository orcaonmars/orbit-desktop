import { lookLimits, nearest, searchResult, type Found } from '../look';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import ignore, { type Ignore } from 'ignore';
import type { FleetServer } from '../../fleet-types';
import type { WorkspaceChange } from '../../shared';
import { textChange } from '../journal';
import type { ShellResult } from '../shell';
import { isSecret, matchingLines, neverText, relativeWorkspacePath, searchRule, skippedFolders } from '../workspace';
import { findProgram } from './agents';

export const sshLimits = { connectSeconds: 15, stepMs: 60_000, commandMs: 600_000, stopMs: 6000, kept: 128 * 1024, listed: 10_000, searched: 600 } as const;

/** The server gave a clear no, or it was never reached. Nothing was changed or run there. */
export class ServerRefused extends Error { override name = 'ServerRefused'; }

const hostPattern = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}@)?[A-Za-z0-9][A-Za-z0-9._:-]{0,252}$/;

/** A name or address as the owner types it after `ssh`. It can't be read as an option, a command or a token of ssh's settings. */
export function serverHost(value: unknown): string {
  const host = typeof value === 'string' ? value.trim() : '';
  if (!hostPattern.test(host)) throw new Error('Enter the server as you type it after ssh, such as devbox or me@example.com.');
  return host;
}

const usable = (path: string) => path.length <= 1024 && !/[\x00-\x1f\x7f]/.test(path) && !path.split('/').some(part => part === '..' || isSecret(part));
/** `~/` is the home folder on the server. */
export function serverPath(value: unknown): string {
  const path = typeof value === 'string' ? value.trim() : '';
  if (!/^~?\/[^/]/.test(path) || !usable(path)) throw new Error('Enter the full path of a project folder on the server, such as /home/me/project or ~/project.');
  return path;
}

/** A server saved with a task. Anything unusual in it means that it isn't one Pagoda saved. */
export function savedServer(value: unknown): FleetServer | undefined {
  const { host, path, id } = (value ?? {}) as Partial<FleetServer>;
  if (typeof host !== 'string' || !hostPattern.test(host) || typeof path !== 'string' || !/^\/[^/]/.test(path) || !usable(path)) return;
  return typeof id === 'string' && /^\d{1,24}$/.test(id) ? { host, path, id } : undefined;
}

/** One word for `sh`, whatever it holds. */
export const quote = (text: string) => "'" + text.replaceAll("'", `'\\''`) + "'";

/**
 * The owner's own settings decide how to reach the server and which key to use. Pagoda only turns off what a task has no use for:
 * questions, terminals, forwarding of ports and keys, and commands on this PC.
 */
export const sshArgs = (host: string) => ['-T', ...['BatchMode=yes', 'ConnectTimeout=' + sshLimits.connectSeconds, 'ServerAliveInterval=15', 'ServerAliveCountMax=3',
  'ClearAllForwardings=yes', 'ForwardAgent=no', 'ForwardX11=no', 'PermitLocalCommand=no', 'ControlMaster=no', 'RemoteCommand=none', 'RequestTTY=no', 'LogLevel=ERROR']
  .flatMap(option => ['-o', option]), '--', host, 'sh -s'];

/** Plain words for what ssh said. Its own words can name keys, accounts and addresses, so they are never shown, saved or sent to a model. */
export function sshProblem(said: string, host: string): string {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(said)) return `The identity of ${host} changed since you last connected. Find out why before you use it again.`;
  if (/host key verification failed/i.test(said)) return `Your PC doesn’t know ${host} yet. Run ssh ${host} in a terminal once and check its fingerprint.`;
  if (/permission denied|too many authentication failures|no supported authentication/i.test(said)) {
    return `${host} didn’t accept the sign-in. Pagoda can’t type a password or passphrase, so ssh ${host} has to work in a terminal without asking for one. Adding your key to ssh-agent usually solves this.`;
  }
  if (/could not resolve hostname/i.test(said)) return `Your PC can’t find ${host}. Check the name.`;
  if (/connection refused|timed out|no route to host|network is unreachable/i.test(said)) return `${host} doesn’t answer. Check that it is on and that you can reach it.`;
  return '';
}

const refusals: Record<number, string> = {
  71: 'The folder on the server can’t be opened. Check its path.',
  72: 'The folder on the server changed. Choose it again in a new task.',
  73: 'Symbolic links on the server are blocked.',
  74: 'Choose a regular file in the folder.',
  75: 'The file exceeds the reading limit.',
  76: 'A file changed since review. Review a fresh proposal.',
  77: 'A file with this name was created since review. Review a fresh proposal.',
  78: 'That folder doesn’t exist on the server.',
  79: 'That file doesn’t exist on the server.',
  80: 'The server couldn’t write the file. Nothing was changed.',
};

/** Fails when any part of a path is a link. Its folders were checked by name before. */
const checks = `safe() {
  rest=$1; at=.
  while [ -n "$rest" ]; do
    part=\${rest%%/*}
    case $rest in */*) rest=\${rest#*/};; *) rest=;; esac
    at=$at/$part
    [ -L "$at" ] && return 1
  done
  return 0
}
plain() { [ -f "$1" ] && [ -n "$(find "$1" -prune -links 1 2>/dev/null)" ]; }
`;

interface Send { host: string; body: string; signal?: AbortSignal; ms: number;
  /** Most bytes to accept. Without it the start and the end of the output are kept, and the script is told when to stop. */
  limit?: number }
interface Answer { code: number; output: Buffer; truncated: boolean; ended?: 'stopped' | 'timed-out' }

/**
 * Runs one script with `sh` on the server. The script travels through ssh's input, so it shows up in no list of processes. A
 * script that arrives only in part is a syntax error and does nothing. Marks around the output keep a login message out of it.
 */
async function send({ host, body, signal, ms, limit }: Send): Promise<Answer> {
  signal?.throwIfAborted();
  const command = await findProgram('ssh') ?? (process.platform === 'win32' ? { executable: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe'), args: [] } : undefined);
  if (!command) throw new ServerRefused('Pagoda can’t find ssh on this PC. Install OpenSSH first.');
  const mark = randomBytes(16).toString('hex'), opening = Buffer.from('\n' + mark + '\n'), closing = '\n' + mark + ' ';
  return new Promise((resolve, reject) => {
    const child = spawn(command.executable, [...command.args, ...sshArgs(host)], { cwd: homedir(), windowsHide: true, stdio: 'pipe', env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never' } });
    let head: Buffer = Buffer.alloc(0), tail: Buffer = Buffer.alloc(0), said = '', dropped = false, started = false, settled = false, ended: Answer['ended'], last: NodeJS.Timeout | undefined;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(last);
      signal?.removeEventListener('abort', stop);
      child.stdin.destroy();
      // Something the command left behind can hold the connection open.
      setTimeout(() => child.kill(), 500).unref();
      finish();
    };
    const fail = (error: Error) => settle(() => reject(error));
    const lost = () => {
      if (signal?.aborted) return signal.reason instanceof Error ? signal.reason : new Error('Stopped.');
      const known = started ? '' : sshProblem(said, host);
      return known ? new ServerRefused(known) : new Error(ended === 'timed-out' && !started ? `${host} took too long to answer.` : `The connection to ${host} ended early.`);
    };
    // The end of the input tells the script to stop its command. Without an answer soon after, the connection is closed.
    const end = (why: 'stopped' | 'timed-out') => {
      if (settled || ended) return;
      ended = why;
      if (limit !== undefined || !started) return fail(lost());
      child.stdin.end();
      last = setTimeout(() => fail(lost()), sshLimits.stopMs);
    };
    const stop = () => end('stopped');
    const timer = setTimeout(() => end('timed-out'), ms);
    const read = () => {
      if (!started) {
        const at = head.indexOf(opening);
        if (at < 0) return head.length > 256 * 1024 && fail(new ServerRefused(`${host} sent something Pagoda doesn’t understand. The server needs a POSIX shell, so Windows servers don’t work.`));
        started = true;
        head = head.subarray(at + opening.length);
      }
      if (limit === undefined && head.length > sshLimits.kept) {
        const more = Buffer.concat([tail, head.subarray(sshLimits.kept)]);
        head = Buffer.from(head.subarray(0, sshLimits.kept));
        dropped ||= more.length > sshLimits.kept;
        tail = Buffer.from(more.subarray(-sshLimits.kept));
      }
      const all = tail.length ? tail : head, at = all.lastIndexOf(closing);
      const code = at < 0 ? null : /^(\d{1,3})\n/.exec(all.subarray(at + closing.length, at + closing.length + 8).toString('latin1'));
      if (code) {
        const output = tail.length ? Buffer.concat([head, ...(dropped ? [Buffer.from('\n[Part of the output was left out]\n')] : []), tail.subarray(0, at)]) : head.subarray(0, at);
        return settle(() => resolve({ code: Number(code[1]), output, truncated: dropped, ...(ended ? { ended } : {}) }));
      }
      if (limit !== undefined && head.length > limit + 4096) fail(new ServerRefused('The server sent more than Pagoda reads at once.'));
    };
    child.stdout.on('data', (data: Buffer) => {
      if (settled) return;
      if (tail.length) tail = Buffer.concat([tail, data]); else head = Buffer.concat([head, data]);
      if (tail.length > 2 * sshLimits.kept) { dropped = true; tail = Buffer.from(tail.subarray(-sshLimits.kept)); }
      read();
    });
    child.stderr.on('data', (data: Buffer) => { said = (said + data.toString('utf8')).slice(-8192); });
    child.stdin.on('error', () => {});
    child.on('error', () => fail(new ServerRefused('Pagoda couldn’t start ssh on this PC.')));
    child.on('close', () => fail(lost()));
    signal?.addEventListener('abort', stop, { once: true });
    const script = `{\nprintf '\\n%s\\n' '${mark}'\n(\n${body}\n)\nprintf '\\n%s %s\\n' '${mark}' "$?"\nexit 0\n}\n`;
    if (limit === undefined) child.stdin.write(script); else child.stdin.end(script);
  });
}

/** Files as `size path`, then their bytes. */
const pack = `pack() {
  while IFS= read -r file; do
    file=\${file#./}
    safe "$file" && plain "./$file" || continue
    size=$(($(wc -c < "./$file")))
    [ "$size" -le "$1" ] || continue
    total=$((total + size))
    [ "$total" -le 4000000 ] || break
    printf '%s %s\\n' "$size" "$file"
    head -c "$size" "./$file"
    printf '\\n'
  done
}
total=0
`;
export function unpack(bytes: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (let at = 0; at < bytes.length;) {
    const line = bytes.indexOf(10, at), header = line < 0 ? null : /^(\d{1,8}) (.+)$/.exec(bytes.subarray(at, line).toString('utf8'));
    if (!header) break;
    const start = line + 1, end = start + Number(header[1]);
    // A file that changed size while it was read breaks the count, so the rest can't be trusted.
    if (bytes[end] !== 10) break;
    files.set(header[2], bytes.subarray(start, end));
    at = end + 1;
  }
  return files;
}

function utf8(bytes: Buffer) {
  if (bytes.includes(0)) throw new ServerRefused('The file is not UTF-8 text.');
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ServerRefused('The file is not UTF-8 text.'); }
}

/** A project folder on a server, with the same tools as a folder on this PC. Every call checks that it is still the same folder. */
export class ServerFolder {
  constructor(readonly server: FleetServer, readonly signal?: AbortSignal) {}

  /** Connects once and finds the folder's real path. */
  static async open(host: unknown, path: unknown, signal?: AbortSignal): Promise<FleetServer> {
    const name = serverHost(host), wanted = serverPath(path);
    const place = wanted.startsWith('~') ? '"$HOME"/' + quote(wanted.slice(2)) : quote(wanted);
    const { code, output } = await send({ host: name, signal, ms: sshLimits.stepMs, limit: 8192,
      body: `cd -- ${place} 2>/dev/null || exit 71\n[ "$(pwd -P)" != "$(cd && pwd -P)" ] || exit 70\nset -- $(ls -di .)\nprintf '%s %s' "$1" "$(pwd -P)"` });
    if (code === 70) throw new ServerRefused('Choose a project folder, not the whole home folder.');
    if (code) throw new ServerRefused(refusals[code] ?? refusals[71]);
    const [, id, real] = /^(\d+) ([^]*)$/.exec(output.toString('utf8')) ?? [];
    const server = savedServer({ host: name, path: real, id });
    if (!server) throw new ServerRefused('Pagoda can’t work in that folder on the server. Choose a project folder.');
    return server;
  }

  async #run(body: string, options: { limit?: number; ms?: number } = {}) {
    const { host, path, id } = this.server;
    return send({ host, signal: this.signal, ms: options.ms ?? sshLimits.stepMs, ...('limit' in options ? { limit: options.limit } : {}),
      body: `cd -- ${quote(path)} 2>/dev/null || exit 71\n[ "$(pwd -P)" = ${quote(path)} ] || exit 72\nset -- $(ls -di .)\n[ "$1" = '${id}' ] || exit 72\n${checks}${body}` });
  }

  async #ask(body: string, limit: number) {
    const { code, output } = await this.#run(body, { limit });
    if (code) throw new ServerRefused(refusals[code] ?? 'The server couldn’t do this step.');
    return output;
  }

  #local(input: string) {
    try { return relativeWorkspacePath(this.server.path, input, posix); }
    catch (error) { throw new ServerRefused(error instanceof Error ? error.message : 'Invalid workspace path.'); }
  }

  /** Undefined when there is no such file. */
  async #text(local: string, limit: number) {
    if (!local) throw new ServerRefused('Choose a file within the workspace.');
    const file = quote('./' + local);
    const { code, output } = await this.#run(`safe ${quote(local)} || exit 73\n[ -e ${file} ] || exit 79\nplain ${file} || exit 74\n[ "$(wc -c < ${file})" -le ${limit} ] || exit 75\ncat ${file}`, { limit });
    if (code === 79) return;
    if (code) throw new ServerRefused(refusals[code] ?? 'The server couldn’t read the file.');
    return utf8(output);
  }

  async lines(input: string, start = 1, end = start + 199) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 1999) throw new Error('Choose a valid range of up to 2,000 lines.');
    return (await this.whole(input)).split(/\r?\n/).slice(start - 1, end).map((line, i) => (start + i) + ': ' + line).join('\n').slice(0, 60_000);
  }

  async whole(input: string) {
    const text = await this.#text(this.#local(input), 1_048_576);
    if (text === undefined) throw new ServerRefused(refusals[79]);
    return text;
  }

  async list(input = '.', max = 200) { return (await this.survey(input, max)).items; }

  async survey(input = '.', max = 200): Promise<{ items: Found[]; more: boolean }> {
    const local = this.#local(input), start = quote('./' + (local || '.'));
    // `./.` would come back in front of each path.
    const from = local ? start : '.', parents = local ? local.split('/').map((_, index, parts) => parts.slice(0, index).join('/')) : [];
    const names = [...skippedFolders].map(name => '-name ' + quote(name)).join(' -o '), skip = `-maxdepth 11 -type d \\( ${names} \\) -prune -o`;
    const output = await this.#ask(`safe ${quote(local)} || exit 73\n[ -d ${start} ] || exit 78\n${pack}`
      + `find ${from} ${skip} -type d -print 2>/dev/null | head -n ${sshLimits.listed}\necho //\nfind ${from} ${skip} -type f -links 1 -print 2>/dev/null | head -n ${sshLimits.listed}\necho //\n`
      + `{ ${parents.map(folder => 'echo ' + quote('./' + (folder && folder + '/') + '.gitignore') + '; ').join('')}find ${from} ${skip} -type f -name .gitignore -print 2>/dev/null; } | head -n 300 | pack 32768`, 8 * 1024 * 1024);
    const text = output.toString('latin1'), first = text.startsWith('//\n') ? 0 : text.indexOf('\n//\n') + 1, second = text.indexOf('\n//\n', first + 2) + 1;
    const paths = (from: number, to: number) => output.subarray(from, to).toString('utf8').split('\n').filter(line => line.startsWith('./')).map(line => line.slice(2));
    const rules = [...unpack(output.subarray(second + 3))].map(([file, bytes]): [string, Ignore] => [posix.dirname(file), ignore().add(bytes.toString('utf8'))])
      .sort((a, b) => a[0].length - b[0].length);
    const hidden = (path: string, folder: boolean) => {
      let result = false;
      for (const [base, matcher] of rules) {
        if (base !== '.' && !path.startsWith(base + '/')) continue;
        const { ignored, unignored } = matcher.test((base === '.' ? path : path.slice(base.length + 1)) + (folder ? '/' : ''));
        if (ignored || unignored) result = ignored;
      }
      return result;
    };
    const found = [...paths(0, first).map(path => ({ path, kind: 'folder' as const })), ...paths(first, second).map(path => ({ path, kind: 'file' as const }))]
      .filter(item => item.path !== local && !item.path.split('/').some(part => isSecret(part) || skippedFolders.has(part.toLowerCase())));
    const closed = new Set(found.filter(item => item.kind === 'folder' && hidden(item.path, true)).map(item => item.path));
    const inside = (path: string) => path.split('/').some((_, index, parts) => closed.has(parts.slice(0, index + 1).join('/')));
const shown = found.filter(item => !inside(item.path) && !hidden(item.path, item.kind === 'folder'));
    return { items: nearest(shown, max), more: shown.length > max || [paths(0, first), paths(first, second)].some(list => list.length >= sshLimits.listed) };
  }

  async search(pattern: string, input = '.') {
    const rule = searchRule(pattern), local = this.#local(input);
    const single = local ? !(await this.#ask(`safe ${quote(local)} || exit 73\n[ -d ${quote('./' + local)} ] && echo folder; exit 0`, 100)).length : false;
    const { items, more } = single ? { items: [{ path: local, kind: 'file' as const }], more: false } : await this.survey(input, sshLimits.searched);
    const wanted = items.filter(item => item.kind === 'file' && !neverText.test(item.path)).map(item => item.path), hits: string[] = [];
    let searched = 0, unread = 0;
    while (searched < wanted.length && hits.length < lookLimits.hits) {
      // Together these stay under the 4 MB that one answer may hold.
      const some = wanted.slice(searched, searched + 60);
      searched += some.length;
      const sent = new Map(unpack(await this.#ask(`${pack}printf '%s\\n' ${some.map(quote).join(' ')} | pack 64000`, 16 * 1024 * 1024)));
      unread += some.filter(path => !sent.has(path)).length;
      const files = [...sent].flatMap(([path, bytes]) => { try { return [{ path, text: utf8(bytes) }]; } catch { return []; } });
      hits.push(...await matchingLines(rule, files, lookLimits.hits - hits.length));
    }
    return searchResult(hits, { searched, unread, more: hits.length < lookLimits.hits && more });
  }

  /** The change as it would be made now. */
  async preview(input: string, value: string, find?: string): Promise<WorkspaceChange> {
    const local = this.#local(input), before = await this.#text(local, 262_144) ?? null;
    return { path: local, before, after: textChange(before, value, find) };
  }

  /**
   * Writes only when the file still holds what the owner reviewed. The new text takes the file's place in one step, once all of
   * it is there: some shells drop a character that they were sent.
   */
  async write(change: WorkspaceChange) {
    const local = this.#local(change.path), file = quote('./' + local), folder = quote('./' + posix.dirname(local));
    const part = quote('./' + posix.join(posix.dirname(local), '.orbit-part-' + randomUUID()));
    const same = `safe ${quote(local)} || drop 73\n` + (change.before === null ? `[ ! -e ${file} ] || drop 77\n`
      : `plain ${file} || drop 74\n[ "$(cat ${file}; printf x)" = ${quote(change.before + 'x')} ] || drop 76\n`);
    await this.#ask(`drop() { rm -f ${part}; exit "$1"; }\n[ -d ${folder} ] || exit 78\n${same}`
      + (change.before === null ? '' : `cp -p ${file} ${part} 2>/dev/null || drop 80\n`)
      + `printf '%s' ${quote(change.after ?? '')} 2>/dev/null > ${part} || drop 80\n[ "$(wc -c < ${part})" -eq ${Buffer.byteLength(change.after ?? '')} ] || drop 80\n${same}`
      + (change.before === null ? `ln ${part} ${file} 2>/dev/null || drop 80\nrm -f ${part}` : `mv -f ${part} ${file} 2>/dev/null || drop 80`), 1024);
  }

  /**
   * One approved command, with the server's usual PATH and little else from its environment. It gets its own process group, which
   * ends with the command, on Stop and when the connection breaks.
   */
  async command(source: string, ms: number = sshLimits.commandMs): Promise<ShellResult> {
    const line = `env -i PATH="$PATH" HOME="$HOME" USER="\${USER:-}" LOGNAME="\${LOGNAME:-}" LANG="\${LANG:-C}" TERM=dumb sh -c ${quote(source)} </dev/null 2>&1 3<&- &`;
    const { code, output, truncated, ended } = await this.#run(`exec 3<&0
if command -v setsid >/dev/null 2>&1; then setsid ${line}
else set -m; ${line} set +m; fi
run=$!
( cat <&3 >/dev/null; kill -TERM -"$run"; sleep 3; kill -KILL -"$run" ) </dev/null >/dev/null 2>&1 &
watch=$!
wait "$run" 2>/dev/null; result=$?
kill "$watch" 2>/dev/null
kill -TERM -"$run" 2>/dev/null
exit "$result"`, { ms });
    // The folder checks end with these codes before anything starts. A command can end with them too, but not without a word.
    if (!output.length && (code === 71 || code === 72)) throw new ServerRefused(refusals[code]);
    return { state: ended ?? (code ? 'failed' : 'completed'), output: output.toString('utf8'), truncated, exitCode: code };
  }
}
