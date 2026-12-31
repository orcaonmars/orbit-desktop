import { lstat, opendir, open, realpath } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import path, { win32 } from 'node:path';
import { Worker } from 'node:worker_threads';
import ignore, { type Ignore } from 'ignore';
import { fileErrorMessage } from '../friendly-error';

export const skippedFolders: ReadonlySet<string> = new Set(['node_modules', '.git', 'build', 'dist', 'release', '.next', 'target']);
const secret = /^(?:\.env.*|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.gnupg|id_(?:rsa|ecdsa|ed25519|dsa).*|credentials.*|signing.*\.properties|local\.properties|\.git|auth\.json|\.credentials\.json|\.netrc\.json)$|\.(?:pem|key|jks|keystore|p12|pfx)$/i;
const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;

/** Tool and repository configuration must stay under explicit owner review. */
export function requiresReview(file: string) {
  return /(?:^|[\\/])(?:\.orbit|\.git(?:hub)?|\.vscode|\.idea|\.husky|\.claude|\.codex|\.agents|\.gemini|\.cursor(?:rules)?|\.windsurf(?:rules)?|\.clinerules|\.devcontainer(?:\.json)?|\.mcp\.json|\.gitattributes|\.gitmodules|(?:AGENTS|ORBIT|CLAUDE|GEMINI)(?:\.local|\.override)?\.md)(?:[\\/]|$)/i.test(file);
}

export function isSecret(name: string) { return secret.test(name); }

export function relativeWorkspacePath(root: string, input: string, api = path): string {
  if (typeof input !== 'string' || !input || input.length > 4096 || /[\x00-\x1f<>|"*?]/.test(input)) throw new Error('Invalid workspace path.');
  const windows = api.sep === '\\';
  if (/^[\\/]{2}/.test(input) || /^[A-Za-z]:(?![\\/])/.test(input)) throw new Error('Network, device and drive-relative paths are blocked.');
  if (!windows && win32.isAbsolute(input) && !input.startsWith('/')) throw new Error('A Windows absolute path is outside this workspace.');
  const candidate = input.replaceAll('\\', api.sep).replaceAll('/', api.sep);
  const components = candidate.split(api.sep);
  if (components.includes('..')) throw new Error('Parent traversal is blocked.');
  const absolute = api.isAbsolute(candidate);
  for (const [index, part] of components.entries()) {
    if (!part || part === '.' || (absolute && windows && index === 0 && /^[A-Za-z]:$/.test(part))) continue;
    if (part.includes(':') || /[ .]$/.test(part) || reserved.test(part)) throw new Error('This Windows path is blocked.');
    if (isSecret(part)) throw new Error('Orbit skips secret files.');
  }
  const inside = api.relative(root, absolute ? api.resolve(candidate) : api.resolve(root, candidate));
  if (inside === '..' || inside.startsWith('..' + api.sep) || api.isAbsolute(inside)) throw new Error('The path is outside this workspace.');
  return inside;
}

const sameIdentity = (a: { dev: bigint; ino: bigint }, b: { dev: bigint; ino: bigint }) => a.dev === b.dev && a.ino === b.ino;
const identity = (stat: { dev: bigint; ino: bigint }) => stat.dev + ':' + stat.ino;

/** Checks the syntax before any file is read. Only the timed worker runs the match. */
export function searchRule(pattern: string): RegExp {
  if (typeof pattern !== 'string' || !pattern || pattern.length > 180) throw new Error('Enter a short regular expression.');
  try { return new RegExp(pattern, 'i'); }
  catch { throw new Error('Invalid regular expression.'); }
}

export function matchingLines(rule: RegExp, files: { path: string; text: string }[]): Promise<string> {
  return new Promise<string>((done, fail) => {
    const code = `const {parentPort,workerData} = require('node:worker_threads');
      const {rule,files} = workerData;
      const found = [];
      for (const file of files) {
        const lines = file.text.split(/\\r?\\n/);
        for (let i=0;i<lines.length&&found.length<100;i++) {
          const sample = lines[i].slice(0,4000);
          if (rule.test(sample)) found.push(file.path + ':' + (i+1) + ': ' + sample.slice(0,500));
        }
        if(found.length>=100) break;
      }
      parentPort.postMessage(found.join('\\n'));`;
    const worker = new Worker(code, { eval: true, workerData: { rule, files } });
    const timer = setTimeout(() => { void worker.terminate(); fail(new Error('The search timed out. Make the expression narrower.')); }, 1500);
    worker.once('message', (text: string) => {
      clearTimeout(timer);
      void worker.terminate();
      done(text || 'No matching lines.');
    });
    worker.once('error', () => { clearTimeout(timer); fail(new Error('Orbit could not complete this search.')); });
  });
}

export class Workspace {
  private constructor(readonly directory: string, readonly id: string) {}

  static async open(directory: string, previous?: string) {
    if (/^[\\/]{2}/.test(directory)) throw new Error('Choose a local workspace folder.');
    let root: string;
    let stat: BigIntStats;
    try {
      root = await realpath(directory);
      stat = await lstat(root, { bigint: true });
    } catch (error) {
      throw new Error(fileErrorMessage(error, 'the workspace folder') ?? 'Orbit could not open the workspace folder.');
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Choose a local workspace folder.');
    if (previous && previous !== identity(stat)) throw new Error('The workspace folder changed. Reopen it in a new task.');
    return new Workspace(root, identity(stat));
  }

  async resolve(input: string, create = false) {
    const local = relativeWorkspacePath(this.directory, input);
    const parts = local.split(path.sep).filter(Boolean);
    const rootStat = await lstat(this.directory, { bigint: true });
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || identity(rootStat) !== this.id) throw new Error('The workspace folder changed.');
    let current = this.directory;
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      let stat;
      try { stat = await lstat(current, { bigint: true }); }
      catch (error) {
        if (create && index === parts.length - 1 && (error as NodeJS.ErrnoException).code === 'ENOENT') return { location: current, local, stat: undefined };
        throw error;
      }
      if (stat.isSymbolicLink()) throw new Error('Symbolic links and junctions are blocked.');
      const resolved = await realpath(current);
      relativeWorkspacePath(this.directory, resolved);
      if (path.relative(current, resolved) !== '') throw new Error('Redirected paths are blocked.');
      if (index === parts.length - 1) return { location: current, local, stat };
      if (!stat.isDirectory()) throw new Error('A parent component is not a folder.');
    }
    return { location: current, local, stat: rootStat };
  }

  async bytes(input: string, limit = 1_048_576) {
    const first = await this.resolve(input);
    if (!first.stat?.isFile() || first.stat.nlink !== 1n) throw new Error('Choose a regular workspace file.');
    if (first.stat.size > BigInt(limit)) throw new Error('The file exceeds the reading limit.');
    const handle = await open(first.location, 'r');
    try {
      const [opened, current] = await Promise.all([handle.stat({ bigint: true }), this.resolve(input)]);
      if (!opened.isFile() || opened.nlink !== 1n || !current.stat || !sameIdentity(opened, first.stat) || !sameIdentity(opened, current.stat)) {
        throw new Error('The file changed while Orbit was opening it.');
      }
      const buffer = Buffer.alloc(limit + 1);
      let size = 0;
      while (size < buffer.length) {
        const result = await handle.read(buffer, size, buffer.length - size, size);
        if (!result.bytesRead) break;
        size += result.bytesRead;
      }
      if (size > limit) throw new Error('The file exceeds the reading limit.');
      return buffer.subarray(0, size);
    } finally { await handle.close(); }
  }

  async text(input: string, limit?: number) {
    const bytes = await this.bytes(input, limit);
    if (bytes.includes(0)) throw new Error('The file is not UTF-8 text.');
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error('The file is not UTF-8 text.'); }
  }

  async lines(input: string, start = 1, end = start + 199) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 1999) throw new Error('Choose a valid range of up to 2,000 lines.');
    return (await this.text(input)).split(/\r?\n/).slice(start - 1, end).map((line, i) => (start + i) + ': ' + line).join('\n').slice(0, 60_000);
  }

  async list(input = '.', max = 200, recursive = false) {
    const start = await this.resolve(input);
    if (!start.stat?.isDirectory()) throw new Error('Choose a workspace folder.');
    const paths: { path: string; kind: 'file' | 'folder' }[] = [];
    type Rule = { base: string; matcher: Ignore };
    const loadRule = async (local: string): Promise<Rule | undefined> => {
      try { return { base: local, matcher: ignore().add(await this.text(path.join(local, '.gitignore'), 32_768)) }; }
      catch { return undefined; }
    };
    const inherited: Rule[] = [];
    for (let parent = path.dirname(start.local); start.local; parent = path.dirname(parent)) {
      const rule = await loadRule(parent);
      if (rule) inherited.unshift(rule);
      if (parent === '.') break;
    }
    let examined = 0;
    const visit = async (local: string, rules: Rule[], depth: number): Promise<void> => {
      const folder = await this.resolve(local || '.');
      if (!folder.stat?.isDirectory()) return;
      const nextRule = await loadRule(local);
      const active = nextRule ? [...rules, nextRule] : rules;
      const entries = await opendir(folder.location);
      for await (const entry of entries) {
        if (paths.length >= max || ++examined > 10_000) break;
        if (entry.isSymbolicLink() || isSecret(entry.name) || skippedFolders.has(entry.name.toLowerCase())) continue;
        const child = path.join(local, entry.name);
        let hidden = false;
        for (const rule of active) {
          const query = path.relative(rule.base || '.', child).split(path.sep).join('/') + (entry.isDirectory() ? '/' : '');
          const result = rule.matcher.test(query);
          if (result.ignored || result.unignored) hidden = result.ignored;
        }
        if (hidden || (!entry.isDirectory() && !entry.isFile())) continue;
        try {
          const checked = await this.resolve(child);
          if (!checked.stat || (!entry.isDirectory() && checked.stat.nlink !== 1n)) continue;
        } catch { continue; }
        paths.push({ path: child.split(path.sep).join('/'), kind: entry.isDirectory() ? 'folder' : 'file' });
        if (recursive && entry.isDirectory() && depth < 10) await visit(child, active, depth + 1);
      }
    };
    await visit(start.local, inherited, 0);
    return paths.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }

  async search(pattern: string, input = '.') {
    const rule = searchRule(pattern);
    const start = await this.resolve(input);
    // A file path searches that one file; a folder path searches what list_files would show.
    const candidates = start.stat?.isFile()
      ? [{ path: start.local.split(path.sep).join('/'), kind: 'file' as const }]
      : await this.list(input, 200, true);
    const files: { path: string; text: string }[] = [];
    let size = 0;
    for (const item of candidates) {
      if (item.kind !== 'file' || size > 4_000_000) continue;
      try {
        const text = await this.text(item.path, 64_000);
        size += text.length;
        files.push({ path: item.path, text });
      } catch { /* Unreadable, oversized and binary files are skipped. */ }
    }
    return matchingLines(rule, files);
  }
}
