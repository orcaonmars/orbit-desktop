import { lstat, opendir, open, realpath } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import path, { win32 } from 'node:path';
import { Worker } from 'node:worker_threads';
import ignore, { type Ignore } from 'ignore';
import { fileErrorMessage } from '../friendly-error';
import { lookLimits, nearest, searchResult, type Found } from './look';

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
    if (isSecret(part)) throw new Error('Pagoda skips secret files.');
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

/** Up to `max` matches, each with its file and line number. */
export function matchingLines(rule: RegExp, files: { path: string; text: string }[], max: number = lookLimits.hits): Promise<string[]> {
  return new Promise<string[]>((done, fail) => {
    const code = `const {parentPort,workerData} = require('node:worker_threads');
      const {rule,files,max} = workerData;
      const found = [];
      for (const file of files) {
        const lines = file.text.split(/\\r?\\n/);
        for (let i=0;i<lines.length&&found.length<max;i++) {
          const sample = lines[i].slice(0,4000);
          if (rule.test(sample)) found.push(file.path + ':' + (i+1) + ': ' + sample.slice(0,500));
        }
        if(found.length>=max) break;
      }
      parentPort.postMessage(found);`;
    const worker = new Worker(code, { eval: true, workerData: { rule, files, max } });
    let timer: NodeJS.Timeout | undefined;
    // The time counts from the start of the match, so a busy PC isn't taken for a slow expression.
    worker.once('online', () => {
      timer = setTimeout(() => { void worker.terminate(); fail(new Error('The search timed out. Make the expression narrower.')); }, 1500);
    });
    worker.once('message', (found: string[]) => {
      clearTimeout(timer);
      void worker.terminate();
      done(found);
    });
    worker.once('error', () => { clearTimeout(timer); fail(new Error('Pagoda could not complete this search.')); });
  });
}

/** Files that are never text, so a search doesn't read them. */
export const neverText = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|icns|woff2?|ttf|otf|eot|mp[34]|m4a|mov|webm|ogg|wav|flac|pdf|docx|xlsx|pptx|zip|gz|7z|rar|jar|exe|dll|so|dylib|node|wasm|class|pyc|o|a|lib|pdb|db|sqlite3?)$/i;
const searchLimits = { files: 5000, file: 1_048_576, batch: 4_000_000, total: 60_000_000 } as const;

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
      throw new Error(fileErrorMessage(error, 'the workspace folder') ?? 'Pagoda could not open the workspace folder.');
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
        throw new Error('The file changed while Pagoda was opening it.');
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

  async list(input = '.', max = 200, recursive = false) { return (await this.survey(input, max, recursive)).items; }

  /** What a folder holds, the nearest entries first when there are more than `max`. */
  async survey(input = '.', max = 200, recursive = true): Promise<{ items: Found[]; more: boolean }> {
    const start = await this.resolve(input);
    if (!start.stat?.isDirectory()) throw new Error('Choose a workspace folder.');
    const paths: Found[] = [];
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
    let examined = 0, more = false;
    let waiting: { local: string; rules: Rule[]; depth: number }[] = [{ local: start.local, rules: inherited, depth: 0 }];
    const visit = async ({ local, rules, depth }: typeof waiting[number]): Promise<void> => {
      const folder = await this.resolve(local || '.');
      if (!folder.stat?.isDirectory()) return;
      const nextRule = await loadRule(local);
      const active = nextRule ? [...rules, nextRule] : rules;
      const entries = await opendir(folder.location);
      for await (const entry of entries) {
        if (++examined > 20_000) { more = true; return; }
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
        if (recursive && entry.isDirectory()) { if (depth < 10) waiting.push({ local: child, rules: active, depth: depth + 1 }); else more = true; }
      }
    };
    // One whole level after the other, so the first large folder can't use up the whole list.
    while (waiting.length && paths.length <= max && !more) {
      const level = waiting;
      waiting = [];
      for (const folder of level) await visit(folder);
    }
    return { items: nearest(paths, max), more: more || paths.length > max || waiting.length > 0 && recursive };
  }

  whole(input: string) { return this.text(input); }

  async search(pattern: string, input = '.') {
    const rule = searchRule(pattern);
    const start = await this.resolve(input);
    // A file path searches that one file; a folder path searches what list_files would show.
    const { items, more } = start.stat?.isFile()
      ? { items: [{ path: start.local.split(path.sep).join('/'), kind: 'file' as const }], more: false }
      : await this.survey(input, searchLimits.files);
    const files = items.filter(item => item.kind === 'file' && !neverText.test(item.path));
    const hits: string[] = [];
    let searched = 0, unread = 0, total = 0;
    while (searched < files.length && hits.length < lookLimits.hits && total < searchLimits.total) {
      const batch: { path: string; text: string }[] = [];
      for (let size = 0; searched < files.length && size < searchLimits.batch;) {
        const some = files.slice(searched, searched + 16);
        searched += some.length;
        for (const [index, read] of (await Promise.allSettled(some.map(file => this.text(file.path, searchLimits.file)))).entries()) {
          if (read.status === 'fulfilled') { size += read.value.length; batch.push({ path: some[index].path, text: read.value }); }
          else if (/reading limit/.test(String(read.reason))) unread++;
        }
        if (size >= searchLimits.batch) total += size;
      }
      hits.push(...await matchingLines(rule, batch, lookLimits.hits - hits.length));
    }
    return searchResult(hits, { searched, unread, more: hits.length < lookLimits.hits && (more || searched < files.length) });
  }
}
