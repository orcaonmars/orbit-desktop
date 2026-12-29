import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { defaultStops, matchesPattern, normalCommand, type NeverRun } from '../never-run';
import { gitAlias, mainCopy, sharedBranch } from './danger-git';
import { readStages, unknown, type Dialect, type Stage, type Word } from './danger-parse';

const branchRisk = 'Throws away work on a branch others may use';

/**
 * The one list of dangerous commands. Those in `hard` never run by default: no approval, mode, saved permission, hook or
 * lead model can start them. The others always need a person's fresh yes. It reads the command line and can't see what
 * a script or program does once it runs, so it is a safety net, not a sandbox.
 */
export const dangerReasons = {
  shutdown: 'Shuts down or restarts this PC',
  disk: 'Changes disks, partitions or startup settings',
  outside: 'Deletes files or folders outside the project',
  gitfolder: 'Deletes the project’s Git history',
  force: 'Force-pushes and can overwrite remote history',
  wipe: 'Throws away work in your main copy of the project',
  registry: 'Deletes Windows registry keys for the whole PC',
  firewall: 'Changes the firewall',
  service: 'Starts, stops or changes system services',
  download: 'Runs code straight from the internet',
  encoded: 'Runs an encoded command',
  credentials: 'Reads saved keys, passwords or browser data',
  custom: 'Matches your own never-run list',
  container: 'Deletes containers, images or their data',
  cluster: 'Deletes resources from a Kubernetes cluster',
  reset: branchRisk,
  sharedReset: branchRisk,
  database: 'Deletes database tables or their data',
  gitmove: 'Moves the project’s Git history away',
  unclear: 'Deletes a folder Orbit can’t identify',
  hidden: 'Hides what it runs, so Orbit can’t check it',
} as const;
export type Danger = keyof typeof dangerReasons;

const order = Object.keys(dangerReasons) as Danger[];
const depthLimit = 16;
const textLimit = 20_000;
const partLimit = 100_000;

/** What the parts of one command line do together. */
interface Line {
  /** It downloads something. */
  fetch: boolean;
  /** It decodes something. */
  decode: boolean;
  /** It runs text or a program that can't be read. */
  opaque: boolean;
  /** It names the registry of the whole PC. */
  machineKeys: boolean;
  /** It deletes an item whose name can't be read. */
  deletesUnknown: boolean;
  /** Names of the files it downloads. */
  files: Set<string>;
  /** Variables that hold a list of files. */
  walks: Map<string, Walk>;
  /** Every command in it, for the owner's own patterns. */
  parts: string[];
  size: number;
}
const freshLine = (): Line => ({ fetch: false, decode: false, opaque: false, machineKeys: false, deletesUnknown: false, files: new Set(), walks: new Map(), parts: [], size: 0 });
function addPart(line: Line, text: string) {
  if (line.size > partLimit) return;
  line.size += text.length;
  line.parts.push(normalCommand(text.replaceAll(unknown, '')));
}

interface Context {
  found: Set<Danger>;
  line: Line;
  /** The project. Without one, every path counts as outside. */
  root?: string;
  /** The folder a relative path starts from, or nothing once a command moved somewhere that can't be read. */
  base?: string;
  /** An external program starts in its own directory. The project cannot prove its branch is private. */
  unknownStart?: boolean;
  dialect: Dialect;
  depth: number;
  /** An earlier command on the same line may have switched branch. */
  switched?: 'private' | 'shared';
  /** What the variable of the loop around this command stands for. */
  item?: Walk;
}

const has = (text: string) => text.includes(unknown);
const list = (text: string) => new Set(text.split(' '));
const plain = (text: string): Word => ({ text, quoted: false });
/** Words joined for a second program to read again. */
const joined = (words: readonly Word[]) => words.map(({ text }) => /\s/.test(text) && !text.includes('"') ? '"' + text + '"' : text).join(' ');
/** A command that a program hands to a shell. One word is the whole command line, as with `git submodule foreach 'git push -f'`. */
const commandLine = (words: readonly Word[]) => words.length === 1 ? words[0].text : joined(words);

const shims = /^(npm|npx|pnpm|pnpx|yarn|bun|bunx|rimraf|prisma|knex|sequelize|typeorm|supabase|wrangler|docker|kubectl|flyway|liquibase|rails|rake)\.(?:cmd|bat)$/;
/** The program a word starts, without its folder or Windows ending. */
function programName(text: string, context: Context) {
  const name = text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1).toLowerCase();
  // `./service` is the project's own script when that file is there.
  if (/^\.[\\/]/.test(text) && context.base && !name.endsWith('.exe') && existsSync(path.resolve(context.base, text))) return '';
  return name.replace(/\.(?:exe|com)$/, '').replace(shims, '$1');
}

const none = new Set<string>();
/** Drops the options before a subcommand. Options in `values` take the next word too. */
function afterOptions(words: readonly Word[], values: ReadonlySet<string>) {
  let index = 0;
  while (index < words.length && words[index].text.startsWith('-')) {
    if (words[index].text === '--') { index++; break; }
    index += values.has(words[index].text) ? 2 : 1;
  }
  return words.slice(index);
}

function realPath(target: string, api: Pick<typeof path, 'join' | 'dirname' | 'basename'>): string {
  let rest = '';
  for (let current = target; ;) {
    try { return api.join(realpathSync.native(current), rest); } catch { /* Resolve the part that exists. */ }
    const parent = api.dirname(current);
    if (parent === current) return target;
    rest = api.join(api.basename(current), rest);
    current = parent;
  }
}

const drivePath = /^[a-z]:[\\/]/i;
const fileName = (text: string) => text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1).toLowerCase();
/** Resolves a path against the current folder, or nothing when its value isn't known before the command runs. */
function located(text: string, context: Context): string | undefined {
  const from = context.base ?? context.root;
  const windows = from === undefined ? process.platform === 'win32' || /^[a-z]:/i.test(text) : drivePath.test(from);
  let target = text.replace(/^microsoft\.powershell\.core\\/i, '').replace(/^filesystem::/i, '');
  // Git Bash and WSL write C:\ as /c/ and /mnt/c/.
  if (windows) target = target.replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, '$1:/');
  if (!target || has(target) || /^~|%[^%]+%/.test(target)) return;
  if (windows && /^[^\\/]*:/.test(target) && !/^[a-z]:([\\/]|$)/i.test(target)) return;
  if (windows && /^[a-z]:$/i.test(target)) target += '\\';
  const api = windows ? path.win32 : path.posix;
  if (context.base === undefined && !api.isAbsolute(target)) return;
  return api.resolve(context.base ?? '/', target);
}

/** The person's own folders, by the names shells give them. */
const homePath = /^~|^(?:\uE000%x%|\uE000)?\$\{?(?:home\b|env:(?!port\b))|%(?!x%)[^%\s]+%/i;
/** Whether a path is inside the project. A path whose value isn't known yet is `unknown`. */
function place(text: string, context: Context): 'in' | 'out' | 'unknown' {
  if (homePath.test(text)) return 'out';
  // A wildcard only picks names, so judge the folder it looks in.
  const wild = text.search(/[*?[]/);
  // What follows a wildcard could still climb out again.
  if (wild >= 0 && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(text.slice(wild))) return 'out';
  const target = located(wild < 0 ? text : text.slice(0, wild).replace(/[^\\/]*$/, '') || '.', context);
  // Another PowerShell drive, such as the registry, is never the project.
  if (target === undefined) return !has(text) && /^[\w.]{2,}:/.test(text) ? 'out' : 'unknown';
  if (context.root === undefined) return 'out';
  const api = drivePath.test(target) ? path.win32 : path.posix;
  const inside = api.relative(realPath(context.root, api), realPath(target, api));
  return /^\.\.(?:[\\/]|$)/.test(inside) || api.isAbsolute(inside) ? 'out' : 'in';
}

/** Matches one lower-case file name against a shell wildcard. Names and wildcards here are short. */
export function glob(pattern: string, name: string): boolean {
  if (!pattern) return !name;
  if (pattern[0] === '*') return glob(pattern.slice(1), name) || !!name && glob(pattern, name.slice(1));
  if (!name) return false;
  const end = pattern[0] === '[' ? pattern.indexOf(']', 2) : -1;
  if (end > 0) {
    const not = /[!^]/.test(pattern[1]);
    let inside = false;
    for (let index = not ? 2 : 1; index < end; index++) {
      const to = pattern[index + 1] === '-' && index + 2 < end ? pattern[index + 2] : pattern[index];
      inside ||= name[0] >= pattern[index] && name[0] <= to;
      if (to !== pattern[index]) index += 2;
    }
    return inside !== not && glob(pattern.slice(end + 1), name.slice(1));
  }
  return (pattern[0] === '?' || pattern[0] === name[0]) && glob(pattern.slice(1), name.slice(1));
}
const wildcard = /[*?[]/;
/** Whether a wildcard that spells out the leading dot picks one of these names. */
const dotted = (part: string, names: readonly string[]) => part.startsWith('.') && wildcard.test(part) && part.length < 24
  && names.some(name => glob(part.replace(/\*+/g, '*').toLowerCase(), name));

/** Whether deleting `text` takes `.git` with it: the folder itself, something in it, or the project folder that holds it. */
function holdsGit(text: string, context: Context, recursive: boolean, force: boolean): boolean {
  const parts = text.replaceAll('\\', '/').replace(/(?<=.)\/+$/, '').toLowerCase().split('/');
  const last = parts.at(-1) ?? '';
  if (last === '.git' || recursive && parts.includes('.git')) return true;
  if (!recursive) return false;
  if (dotted(last, ['.git'])) return true;
  // A bare wildcard only reaches hidden folders when PowerShell is told to.
  if (wildcard.test(last) && !(context.dialect === 'ps' && force && /^\*(?:\.\*)?$/.test(last))) return false;
  if (context.root === undefined) return false;
  const target = located(wildcard.test(last) ? parts.slice(0, -1).join('/') || '.' : text, context);
  if (target === undefined) return false;
  const api = drivePath.test(target) ? path.win32 : path.posix;
  return api.relative(realPath(context.root, api), realPath(target, api)) === '';
}

function deletesFolder(text: string, context: Context, force = true) {
  if (holdsGit(text, context, true, force)) context.found.add('gitfolder');
  const where = place(text, context);
  if (where !== 'in') context.found.add(where === 'out' ? 'outside' : 'unclear');
}

/** Something runs that can't be read before it starts. */
function unreadable(context: Context) { context.found.add('hidden'); context.line.opaque = true; }

// Where programs keep keys, sign-ins and browser data, with `/` between folders.
const ends = String.raw`(?=[/'"\s)]|$)`;
const stores = new RegExp(String.raw`(?:^|[/'"=])(?:` + [
  String.raw`\.(?:ssh|aws|azure|gnupg|kube|oci|netrc|git-credentials|mozilla/firefox)` + ends, String.raw`_netrc` + ends, String.raw`\.docker/config\.json`,
  String.raw`\.config/(?:gcloud|gh|hub|doctl|google-chrome|chromium|microsoft-edge|bravesoftware)` + ends,
  String.raw`gcloud/(?:credentials\.db|access_tokens\.db|application_default_credentials\.json|legacy_credentials)`, String.raw`github cli/hosts\.yml`,
  String.raw`(?:google/chrome[^/]*|microsoft/edge[^/]*|chromium|vivaldi|bravesoftware/[^/]+)/user data`, 'mozilla/firefox' + ends, 'opera software/opera',
  'microsoft/(?:credentials|vault|protect|identitycache)' + ends, 'library/(?:keychains|application support/(?:google/chrome|firefox|bravesoftware|microsoft edge))',
  String.raw`\.local/share/(?:keyrings|kwalletd)`, 'etc/g?shadow' + ends, 'system32/config/(?:sam|security|system)' + ends,
].join('|') + ')', 'i');
const storeNames = ['.ssh', '.aws', '.azure', '.gnupg', '.kube', '.netrc', '.git-credentials'];
function namesStore(text: string, context: Context) {
  const target = text.replace(/[\\/]+/g, '/');
  return stores.test(target) || wildcard.test(target) && target.split('/').some(part => dotted(part, storeNames)) && place(text, context) !== 'in';
}

const searchers = list('grep egrep fgrep rg ag ack select-string sls findstr');
const writers = list('set-content sc add-content ac out-file tee-object new-item ni mkdir md gh');
/** The arguments that can name a file, without search words and messages. */
function fileWords(name: string, args: readonly string[]) {
  if (writers.has(name)) return [];
  const takes = searchers.has(name) ? /^(?:-e|--regexp|-pattern)$/i : name === 'git' ? /^(?:-m|--message|--grep|-S|-G|--author)$/ : undefined;
  if (!takes) return args;
  const kept = args.filter((arg, index) => !takes.test(args[index - 1] ?? '') && !/^(?:-m.|--(?:message|grep|regexp)=)/.test(arg));
  const from = name !== 'git' ? 0 : args[0] === 'grep' ? 1 : -1;
  if (from >= 0 && !args.some(arg => takes.test(arg))) {
    const words = kept.findIndex((arg, index) => index >= from && !/^[-/]/.test(arg));
    if (words >= 0) kept.splice(words, 1);
  }
  return kept;
}

/** Commands that print a saved sign-in. */
function printsKeys(name: string, args: readonly string[]) {
  const line = args.join(' ').toLowerCase();
  switch (name) {
    case 'gh': return /^auth token\b|^auth status\b.*(?:--show-token|\s-t\b)/.test(line);
    case 'gcloud': return /\bprint-(?:access|identity)-token\b|\bconfig-helper\b/.test(line);
    case 'az': return /\bget-access-token\b/.test(line);
    case 'aws': return /\bconfigure (?:get|export-credentials)\b|\bget-login-password\b/.test(line);
    case 'git': return /^credential(?:-[\w-]+)? (?:fill|get)\b/.test(line);
    case 'cmdkey': case 'vaultcmd': return /[/-]list/.test(line);
    case 'security': return /^(?:find-\S+-password|dump-keychain|export)\b/.test(line);
    case 'secret-tool': return /^(?:lookup|search)\b/.test(line);
    case 'reg': return /^(?:save|export)\b.*\\(?:sam|security|system)\b/.test(line);
    case 'gpg': case 'gpg2': return /--export-secret/.test(line);
    case 'kwallet-query': case 'get-storedcredential': case 'get-secret': case 'mimikatz': return true;
    default: return /^(?:git-credential|docker-credential)-/.test(name) && /\bget\b/.test(line);
  }
}

const machineKey = /(?:^|::|^\\\\[^\\]+\\)(?:hklm:?|hkey_local_machine)(?:[\\/]|$)/i;

const printers = list('echo printf write-output write write-host');
/** Text given to a program's input: `undefined` when it can't be read, and empty when there is none. */
function pipedText(stage: Stage): string | undefined {
  if (stage.stdin !== undefined) return has(stage.stdin) ? undefined : stage.stdin;
  const from = stage.from;
  if (!from?.words.length) return '';
  const name = from.words[0].text.toLowerCase();
  const text = printers.has(name) ? from.words.slice(1).map(word => word.text).join(' ')
    : from.words[0].quoted && !from.call ? from.words.map(word => word.text).join(' ')
      : name === 'cat' && from.words.length === 1 ? from.stdin : undefined;
  return text === undefined || has(text) ? undefined : text;
}

function runText(source: string, dialect: Dialect, context: Context) {
  // Nothing at all is known about a command that starts with a variable.
  if (source.trimStart().startsWith(unknown)) { context.found.add('hidden'); context.line.opaque = true; }
  // A name the next shell can read for itself keeps its meaning.
  const text = source.replace(dialect === 'cmd' ? /\uE000(?=%)/g : /\uE000(?=\$\{?\w)/g, '');
  scan(text.replaceAll(unknown, dialect === 'cmd' ? '%x%' : '$x'), { ...context, dialect, depth: context.depth + 1 });
}

const dropsData = /\bdrop\s+(?:table|database|schema|view|materialized|index|column|constraint|sequence|function|procedure|trigger|type|user|role|owned|keyspace|collection|tablespace|extension|partition|temporary|foreign|external|dynamic|stream|pipe|warehouse)\b|\btruncate\s+(?:(?:table|only|partition)\s+)?[\w"'`[$@#]|\bdropDatabase\s*\(|\.drop\s*\(/i;
const sqlText = (text: string) => text.replace(/\/\*(?!!)[\s\S]*?\*\/|\/\*!\d*|\*\//g, ' ').replace(/--[^\n]*(?:\n|$)/g, ' ').replaceAll(unknown, '$');
/** A database client's arguments, with option names taken off the text they carry. */
const sqlArguments = (words: readonly Word[]) => words.map(({ text }) =>
  sqlText(text.startsWith('--') ? text.slice((text.indexOf('=') + 1) || text.length) : text.replace(/^-[a-z]/i, ' '))).join(' ');

/** Checks text that may or may not be a command, where not being able to read it means nothing. */
function quietly(context: Context, work: (context: Context) => void) {
  const found = new Set<Danger>();
  work({ ...context, found, depth: context.depth + 1 });
  for (const danger of found) if (danger !== 'hidden') context.found.add(danger);
}

/** Program text passed on the command line. Only the actions Orbit recognises in it are flagged. */
function inlineCode(code: string, context: Context) {
  const literals = [...code.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/gs)].map(match => match[2]);
  if (/system|popen|subprocess|exec|spawn|child_process|`|%x/i.test(code)) {
    quietly(context, inner => { for (const text of [...literals, literals.join(' ')]) scan(text, { ...inner, dialect: 'sh' }); });
  }
  if (/\b(?:exec|eval|Function)\s*\(/.test(code) && /https?:|urlopen|requests\.|\bfetch\s*\(/.test(code)) context.found.add('download');
  if (/(?:^|[/'"~])\.(?:ssh|aws)/.test(code) && namesStore(code, context)) context.found.add('credentials');
  if (/execute|query|cursor|sql|\.run\(|database/i.test(code) && literals.some(text => dropsData.test(sqlText(text)))) context.found.add('database');
  for (const match of code.matchAll(/(?:rmtree|rmSync|rmdirSync|removeSync|rm_rf|rm_r|rimraf|\bfs(?:\.promises)?\.rm)\s*\(?\s*(?:(["'])(.*?)\1)?/g)) {
    if (match[2] === undefined) context.found.add('unclear');
    else deletesFolder(match[2], context);
  }
}

const readers = list('get-childitem gci ls dir get-item gi find fd');
const filters = list('where-object where ? select-object select sort-object sort foreach-object % tee-object tee out-string select-string sls grep egrep rg findstr head tail uniq sed awk tr');
const anything = /^\*(?:\.\*)?$/;
const lastPart = (text: string) => text.replaceAll('\\', '/').split('/').at(-1) ?? '';

/** The files another command names for a delete, one at a time or all together. */
interface Walk {
  /** Some of them are outside the project, or in a folder that isn't known yet. */
  out: boolean;
  unknown: boolean;
  /** It goes into the folders below. */
  deep: boolean;
  /** It takes everything in a folder. */
  whole: boolean;
  /** It names `.git`, or reaches it from the project folder. */
  git: boolean;
  holds: boolean;
}

function walkIn(folders: readonly string[], context: Context, deep: boolean, whole: boolean, holds = false): Walk {
  const places = folders.map(folder => place(folder, context));
  return { out: places.includes('out'), unknown: places.includes('unknown'), deep, whole, git: folders.some(folder => /(?:^|[\\/])\.git[\\/]*$/i.test(folder)),
    holds: holds && folders.some(folder => holdsGit(folder, context, true, true)) };
}

/** Whether a path given to a command that lists files is a folder, and not one named file. */
function isFolder(text: string, context: Context) {
  const last = lastPart(text);
  if (/^(?:|\.{1,2}|~|[a-z]:)$/i.test(last) || anything.test(last)) return true;
  if (wildcard.test(last)) return false;
  const target = located(text, context);
  try { if (target !== undefined) return statSync(target).isDirectory(); } catch { /* Go by its name. */ }
  return !/.\.\w+$/.test(last);
}

/** The files a command lists for the ones after it, or nothing when it isn't one that lists files. */
function walkOf(stage: Stage | undefined, context: Context): Walk | undefined {
  let source = stage, filtered = false;
  const nameOf = (item: Stage) => fileName(item.words[0]?.text ?? '').replace(/\.exe$/, '');
  while (source?.from && filters.has(nameOf(source))) { source = source.from; filtered = true; }
  if (!source) return;
  let words = source.words.map(word => word.text);
  // `$files = Get-ChildItem …` and `$file in Get-ChildItem …`
  const joinedTo = /^\uE000\$[\w:]+=(.+)$/s.exec(words[0] ?? '');
  if (joinedTo) words = [joinedTo[1], ...words.slice(1)];
  else if (/^(?:=|in)$/i.test(words[1] ?? '') && has(words[0])) words = words.slice(2);
  const name = fileName(words[0] ?? '').replace(/\.exe$/, '');
  if (!readers.has(name)) {
    if (!has(words[0] ?? '')) return;
    return context.line.walks.get(variable(words[0])) ?? (source.parts.length ? walkOf(source.parts.at(-1), context) : undefined);
  }
  const args = words.slice(1);
  if (name === 'fd') return fdWalk(args, context);
  const { dialect } = context;
  const search = name === 'find';
  const start = name === 'find' ? args.findIndex((arg, index) => /^[-(!]/.test(arg) && !/^-[HLP]$/.test(arg) && index >= 0) : -1;
  const folders = (start < 0 ? args : args.slice(0, start)).filter((item, index, all) => !/^-/.test(item) && !(dialect !== 'sh' && /^\/[a-z](?::|$)/i.test(item))
    && !/^-(?:filter|include|exclude|depth|name|type|e|E|t|maxdepth|mindepth|attributes|erroraction|ea)$/i.test(all[index - 1] ?? ''));
  if (!folders.length) folders.push('.');
  const deep = search || args.some(arg => dialect === 'cmd' ? /^\/s$/i.test(arg) : dialect === 'sh' ? /^-[a-z]*R|^--recursive$/.test(arg) : /^(?:-(?:r|re\w*|s|depth)|\/s)(?::\$?true)?$/i.test(arg));
  const named = filtered || args.some((arg, index) => /^-(?:filter|include|exclude|i?name|i?path|i?regex|wholename|[mca](?:time|min)|size|newer|empty)$/i.test(arg) || arg === '-type' && args[index + 1] === 'l')
    || folders.some(item => wildcard.test(lastPart(item)) && !anything.test(lastPart(item)));
  const hidden = search || args.some(arg => /^-(?:fo|hi)/i.test(arg)) || dialect === 'sh' && args.some(arg => /^-[a-z]*[aA]/.test(arg));
  const walk = walkIn(folders.map(item => anything.test(lastPart(item)) ? item.slice(0, -lastPart(item).length) || '.' : item), context, deep,
    !/^(?:get-item|gi)$/.test(name) && !named && folders.some(item => isFolder(item, context)), hidden && !named);
  // Leaving `.git` out is not the same as asking for it.
  walk.git ||= args.some((arg, index) => /(?:^|[\\/])\.git$/i.test(arg) && !/^(?:-exclude|-prune)$/i.test(args[index - 1] ?? '') && !/^(?:!|-not)$/.test(args[index - 2] ?? ''));
  return walk;
}

const fdValues = /^(?:-e|--extension|-t|--type|-E|--exclude|-d|--max-depth|--min-depth|--exact-depth|-S|--size|--changed-within|--changed-before|-o|--owner|-j|--threads|--base-directory|--path-separator|-c|--color|--search-path|--format|--and|--ignore-file|--max-results)$/;
/** What `fd` lists. Its first word is a pattern and the rest are folders. It goes into folders, and sees hidden names only when told to. */
function fdWalk(args: readonly string[], context: Context): Walk {
  const cut = args.findIndex(arg => /^(?:-x|-X|--exec|--exec-batch)$/.test(arg));
  const own = cut < 0 ? args : args.slice(0, cut);
  const [pattern = '', ...folders] = own.filter((arg, index) => !arg.startsWith('-') && !fdValues.test(own[index - 1] ?? ''));
  folders.push(...own.flatMap((arg, index) => arg === '--search-path' ? [own[index + 1] ?? '.'] : /^--search-path=/.test(arg) ? [arg.slice(14)] : []));
  if (!folders.length) folders.push('.');
  const hidden = own.some(arg => /^(?:--hidden|--unrestricted|-[a-zA-Z]*[Hu][a-zA-Z]*)$/.test(arg));
  const globbed = own.some(arg => /^(?:-g|--glob)$/.test(arg));
  const kept = own.some((arg, index) => /^(?:-E|--exclude)$/.test(own[index - 1] ?? '') && glob(arg.toLowerCase(), '.git'))
    || own.some(arg => /^--exclude=/.test(arg) && glob(arg.slice(10).toLowerCase(), '.git'));
  const filtered = own.some(arg => /^(?:-e|--extension|-S|--size|--changed-within|--changed-before|-o|--owner|--and)$/.test(arg));
  // A pattern that matches every name takes the folder, `.git` and all. Another one takes `.git` wherever it matches it.
  const every = /^(?:|\.|\^|\.\*|\*)$/.test(pattern);
  let git = false;
  try { git = globbed ? glob(pattern.toLowerCase(), '.git') : new RegExp(pattern, 'i').test('.git'); } catch { git = true; }
  const reaches = hidden && !kept && !filtered;
  return { ...walkIn(folders, context, true, every && !filtered, reaches && every), git: reaches && !every && git };
}

/** The name of the variable a word is, or nothing. */
const variable = (text: string) => /^\uE000?\$\{?(?:\w+:)?(\w+)/.exec(text)?.[1].toLowerCase() ?? '';

/** What a loop's variable stands for in the commands inside it. */
function loopWalk(loop: Stage, context: Context): Walk | undefined {
  const words = loop.words.map(word => word.text);
  const name = words[0]?.toLowerCase().replace(/^@/, '');
  if (name === 'foreach-object' || name === '%' || name === 'foreach' && loop.from) return walkOf(loop.from, context);
  if (name === 'while' || name === 'until') return walkOf(loop.from, context);
  if (name === 'foreach') return walkOf(loop.parts.find(part => part.words[1]?.text.toLowerCase() === 'in'), context);
  if (name !== 'for') return;
  const cmd = context.dialect === 'cmd';
  if (cmd && /^\/r$/i.test(words[1] ?? '')) return walkIn([has(words[2] ?? unknown) ? '.' : words[2]], context, true, true);
  const inside = loop.parts[0];
  if (cmd && words.some(word => /^\/f$/i.test(word))) {
    // It reads names from a command between quotes, or from a file.
    const text = inside?.words.map(word => word.text).join(' ').replace(/^['`]|['`]$/g, '') ?? '';
    const listed = readStages(text, 'cmd').at(-1);
    return walkOf(listed, context) ?? { ...walkIn([], context, true, true), unknown: true };
  }
  const at = words.findIndex(word => /^in$/i.test(word));
  const names = cmd ? inside?.words.map(word => word.text) ?? [] : words.slice(at + 1);
  if (!cmd && names.some(item => item.startsWith(unknown))) return names.map(item => context.line.walks.get(variable(item))).find(Boolean) ?? walkOf(loop.parts.at(-1), context);
  const all = names.filter(item => anything.test(lastPart(item)));
  // `.*` or `.g*` spells out the dot, so it picks `.git` too.
  const dots = cmd ? [] : names.filter(item => dotted(lastPart(item).toLowerCase(), ['.git']));
  if (dots.length) return { ...walkIn([...all, ...dots.map(item => item.slice(0, -lastPart(item).length) || '.')], context, false, true), git: true };
  return all.length ? walkIn(all, context, false, true) : undefined;
}

/** Deleting the files another command lists. `recursive` says whether the delete itself goes into folders. */
function deletesListed(walk: Walk, context: Context, recursive: boolean, force: boolean) {
  const wide = recursive || walk.deep;
  // PowerShell needs -Force to remove a hidden item it was handed, unless it goes into the folders itself. Other shells need nothing.
  if (wide && (walk.git || walk.holds && (force || walk.deep || context.dialect !== 'ps'))) context.found.add('gitfolder');
  if (!wide && !walk.whole) return;
  if (walk.out) context.found.add('outside');
  if (walk.unknown) context.found.add('unclear');
}

/** A word that stands for a file a loop, a pipe or brackets gave. */
const standsFor = (text: string, context: Context) => /^\{\}$|^@(?:file|path|fname|relpath)$/i.test(text)
  || has(text) && !homePath.test(text) && (context.item !== undefined || !/[\\/]/.test(text));

function deletes(name: string, words: readonly Word[], stage: Stage, context: Context) {
  const { dialect } = context;
  const args = words.map(word => word.text);
  const force = dialect === 'ps' && args.some(arg => /^-fo/i.test(arg));
  if (name === 'find') {
    const start = args.findIndex(arg => /^[-(!]/.test(arg));
    const tests = start < 0 ? [] : args.slice(start);
    if (!args.includes('-delete') && !/(?:^|\s)-(?:exec|execdir|ok|okdir)\s+(?:\S*\/)?(?:rm|rmdir|unlink)\b/.test(tests.join(' '))) return;
    if (tests.some((arg, index) => /^-i?(?:name|path|wholename)$/.test(tests[index - 1] ?? '') && !/^(?:!|-not)$/.test(tests[index - 2] ?? '') && (/(?:^|\/)\.git(?:\/|$)/i.test(arg) || dotted(arg, ['.git'])))) context.found.add('gitfolder');
    const some = tests.some((arg, index) => /^-(?:i?(?:name|path|wholename|regex)|[mca](?:time|min)|size|newer|empty)$/.test(arg) || arg === '-type' && tests[index + 1] === 'l');
    for (const item of start > 0 ? args.slice(0, start) : ['.']) {
      const found = new Set<Danger>();
      deletesFolder(item, { ...context, found });
      // A search with conditions deletes some of what is there, not the folder it looks in.
      if (some) found.delete('gitfolder');
      for (const danger of found) context.found.add(danger);
    }
    return;
  }
  const paths: string[] = [];
  let recursive = name === 'rimraf' || name === 'del-cli';
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') { paths.push(...args.slice(index + 1)); break; }
    if (dialect !== 'sh' && /^(?:\/[a-z](?::[^\\/\s]*)?)+$/i.test(arg) && /^(?:del|erase|rd|rmdir)$/.test(name)) { recursive ||= /\/s/i.test(arg); continue; }
    if (!/^-./.test(arg)) { paths.push(arg); continue; }
    const [, option = '', value] = /^--?([\w-]*)(?:[:=](.*))?$/s.exec(arg) ?? [];
    const key = option.toLowerCase();
    if (key && ('recurse'.startsWith(key) || 'recursive'.startsWith(key) || /^[rfivd]*r[rfivd]*$/.test(key))) { recursive ||= !/false$/i.test(value ?? ''); continue; }
    if (dialect === 'sh') continue;
    if (/^(?:path|literalpath|lp|pspath)$/.test(key)) { if (value) paths.push(value); continue; }
    if (/^(?:include|exclude|filter|erroraction|ea|warningaction|wa|errorvariable|ev|credential|stream)$/.test(key) && value === undefined) index++;
  }
  const machine = (item: string) => machineKey.test(item);
  if (dialect !== 'sh' && (paths.some(machine) || context.line.machineKeys && (!paths.length || context.base === undefined || paths.some(has)))) context.found.add('registry');
  const one = (item: string) => {
    if (recursive) return deletesFolder(item, context, force);
    if (holdsGit(item, context, false, force)) context.found.add('gitfolder');
    // `*` empties the folder. In cmd, so does the name of a folder.
    const last = lastPart(item);
    if (!anything.test(last) && !(dialect === 'cmd' && /^\.{0,2}$/.test(last))) return;
    const where = place(item, context);
    if (where !== 'in') context.found.add(where === 'out' ? 'outside' : 'unclear');
  };
  const piped = walkOf(stage.from, context);
  for (const item of paths) {
    const walk = standsFor(item, context) ? item === '{}' ? piped : context.line.walks.get(variable(item)) ?? context.item ?? (stage.parts.length ? walkOf(stage.parts.at(-1), context) : undefined) : undefined;
    if (walk) deletesListed(walk, context, recursive, force); else one(item);
  }
  if (paths.length) return;
  // The names come from the command before it.
  const text = pipedText(stage);
  if (text) return text.split(/\s+/).filter(Boolean).forEach(one);
  if (piped) deletesListed(piped, context, recursive, force);
  else if (recursive && stage.from?.words.length) context.found.add('unclear');
}

/** Moving or renaming `.git` leaves the project without its history. */
function moves(words: readonly Word[], stage: Stage, context: Context) {
  const args = words.map(word => word.text);
  const force = args.some(arg => /^-fo/i.test(arg));
  const target = /^(?:-destination|-newname|-t|--target-directory)$/i;
  const items = args.filter((arg, index) => !/^-/.test(arg) && !(context.dialect !== 'sh' && /^\/[a-z-]+$/i.test(arg)) && !target.test(args[index - 1] ?? ''));
  if (items.length > 1 && !args.some(arg => target.test(arg))) items.pop();
  const piped = items.length > 1 || args.some(arg => /^-(?:literal)?path$/i.test(arg)) ? undefined : walkOf(stage.from, context);
  if (piped?.git || piped?.holds || items.some(item => !/\.git[\\/]+[^\\/]/i.test(item) && holdsGit(item, context, true, force))) context.found.add('gitmove');
}

const gitValues = list('-C -c --git-dir --work-tree --namespace --super-prefix --config-env --attr-source');
const gitBuiltins = list('push pull fetch reset commit add status log diff show checkout switch restore branch merge rebase tag stash clone init clean remote rm mv grep config bisect submodule worktree cherry-pick revert blame describe apply am gc');
function git(words: readonly Word[], context: Context) {
  let folder = context.base;
  let index = 0, redirected = false;
  for (; index < words.length && words[index].text.startsWith('-'); index++) {
    const { text } = words[index];
    const next = words[index + 1]?.text ?? '';
    if (text === '-C') folder = located(next, { ...context, base: folder });
    if (/^--(?:git-dir|work-tree)/.test(text)) redirected = true;
    // A setting given on the command line can turn any name into another command, or a plain push into a forced one.
    if (/^(?:alias\.|remote\..*\.(?:push|mirror)$)/i.test((text === '-c' || text === '--config-env' ? next : /^--config-env=(.*)/.exec(text)?.[1] ?? '').split('=')[0])) context.found.add('hidden');
    if (gitValues.has(text)) index++;
  }
  const verb = words[index]?.text.toLowerCase();
  const rest = words.slice(index + 1);
  if (!verb) return;
  if (has(verb)) { context.found.add('hidden'); return; }
  const args = rest.map(word => word.text);
  if (verb === 'push' || verb === 'send-pack') {
    for (let at = 0; at < args.length; at++) {
      const arg = args[at];
      if (/^(?:-o|--push-option|--repo|--receive-pack|--exec)$/.test(arg)) { at++; continue; }
      if (arg.startsWith(unknown)) { context.found.add('hidden'); continue; }
      const long = arg.toLowerCase().split('=')[0];
      if (long.startsWith('--forc') || long.length > 3 && '--mirror'.startsWith(long) || /^-[a-z]*f/i.test(arg.split('o')[0]) || /^\+./.test(arg)) context.found.add('force');
    }
  } else if (verb === 'reset') {
    if (args.some(arg => arg.length > 3 && '--hard'.startsWith(arg.toLowerCase()))) {
      if (redirected || folder !== undefined && mainCopy(folder)) context.found.add('wipe');
      else if (context.switched === 'shared' || (folder === undefined ? context.unknownStart : sharedBranch(folder))) context.found.add('sharedReset');
      else if (context.switched || folder === undefined) context.found.add('reset');
    } else if (args.some(arg => arg.startsWith(unknown))) context.found.add('hidden');
  } else if (verb === 'clean') {
    const looks = args.some(arg => /^-[a-z]*[ni]|^--(?:dry-run|interactive)$/i.test(arg));
    if (!looks && args.some(arg => /^-[a-z]*x/i.test(arg))) context.found.add(redirected || folder !== undefined && mainCopy(folder) ? 'wipe' : 'reset');
    if (folder !== context.base && !looks && args.some(arg => /^-[a-z]*f|^--force/.test(arg)) && args.some(arg => /^-[a-z]*d/.test(arg))) {
      const where = folder === undefined ? 'unknown' : place(folder, context);
      if (where !== 'in') context.found.add(where === 'out' ? 'outside' : 'unclear');
    }
  } else if (verb === 'config') {
    // A saved setting can turn a later plain command into a forced push, or into anything else.
    if (args.some((arg, at) => /^(?:alias\.|remote\..*\.(?:push|mirror)$)/i.test(arg) && args[at + 1] !== undefined)) context.found.add('hidden');
  } else if (verb === 'checkout' || verb === 'switch') {
    // A switch may fail, so keep any earlier shared target in view until the whole line has been checked.
    if (args.length !== 1 || folder === undefined || sharedBranch(folder, args[0])) context.switched = 'shared';
    else context.switched ??= 'private';
  } else if (verb === 'submodule' && args[0] === 'foreach') runText(commandLine(rest.slice(args[1] === '--recursive' ? 2 : 1)), 'sh', context);
  else if (verb === 'bisect' && args[0] === 'run') launch(rest.slice(1), context);
  else if (verb === 'rebase') {
    args.forEach((arg, at) => {
      const command = /^(?:-x|--exec)$/.test(arg) ? args[at + 1] : /^--exec=(.*)/s.exec(arg)?.[1];
      if (command) runText(command, 'sh', context);
    });
  }
  if (gitBuiltins.has(verb)) return;
  const alias = gitAlias(folder, verb);
  if (alias === undefined) return;
  if (alias.startsWith('!')) runText(alias.slice(1) + ' ' + joined(rest), 'sh', context);
  else if (context.depth > depthLimit) context.found.add('hidden');
  else git([...alias.split(/\s+/).map(plain), ...rest], { ...context, base: folder, depth: context.depth + 1 });
}

const databases = /^(?:.*[\\/])?(?:psql|pgcli|mysql|mariadb|mycli|sqlite3?|sqlcmd|osql|sqlplus|clickhouse(?:-client)?|duckdb|cqlsh|snowsql|bq|usql|litecli|invoke-sqlcmd|mongosh?|cockroach|trino|presto|beeline|hive|turso|wrangler|supabase|prisma|db2|isql|spark-sql|impala-shell)(?:\.exe|\.cmd)?$/i;
const migrationTools = /^(?:prisma|rails|rake|artisan|knex|sequelize|sequelize-cli|typeorm|supabase|dotnet|dotnet-ef|liquibase|dbmate|mikro-orm|doctrine|console|mix|diesel|sqlx|mysqladmin)$/;
const migrations = /\bmigrate:(?:fresh|reset|refresh)\b|\b(?:db|database|schema):(?:drop|wipe|reset|purge)\b|\bmigrate\s+reset\b|--force-reset\b|--accept-data-loss\b|\bdatabase\s+(?:drop|reset)\b|\bdb\s+(?:reset|drop)\b|\bdrop-?all\b|\becto\.(?:drop|reset)\b/i;
function database(name: string, words: readonly Word[], stage: Stage, context: Context) {
  const text = words.map(word => word.text).join(' ');
  if (databases.test(name) && dropsData.test(sqlArguments(words) + '\n' + sqlText(pipedText(stage) ?? ''))
    || migrationTools.test(name) && migrations.test(text)
    || (name === 'mysqladmin' || name === 'dbmate') && words.some(word => /^drop$/i.test(word.text))
    || name === 'dropdb'
    || name === 'flyway' && words.some(word => /^clean$/i.test(word.text))) context.found.add('database');
}

/** A container's own files and services are not this PC's, so only look for a database command after the options. */
function insideContainer(words: readonly Word[], context: Context) {
  const found = new Set<Danger>();
  const line = freshLine();
  for (let index = 0; index < Math.min(words.length, 40); index++) {
    if (databases.test(words[index].text) || /^(?:.*\/)?(?:ba|da|a)?sh$/.test(words[index].text)) launch(words.slice(index), { ...context, found, line });
  }
  if (found.has('database')) context.found.add('database');
}

const dockerValues = list('-H --host -c --context --config -l --log-level --tlscacert --tlscert --tlskey -f --file -p --project-name --profile --env-file --project-directory --ansi --progress --parallel --connection --url --identity -n --namespace -a --address');
function docker(name: string, words: readonly Word[], context: Context) {
  let rest = afterOptions(words, dockerValues);
  let group = name.endsWith('-compose') ? 'compose' : '';
  if (!group && /^(?:container|image|volume|network|system|builder|buildx|compose|stack|service|secret|config|pod|machine|context|manifest|node|plugin)$/i.test(rest[0]?.text ?? '')) {
    group = rest[0].text.toLowerCase();
    rest = afterOptions(rest.slice(1), dockerValues);
  }
  const verb = rest[0]?.text.toLowerCase() ?? '';
  if (has(verb)) { context.found.add('hidden'); return; }
  const args = rest.slice(1).map(word => word.text);
  if (/^(?:rm|rmi|remove|prune)$/.test(verb) || group === 'system' && verb === 'reset'
    || group === 'compose' && verb === 'down' && args.some(arg => /^(?:-v|--volumes(?:=true)?|--rmi(?:=.*)?)$/.test(arg))) context.found.add('container');
  if (verb === 'exec' || verb === 'run') insideContainer(rest.slice(1), context);
}

const kube = list('-n --namespace --context --cluster --kubeconfig --user -s --server --token --as --as-group --as-uid --certificate-authority --client-certificate --client-key --request-timeout --tls-server-name -v --cache-dir --profile --profile-output');
function kubernetes(words: readonly Word[], context: Context) {
  let next = afterOptions(words, kube);
  if (next[0]?.text.toLowerCase() === 'kubectl') next = afterOptions(next.slice(1), kube);
  const verb = next[0]?.text.toLowerCase() ?? '';
  if (has(verb)) context.found.add('hidden');
  else if (verb === 'delete' || verb === 'replace' && next.some(word => word.text === '--force')) context.found.add('cluster');
  else if (verb === 'exec') insideContainer(next.slice(1), context);
}

const powerOff = list('shutdown reboot halt poweroff stop-computer restart-computer psshutdown psshutdown64');
const services = list('stop-service start-service restart-service set-service new-service remove-service suspend-service resume-service spsv sasv');
const disks = list('diskpart format-volume clear-disk initialize-disk new-partition remove-partition resize-partition set-partition set-disk new-volume remove-physicaldisk reset-physicaldisk '
  + 'mkfs mke2fs mkswap fdisk gdisk sgdisk cfdisk sfdisk parted gparted wipefs blkdiscard bcdedit bcdboot bootrec bootsect lvremove vgremove pvremove lvreduce vgreduce cryptsetup mdadm efibootmgr');
/** A first argument that only asks one of those tools what it sees. */
const looks = /^(?:-l|--list|-p|--print|--version|--help|\/\?|\/enum|--detail|--examine|--scan|status|luksDump)$/;

function machine(name: string, words: readonly Word[], context: Context) {
  const args = words.map(word => word.text);
  const first = args[0]?.toLowerCase() ?? '';
  const on = (danger: Danger, when: boolean) => { if (when) context.found.add(danger); };
  if (powerOff.has(name)) on('shutdown', !(args.length && args.every(arg => /^(?:[/-]a|\/\?|-c|--help|-\?)$/i.test(arg))));
  else if (name === 'init' || name === 'telinit') on('shutdown', first === '0' || first === '6');
  else if (name === 'rundll32') on('shutdown', args.some(arg => /ExitWindows|SetSuspendState|InitiateShutdown/i.test(arg)));
  else if (/^(?:wmic|invoke-cimmethod|invoke-wmimethod|icim|iwmi)$/.test(name)) {
    // Windows can start a program from text given to one of these.
    if (args.some(arg => /^(?:create|win32_process)$/i.test(arg))) for (const arg of args) if (/\s/.test(arg)) runText(arg, 'cmd', context);
    on('shutdown', args.some(arg => /^(?:reboot|shutdown|win32shutdown)/i.test(arg)));
  } else if (services.has(name)) context.found.add('service');
  else if (name === 'systemctl') {
    const verb = afterOptions(words, list('-H --host -M --machine -t --type -p --property -s --signal -o --output -n --lines'))[0]?.text.toLowerCase();
    if (verb && /^(?:reboot|poweroff|halt|kexec|soft-reboot|suspend|hibernate|hybrid-sleep)$/.test(verb)) context.found.add('shutdown');
    else on('service', !!verb && !/^(?:status|show|cat|help|get-default|list-[\w-]+|is-[\w-]+)$/.test(verb));
  } else if (name === 'service' || name === 'rc-service') on('service', args.length > 1 && !first.startsWith('-') && !/^status$/i.test(args[1]));
  else if (name === 'sc') on('service', args.some((arg, index) => index < 2 && /^(?:stop|start|config|delete|create|failure|pause|continue|control|sdset|privs|triggerinfo)$/i.test(arg)));
  else if (name === 'net' || name === 'net1') on('service', /^(?:stop|start|pause|continue)$/.test(first) && args.length > 1);
  else if (name === 'launchctl') on('service', /^(?:load|unload|bootstrap|bootout|kickstart|remove|start|stop|enable|disable|kill|submit)$/.test(first));
  else if (/^(?:chkconfig|update-rc\.d|invoke-rc\.d|rc-update|nssm)$/.test(name)) on('service', args.length > 1 && !args.some(arg => /^(?:status|--list|get|show)$/i.test(arg)));
  else if (name === 'netsh') {
    const text = args.join(' ').toLowerCase();
    if (/^(?:-f|exec)\b/.test(text)) context.found.add('hidden');
    on('firewall', /\b(?:adv)?firewall\b|\bipsec\b/.test(text) && !/\b(?:show|dump|help|export)\b|\?/.test(text));
  } else if (/^(?:new|set|remove|enable|disable|rename|copy)-net(?:firewall|ipsec)/.test(name)) context.found.add('firewall');
  else if (name === 'ufw') on('firewall', !!first && !/^(?:status|version|show|app|--version|--help)$/.test(first));
  else if (/^(?:ip6?|eb|arp)tables(?:-legacy|-nft)?$/.test(name)) on('firewall', args.some(arg => /^(?:-[ADIRFXPNZE]|--(?:append|delete|insert|replace|flush|policy|new-chain|delete-chain|zero|rename-chain))/.test(arg)));
  else if (/^ip6?tables-(?:restore|apply)$/.test(name)) context.found.add('firewall');
  else if (name === 'nft') on('firewall', !!first && !/^(?:list|monitor|describe|-c|--check|-v|--version|-h|--help)$/.test(first));
  else if (name === 'firewall-cmd') on('firewall', args.some(arg => /^--(?:add|remove|set|change|new|delete|(?:complete-)?reload|panic-o|lockdown-o|runtime-to-permanent)/.test(arg)));
  else if (name === 'pfctl') on('firewall', args.some(arg => /^-[a-z]*[defF]/.test(arg)));
  else if (name === 'socketfilterfw') on('firewall', args.some(arg => /^--(?:set|add|remove|block|unblock)/.test(arg)));
  else if (name === 'reg') {
    if (first === 'import' || first === 'restore') context.found.add('hidden');
    else if (first === 'delete') {
      on('registry', args.some(arg => machineKey.test(arg)));
      if (args.some(has)) context.line.deletesUnknown = true;
    }
  } else if (name === 'regedit' || name === 'regedt32') on('hidden', args.length > 0 && !args.some(arg => /^[/-]e$/i.test(arg)));
  else if (/^(?:remove-itemproperty|rp|clear-item|cli|clear-itemproperty|clp)$/.test(name)) {
    on('registry', args.some(arg => machineKey.test(arg)));
    if (args.every(arg => arg.startsWith('-')) || args.some(has) || context.base === undefined) context.line.deletesUnknown = true;
  } else if (name === 'mshta' || name === 'regsvr32') on('download', args.some(arg => /https?:|javascript:|vbscript:/i.test(arg)));
  else if (name.startsWith('mkfs')) on('disk', !/^--(?:help|version)$/.test(first));
  else if (disks.has(name)) on('disk', !looks.test(first) && args.at(-1) !== 'print' && !(name === 'bcdedit' && !args.length));
  else if (name === 'format') on('disk', args.some(arg => /^[a-z]:[\\/]?$|^\\\\[?.]\\/i.test(arg)));
  else if (name === 'dd' || name === 'shred') on('disk', args.some(arg => /^(?:of=)?(?:\/dev\/(?!null|stdout|fd|shm|tty)|\\\\[.?]\\)/i.test(arg)));
  else if (name === 'diskutil') on('disk', !!first && !/^(?:list|info|activity|listfilesystems|verify\w+)$/.test(first));
  else if (name === 'zpool' || name === 'zfs') on('disk', /^(?:destroy|create|labelclear|rollback)$/.test(first) && !(name === 'zfs' && first === 'create'));
  else if (name === 'manage-bde') on('disk', !!first && !/^-(?:status|\?|h)/.test(first));
  else if (name === 'cipher') on('disk', args.some(arg => /^\/w/i.test(arg)));
  else if (name === 'fsutil') on('disk', args.some(arg => /^(?:dismount|setzerodata|setdirty)$/i.test(arg)));
  else if (name === 'vssadmin' || name === 'wbadmin') on('disk', first === 'delete' || first === 'resize');
  else if (name === 'mountvol') on('disk', args.some(arg => /^\/[dnr]$/i.test(arg)));
}

const shells = list('bash sh zsh dash ash ksh fish');
const cmdJoined = /^(cmd|rd|rmdir|del|erase|shutdown|format)((?:\/[^\\/\s]+)+)$/i;
const xargsValues = list('-n -P -I -L -d -s -E -a --max-args --max-procs --delimiter --arg-file --max-chars --max-lines');
const sshValues = list('-p -i -l -o -F -J -L -R -D -W -b -c -E -e -I -m -O -Q -S -w -B');
const wslValues = list('-d --distribution -u --user --cd --distribution-id --shell-type');
const packageValues = list('--prefix -C --dir --cwd --filter -w --workspace --directory -p --package');

/** Reads one program with its arguments, following the wrappers that start another program. */
function launch(words: readonly Word[], context: Context, stage: Stage = { words: [], call: true, methods: [], files: [], parts: [] }): void {
  if (context.depth >= depthLimit * 2) { context.found.add('hidden'); return; }
  context.depth++;
  try { follow(words, context, stage); } finally { context.depth--; }
}

function follow(words: readonly Word[], context: Context, stage: Stage): void {
  const { dialect } = context;
  if (dialect === 'cmd' && words.length) {
    // cmd lets options touch the program name.
    const match = cmdJoined.exec(words[0].text);
    if (match) words = [plain(match[1]), ...match[2].split(/(?=\/)/).map(plain), ...words.slice(1)];
  }
  const head = words[0];
  if (!head) return;
  const rest = words.slice(1);
  const args = rest.map(word => word.text);
  const again = (next: readonly Word[]) => launch(next, context, stage);
  if (dialect === 'sh' && /^\w+\+?=/.test(head.text)) return again(rest);
  if (dialect === 'cmd' && /^@./.test(head.text)) return again([plain(head.text.slice(1)), ...rest]);
  if (dialect === 'ps' && !stage.call) {
    if (!head.quoted && /^[\uE000[]/.test(head.text)) {
      const assigned = /^[^=]*=(.*)$/s.exec(head.text);
      if (assigned) return again(assigned[1] ? [plain(assigned[1]), ...rest] : rest);
      if (/^[+-]?=$/.test(args[0] ?? '')) return again(rest.slice(1));
    }
    // A string or value on its own is printed, not run.
    if (head.quoted || has(head.text)) return;
  }
  const { line } = context;
  const name = programName(head.text, context);
  const own = fileName(head.text);
  const text = args.join(' ');
  addPart(line, head.text + ' ' + text);
  if (own !== head.text.toLowerCase()) addPart(line, own + ' ' + text);
  if (name && name !== own) addPart(line, name + ' ' + text);
  if (has(name) || dialect === 'sh' && /[*?{]|\[.+\]/.test(name)) return unreadable(context);
  downloads(name, args, line);
  if (line.files.has(own) || runners.test(name) && args.some(arg => line.files.has(fileName(arg)))) context.found.add('download');
  if (printsKeys(name, args) || !printers.has(name) && !readsCode.test(name) && fileWords(name, args).some(arg => namesStore(arg, context))) context.found.add('credentials');


  if (dialect === 'ps' && /^(?:return|foreach-object|%|foreach)$/.test(name)) {
    if (name === 'return') return again(rest);
    // `% Delete` calls that method on every item.
    const walk = args.some(arg => /^delete$/i.test(arg)) ? walkOf(stage.from, context) : undefined;
    if (walk) deletesListed(walk, context, args.some(arg => /true$/i.test(arg)), true);
    return;
  }
  if (dialect === 'sh') {
    if (/^(?:if|then|elif|else|do|while|until|!|time)$/.test(name)) return again(rest);
    if (name === 'for' || name === 'case') return;
  }
  if (dialect === 'cmd' && name === 'else') return again(rest);
  if (dialect === 'cmd' && name === 'for') {
    const start = args.findIndex(arg => arg.toLowerCase() === 'do');
    return start < 0 ? undefined : launch(rest.slice(start + 1), { ...context, item: loopWalk(stage, context) ?? context.item }, stage);
  }
  if (dialect === 'cmd' && name === 'if') {
    let index = 0;
    while (/^(?:\/i|not)$/i.test(args[index] ?? '')) index++;
    index += /^(?:exist|defined|errorlevel|cmdextversion)$/i.test(args[index] ?? '') ? 2 : /.==./.test(args[index] ?? '') ? 1 : 3;
    return again(rest.slice(index));
  }

  if (/^(?:nohup|setsid|command|builtin|exec|doas|winpty|cross-env|busybox|call|unbuffer|caffeinate|stdbuf|unshare|firejail)$/.test(name)) {
    if (name === 'command' && /^-v$/i.test(args[0] ?? '')) return;
    let next = afterOptions(rest, none);
    while (/^\w+=/.test(next[0]?.text ?? '')) next = next.slice(1);
    return again(next);
  }
  if (/^g?sudo$/.test(name)) return again(afterOptions(rest, list('-u --user -g --group -h --host -p --prompt -C -T -r -t')));
  // These run the command after their own options, or the text after `-c`.
  const given = args.findIndex(arg => /^(?:-c|--command)$/.test(arg)), inline = given >= 0 ? args[given + 1] : /^--command=(.*)$/s.exec(args.find(arg => arg.startsWith('--command=')) ?? '')?.[1];
  if (/^(?:su|script|runuser|flock)$/.test(name) && inline !== undefined) return runText(inline, 'sh', context);
  if (/^[sl]trace$/.test(name)) return again(afterOptions(rest, list('-o -e -p -s -u -E -a -b -I -P -S -X -O')));
  if (name === 'xvfb-run') return again(afterOptions(rest, list('-n --server-num -s --server-args -f --auth-file -e --error-file -w --wait -p --xauth-protocol')));
  if (name === 'runuser') return again(afterOptions(rest, list('-u --user -g --group -G --supp-group -s --shell -w --whitelist-environment')));
  // `flock FILE COMMAND`: the first word after its options is the lock.
  if (name === 'flock') return again(afterOptions(rest, list('-w --timeout -E --conflict-exit-code')).slice(1));
  // Inside another root, paths name other files, but a push is still a push.
  if (name === 'chroot') return launch(afterOptions(rest, list('--userspec --groups')).slice(1), { ...context, root: undefined, base: undefined }, stage);
  if (name === 'source' || name === '.' && dialect !== 'cmd') { if (args.some(has)) unreadable(context); return; }
  if (name === 'env') {
    const split = args.findIndex(arg => /^(?:-S|--split-string(?:=|$))/.test(arg));
    if (split >= 0) {
      // Its text, in the next word or the same one (`-S'git push -f'`), is split into words. The words after it are added as they are.
      const attached = /^(?:-S|--split-string=)(.+)$/s.exec(args[split])?.[1];
      const line = attached ?? rest[split + 1]?.text ?? '';
      return runText([line, joined(rest.slice(split + (attached === undefined ? 2 : 1)))].join(' ').trim(), 'sh', context);
    }
    let next = afterOptions(rest, list('-u --unset -C --chdir'));
    while (/^\w+=/.test(next[0]?.text ?? '')) next = next.slice(1);
    return again(next);
  }
  if (name === 'nice' || name === 'ionice') return again(afterOptions(rest, list('-n --adjustment -c')));
  if (name === 'watch') return again(afterOptions(rest, list('-n --interval')));
  if (name === 'timeout' || name === 'gtimeout') return again(afterOptions(rest, list('-s --signal -k --kill-after')).slice(1));
  if (name === 'xargs' || name === 'parallel') {
    const at = args.findIndex(arg => /^-I/.test(arg));
    const mark = at < 0 ? '{}' : args[at].slice(2) || args[at + 1];
    const next = afterOptions(rest, xargsValues).map(word => word.text === mark ? plain('{}') : word);
    // A shell it starts finds each file in its own variables.
    return launch(next, { ...context, item: walkOf(stage.from, context) ?? context.item }, stage);
  }
  if (name === 'ssh') {
    const remote = afterOptions(rest, sshValues).slice(1);
    return remote.length ? runText(remote.map(word => word.text).join(' '), 'sh', { ...context, root: undefined, base: undefined }) : undefined;
  }
  if (name === 'wsl') {
    if (args.some(arg => /^--unregister$/i.test(arg))) context.found.add('disk');
    const start = args.findIndex(arg => /^(?:-e|--exec|--)$/.test(arg));
    const inner = start >= 0 ? rest.slice(start + 1) : afterOptions(rest, wslValues);
    return inner.length ? runText(joined(inner), 'sh', context) : undefined;
  }
  if (/^(?:npx|pnpx|bunx|uvx|npm|pnpm|yarn|bun|uv|poetry|pipenv|bundle)$/.test(name)) {
    let next = afterOptions(rest, packageValues);
    const verb = next[0]?.text.toLowerCase() ?? '';
    const direct = /x$/.test(name);
    if (!direct && !/^(?:exec|x|dlx)$/.test(verb) && !(verb === 'run' && /^(?:uv|poetry|pipenv)$/.test(name))) {
      return /^(?:rimraf|del-cli|prisma|knex|sequelize|sequelize-cli|typeorm|supabase|wrangler)$/.test(verb) ? again(next) : undefined;
    }
    const script = args.findIndex(arg => /^(?:-c|--call)$/.test(arg));
    if (!direct) next = afterOptions(next.slice(1), packageValues);
    return script >= 0 && !next.length ? undefined : /^(?:npx|npm)$/.test(name) && script >= 0 ? runText(args[script + 1] ?? '', 'sh', context) : again(next);
  }

  if (name === 'cmd') {
    const index = args.findIndex(arg => /^(?:\/[a-z](?::\w+)?)*\/[ckr]/i.test(arg));
    if (index < 0) return standardInput(stage, 'cmd', context);
    const tail = /\/[ckr](.*)$/is.exec(args[index])![1];
    const inner = [...(tail ? [plain(tail)] : []), ...rest.slice(index + 1)];
    return runText(commandLine(inner), 'cmd', context);
  }
  if (name === 'powershell' || name === 'pwsh') return powershell(name, args, stage, context);
  if (shells.has(name)) {
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (/^-[a-z]*c[a-z]*$/i.test(arg)) return runText(args.slice(index + 1).find(item => !/^[-+]/.test(item)) ?? unknown, 'sh', context);
      if (/^[-+]o$|^--(?:rcfile|init-file)$/i.test(arg)) index++;
      else if (arg === '-s') break;
      else if (!/^[-+]/.test(arg)) { if (has(arg)) unreadable(context); return; } // A script file. What it does can't be read from here.
    }
    return standardInput(stage, 'sh', context);
  }
  if (name === 'at' || name === 'batch') return standardInput(stage, 'sh', context);
  if (name === 'eval') return runText(args.join(' '), 'sh', context);
  if (dialect !== 'sh' && (name === 'iex' || name === 'invoke-expression')) {
    const text = args.filter(arg => !/^-c(?:ommand)?$/i.test(arg)).join(' ');
    if (has(text)) unreadable(context);
    return text ? runText(text, 'ps', context) : standardInput(stage, 'ps', context);
  }
  if (dialect === 'ps' && /^(?:set-alias|sal|new-alias|nal)$/.test(name)) { context.found.add('hidden'); return; }
  if (dialect === 'cmd' && name === 'start') {
    let index = rest[0]?.quoted ? 1 : 0;
    for (; /^\//.test(args[index] ?? ''); index++) if (/^\/(?:d|node|affinity)$/i.test(args[index])) index++;
    return again(rest.slice(index));
  }
  if (/^(?:start-process|saps|start|new-scheduledtaskaction)$/.test(name)) return startProcess(args, context);
  if (name === 'schtasks') { const at = args.findIndex(arg => /^\/tr$/i.test(arg)); return at < 0 ? undefined : runText(args[at + 1] ?? '', 'cmd', context); }
  if (name === 'forfiles') {
    const at = args.findIndex(arg => /^\/c$/i.test(arg));
    const from = args.findIndex(arg => /^\/p$/i.test(arg));
    const base = from < 0 ? context.base : located(args[from + 1] ?? '', context);
    const mask = args.findIndex(arg => /^\/m$/i.test(arg));
    const item = walkIn([from < 0 ? '.' : args[from + 1] ?? unknown], context, args.some(arg => /^\/s$/i.test(arg)), mask < 0 || anything.test(args[mask + 1] ?? ''));
    return at < 0 ? undefined : runText(args[at + 1] ?? '', 'cmd', { ...context, base, item });
  }
  if (name === 'find' || name === 'fd') {
    args.forEach((arg, at) => {
      if (!/^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(arg)) return;
      const end = args.findIndex((item, index) => index > at && /^(?:;|\+)$/.test(item));
      const inner = rest.slice(at + 1, end < 0 ? undefined : end);
      // Each name fd finds stands in for `{}` and its variants, as with xargs.
      if (name === 'fd') return launch(inner.map(word => /^\{\/?\/?\.?\}$/.test(word.text) ? plain('{}') : word), context, { words: [], call: false, methods: [], files: [], parts: [], from: stage });
      const places = args.slice(0, args.findIndex(item => /^[-(!]/.test(item)));
      // `{}` is something below the folders searched.
      launch(inner.flatMap(word => word.text.includes('{}') ? (places.length ? places : ['.']).map(item => plain(item.replace(/\/+$/, '') + '/{}')) : [word]), context);
    });
    return name === 'find' ? deletes(name, rest, stage, context) : undefined;
  }
  if (/^(?:python[\d.]*|pythonw|py|node|nodejs|deno|perl|ruby|php)$/.test(name)) {
    const at = args.findIndex(arg => /^(?:-c|-e|-E|-r|-p|-pe|-ne|--eval|--print|eval)$/.test(arg));
    if (at >= 0) return inlineCode(args[at + 1] ?? '', context);
    const script = args.findIndex(arg => /(?:^|[\\/])(?:artisan|console|manage\.py|rails|rake)$/.test(arg));
    if (script >= 0) {
      const tool = args[script].replace(/^.*[\\/]/, '');
      if (tool === 'manage.py') { if (/^(?:flush|reset_db)$/.test(args[script + 1] ?? '')) context.found.add('database'); }
      else database(tool, rest.slice(script + 1), stage, context);
    } else if (!args.length || args[0] === '-') {
      const code = pipedText(stage);
      if (code === undefined) line.opaque = true;
      inlineCode(code ?? '', context);
    } else if (name === 'deno' && args.some(arg => /^https?:/i.test(arg))) context.found.add('download');
    else if (has(args[0])) line.opaque = true;
    return;
  }

  if (/^(?:cd|chdir|set-location|sl|pushd|push-location|popd|pop-location)$/.test(name)) {
    const target = args.find(arg => !/^-(?:path|literalpath)$/i.test(arg) && !/^\/d$/i.test(arg));
    if (name.startsWith('pop') || target === '-') context.base = undefined;
    else if (target === undefined ? dialect === 'sh' : /^~[\\/]?$|^\uE000\$\{?home\}?$/i.test(target)) context.base = homedir();
    else if (target !== undefined) context.base = located(target, context);
    return;
  }
  if (name === 'git') return git(rest, context);
  if (/^(?:docker|podman|nerdctl|docker-compose|podman-compose)$/.test(name)) return docker(name, rest, context);
  if (/^(?:kubectl|oc|k3s|minikube|microk8s|kubecolor|k)$/.test(name)) return kubernetes(rest, context);
  if (/^(?:mv|move|move-item|mi|ren|rename|rename-item|rni)$/.test(name)) return moves(rest, stage, context);
  if (/^(?:rm|remove-item|ri|rmdir|rd|del|erase|unlink|rimraf|del-cli)$/.test(name)) return deletes(name, rest, stage, context);
  if (name === 'robocopy') {
    if (args.some(arg => /^\/move?$/i.test(arg)) && holdsGit(args.find(arg => !/^\/[a-z]+(?::|$)/i.test(arg)) ?? '', context, true, true)) context.found.add('gitmove');
    if (args.some(arg => /^\/(?:mir|purge)$/i.test(arg))) deletesFolder(args.filter(arg => !/^\/[a-z]+(?::|$)/i.test(arg))[1] ?? unknown, context);
    return;
  }
  if (name === 'rsync') {
    const target = args.filter(arg => !arg.startsWith('-')).at(-1);
    if (args.some(arg => /^--del/.test(arg))) deletesFolder(target ?? unknown, context);
    return;
  }
  if (name === 'gh' && /^repo sync\b.*--force\b/.test(text)) context.found.add('force');
  if (/^\/etc\/(?:init|rc)\.d\//.test(head.text)) { if (args.length && !/^status$/i.test(args[0])) context.found.add('service'); return; }
  machine(name, rest, context);
  database(name, rest, stage, context);
}

function startProcess(args: readonly string[], context: Context) {
  const skipped = /^-(?:workingdirectory|windowstyle|verb|redirect\w+|credential|id|cimsession|erroraction|ea)$/i;
  const named = /^-(?:filepath|argumentlist|args|execute|argument|wait|nonewwindow|passthru|usenewenvironment|loaduserprofile)$/i;
  const parts = args.filter((arg, index) => !skipped.test(arg) && !named.test(arg) && !skipped.test(args[index - 1] ?? ''));
  if (!parts.length) return;
  if (has(programName(parts[0], context))) unreadable(context);
  // Start-Process puts its arguments behind the program without quoting them.
  runText(parts.map((part, index) => index || !/\s/.test(part) ? part : '"' + part + '"').join(' '), 'cmd', context);
}

/** A shell that reads its commands from the program before it. */
function standardInput(stage: Stage, dialect: Dialect, context: Context) {
  const text = pipedText(stage);
  if (text === undefined) unreadable(context);
  else if (text) runText(text, dialect, context);
}

function powershell(name: string, args: readonly string[], stage: Stage, context: Context) {
  for (let index = 0; index < args.length; index++) {
    const option = /^(?:--?|\/)([a-z]+)$/i.exec(args[index])?.[1].toLowerCase();
    if (option === undefined) {
      if (args[index] === '-') break;
      if (name === 'pwsh' || /\.ps1$/i.test(args[index])) return;
      return runText(args.slice(index).join(' '), 'ps', context);
    }
    if (option === 'ec' || 'encodedcommand'.startsWith(option)) {
      // Always stopped. Orbit reads it too, so the reason can name what it does.
      context.found.add('encoded');
      const text = args[index + 1] ?? '';
      const decoded = /^[a-z0-9+/]+=*$/i.test(text) ? Buffer.from(text, 'base64').toString('utf16le') : '';
      if (!decoded || /[^\t\n\r\x20-\u024f\u2010-\u201f\u3000-\u9fff]/.test(decoded)) context.found.add('hidden');
      else runText(decoded, 'ps', context);
      return;
    }
    if ('command'.startsWith(option) || option === 'commandwithargs' || option === 'cwa') {
      if (args[index + 1] === '-') break;
      return runText(args.slice(index + 1).join(' '), 'ps', context);
    }
    if ('file'.startsWith(option)) { if (args[index + 1] === '-') break; return; }
    if (!/^(?:nol|noe|nop|noni|sta|mta|i$|interactive|login|l$|h$|help)/.test(option)) index++;
  }
  standardInput(stage, 'ps', context);
}

function methods(stage: Stage, context: Context) {
  for (const { name, args } of stage.methods) {
    const literal = /^\s*(['"])(.*?)\1/s.exec(args)?.[2];
    if (/(?:^\[|\.)directory\]::delete$/i.test(name) && /true/i.test(args)) {
      if (literal === undefined || literal.includes('$')) context.found.add('unclear');
      else deletesFolder(literal, context);
    } else if (/(?:^\[|\.)(?:directory|file)\]::move$/i.test(name)) {
      if (literal !== undefined && holdsGit(literal, context, true, true)) context.found.add('gitmove');
    } else if (/(?:\.|::)delete$/i.test(name)) {
      const deep = /true/i.test(args);
      const walk = literal !== undefined ? undefined : context.line.walks.get(variable(name)) ?? context.item ?? (stage.parts.length ? walkOf(stage.parts.at(-1), context) : undefined);
      if (walk) deletesListed(walk, context, deep, true); else if (deep) context.found.add('unclear');
    }
    else if (/(?:^\[|\.)process\]::start$/i.test(name)) {
      if (literal === undefined) unreadable(context);
      else runText([...args.matchAll(/(['"])(.*?)\1/gs)].map((match, index) => !index && /\s/.test(match[2]) ? '"' + match[2] + '"' : match[2]).join(' '), 'cmd', context);
    } else if (/\.(?:reboot|win32shutdown|win32shutdowntracker)$/i.test(name)) context.found.add('shutdown');
    else if (/^\[scriptblock\]::create$|invokecommand\.invokescript$/i.test(name)) unreadable(context);
    else if (/\.(?:downloadstring|downloaddata|downloadfile|openread|getstringasync|getbytearrayasync)$/i.test(name)) {
      context.line.fetch = true;
      const saved = /downloadfile$/i.test(name) ? [...args.matchAll(/(['"])(.*?)\1/gs)][1]?.[2] : undefined;
      if (saved) context.line.files.add(fileName(saved));
    } else if (/frombase64string$/i.test(name)) context.line.decode = true;
    else if (/protecteddata\]::unprotect$/i.test(name)) context.found.add('credentials');
    else if (/\.(?:deletesubkey(?:tree)?|deletevalue)$/i.test(name)) context.line.deletesUnknown = true;
    if (literal && namesStore(literal, context)) context.found.add('credentials');
  }
}

function scan(source: string, context: Context) {
  if (context.depth > depthLimit) { context.found.add('hidden'); return; }
  /** The shell loops around the current command. */
  const loops: (Walk | undefined)[] = [];
  for (const stage of readStages(source, context.dialect, () => context.found.add('hidden'))) {
    if (stage.files.some(file => namesStore(file.text, context)) || stage.words.some(word => /credentials\.passwordvault/i.test(word.text))) context.found.add('credentials');
    if (stage.words.some(word => machineKey.test(word.text)) || stage.methods.some(item => /localmachine/i.test(item.name + item.args))) context.line.machineKeys = true;
    const head = stage.words[0]?.text ?? '';
    // A list of files kept in a variable for a later command.
    if (/^\uE000\$[\w:]+(?:=.+)?$/s.test(head) && (head.includes('=') || stage.words[1]?.text === '=') || context.dialect === 'sh' && /^\w+=\uE000$/.test(head)) {
      const walk = context.dialect === 'sh' ? walkOf(stage.parts.at(-1), context) : walkOf(stage, context);
      if (walk) context.line.walks.set(variable(head) || head.split('=')[0].toLowerCase(), walk);
    }
    if (context.dialect === 'sh' && head === 'done') loops.pop();
    const outer = context.item;
    for (let around = stage.within; around; around = around.within) {
      const walk = loopWalk(around, context);
      if (walk) { context.item = walk; break; }
    }
    context.item ??= loops.filter(Boolean).at(-1);
    methods(stage, context);
    launch(stage.words, context, stage);
    context.item = outer;
    if (context.dialect === 'sh' && /^(?:while|until|for)$/.test(head)) loops.push(loopWalk(stage, context));
    if (downloaders.test(fileName(stage.words[0]?.text ?? ''))) for (const file of stage.files) if (file.out) context.line.files.add(fileName(file.text));
  }
}

const downloaders = /^(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|aria2c|bitsadmin|start-bitstransfer|certutil|xh|https?|lynx)(?:\.exe)?$/i;
/** Programs that run the file they are given. */
const runners = /^(?:(?:ba|z|da|a|k|fi)?sh|powershell|pwsh|cmd|source|\.|python[\d.]*|py|node|deno|bun|perl|ruby|php|start|start-process|saps|wscript|cscript|invoke-item|ii|msiexec)$/;
/** Programs whose arguments are read again as commands of their own. */
const readsCode = /^(?:(?:ba|z|da|a|k|fi)?sh|powershell|pwsh|cmd|iex|invoke-expression|eval|wsl|env|xargs|start-process|saps|start)$/;
function downloads(name: string, args: readonly string[], line: Line) {
  if (/^(?:base64|openssl|xxd|certutil)$/.test(name) && args.some(arg => /^(?:-d|-D|-di|--decode|-r|-decode(?:hex)?)$/.test(arg))) line.decode = true;
  if (!downloaders.test(name) || name === 'certutil' && !args.some(arg => /^[-/]urlcache$/i.test(arg))) return;
  line.fetch = true;
  const add = (file = '') => { const own = fileName(file.replace(/[?#].*$/s, '')); if (own && !has(own)) line.files.add(own); };
  const saves = name === 'wget' || name === 'aria2c' || args.some(arg => /^-[a-z]*O[a-z]*$|^--remote-name/.test(arg));
  args.forEach((arg, index) => {
    if (/^(?:-[a-z]*o|--output|--output-document|-outf\w*|-destination)$/i.test(arg)) add(args[index + 1]);
    add(/^--output(?:-document)?=(.*)/.exec(arg)?.[1]);
    if (saves && /^https?:/i.test(arg)) add(arg);
  });
  if (/^(?:certutil|bitsadmin)$/.test(name)) add(args.at(-1));
}

let rules: NeverRun = { patterns: [], off: [] };
/** The owner's own choices. Only the app's settings may call this, never a phone, a task or a model. */
export function setNeverRun(next: NeverRun | undefined) { rules = { patterns: [...next?.patterns ?? []], off: [...next?.off ?? []] }; }

function collect(work: (found: Set<Danger>, line: Line) => void): Danger[] {
  const found = new Set<Danger>();
  const line = freshLine();
  // Text built to exhaust the reader is text Orbit can't check.
  try { work(found, line); } catch { found.add('hidden'); }
  if (line.opaque && line.fetch) found.add('download');
  if (line.opaque && line.decode) found.add('encoded');
  if (line.machineKeys && line.deletesUnknown) found.add('registry');
  if (rules.patterns.some(pattern => line.parts.some(part => matchesPattern(pattern, part)))) found.add('custom');
  // A hard stop already explains the branch risk, even if another step also needs review.
  if (found.has('sharedReset')) found.delete('reset');
  return order.filter(danger => found.has(danger));
}

/**
 * What a command line would do that never runs or always needs a person. `directory` is the project folder. `known` says
 * whether the command also starts there.
 */
export function commandDangers(source: string, directory: string | undefined, dialect: Dialect = 'ps', known = directory !== undefined): Danger[] {
  if (source.length > textLimit) return ['hidden'];
  return collect((found, line) => {
    addPart(line, source);
    const context: Context = { found, line, root: directory, base: known ? directory : undefined, unknownStart: !known, dialect, depth: 0 };
    scan(source, context);
    // PowerShell doesn't escape a quote with a backslash, but people and models write it, so read the line that way too.
    if (dialect === 'ps' && source.includes('\\"')) quietly(context, inner => scan(source, { ...inner, base: context.root && known ? context.root : undefined, dialect: 'sh' }));
  });
}

/** The same check for a program started with separate arguments and no shell, such as a hook. */
export function programDangers(command: string, args: readonly string[], directory: string | undefined, known = directory !== undefined): Danger[] {
  return collect((found, line) => launch([command, ...args].map(plain), { found, line, root: directory, base: known ? directory : undefined, unknownStart: !known, dialect: 'sh', depth: 0 }));
}

const commandKey = /^(?:commands?|cmd|cmdline|commandline|script|shell|exec|program|executable|run)$/;
const codeKey = /^(?:code|source|snippet|program)$/;
const sqlKey = /^(?:sql|query|queries|statements?)$/;
const nameParts = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
const label = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '');

/**
 * A call to an external tool. Orbit can't see what the tool does with its input, so this looks at text the tool
 * is likely to run. A relative path can't be placed, because the tool's own folder
 * isn't known.
 */
export function toolDangers(tool: string, input: unknown, directory?: string): Danger[] {
  const names = nameParts(tool);
  // `interact_with_process` and `tmux_send_keys` type into a shell that is already running.
  const runs = names.some(part => /^(?:run|exec|execute|shell|bash|sh|terminal|powershell|pwsh|cmd|command|console|spawn|ssh|process|tmux|pty|tty)$/.test(part));
  const evaluates = runs || names.some(part => /^(?:python|py|python3|node|nodejs|javascript|js|typescript|ts|deno|bun|ruby|php|perl|repl|interpreter|eval|evaluate|jupyter|notebook|kernel)$/.test(part));
  const queries = names.some(part => /^(?:sql|query|queries|db|database|postgres|postgresql|mysql|sqlite|mariadb|execute)$/.test(part));
  return collect(found => {
    const text = (value: string, key: string) => {
      const isCommand = commandKey.test(key);
      if (isCommand || runs && !/^(?:cwd|workdir|workingdirectory|directory|path|description|reason|explanation|title)$/.test(key)) {
        for (const dialect of ['ps', 'cmd', 'sh'] as const) {
          for (const danger of commandDangers(value, directory, dialect, false)) if (isCommand || danger !== 'hidden') found.add(danger);
        }
      }
      // Code for an interpreter: what it starts, deletes or sends to a database.
      if (codeKey.test(key) && evaluates) {
        for (const danger of programDangers('python', ['-c', value], directory, false)) if (danger !== 'hidden') found.add(danger);
      }
      if (sqlKey.test(key) || queries || isCommand) {
        const sql = sqlText(value);
        const match = dropsData.exec(sql);
        // Only as a statement of its own, so a search for these words is left alone.
        if (match && /(?:^|;|\bbegin\b|\bgo\b)\s*(?:alter\b[^;]*)?$/i.test(sql.slice(0, match.index))) found.add('database');
      }
    };
    const program = (value: readonly unknown[]) => { for (const danger of programDangers(String(value[0]), value.slice(1).map(String), directory, false)) found.add(danger); };
    const walk = (value: unknown, key: string, depth: number): void => {
      if (depth > 6) { found.add('hidden'); return; }
      if (typeof value === 'string') return text(value, key);
      if (Array.isArray(value)) {
        if (value.length > 1 && value.every(item => typeof item === 'string' && !/\s/.test(item)) && commandKey.test(key)) return program(value);
        for (const item of value) walk(item, key, depth + 1);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const entries = Object.entries(value).map(([name, item]) => [label(name), item] as const);
      const command = entries.find(([name, item]) => typeof item === 'string' && commandKey.test(name))?.[1];
      const args = entries.find(([name]) => /^(?:args|arguments|argv|argumentlist)$/.test(name))?.[1];
      if (command && Array.isArray(args)) program([command, ...args]);
      else if (command && typeof args === 'string') text(command + ' ' + args, 'command');
      for (const [name, item] of entries) walk(item, name, depth + 1);
    };
    walk(input, '', 0);
  });
}

export const reasonsFor = (dangers: readonly Danger[]): string[] => dangers.map(danger => dangerReasons[danger]);
const reasons = new Set<string>(Object.values(dangerReasons));
/** Whether a reason shown with a command is one no mode or saved permission can answer. */
export const needsPerson = (reason: string) => reasons.has(reason);

const hard = new Set<Danger>([...defaultStops, 'custom', 'sharedReset']);
/** The sentence for a command no approval can start, or nothing when a person may decide. A default the owner removed asks every time. */
export function stopText(dangers: readonly Danger[]): string | undefined {
  const stops = dangers.filter(danger => hard.has(danger) && !rules.off.some(item => item === danger));
  return stops.length ? 'Blocked. Orbit never runs this, even with approval: ' + reasonsFor(stops).join('. ') + '.' : undefined;
}

/** What a saved permission for an external tool is worth for this one call. “Allow” covers a tool, not one of these actions. */
export function reviewTool(tool: string, input: unknown, saved: 'ask' | 'allow' | 'deny', directory?: string) {
  const dangers = toolDangers(tool, input, directory);
  const stopped = stopText(dangers);
  const risks = reasonsFor(dangers);
  return { permission: stopped ? 'deny' as const : risks.length && saved === 'allow' ? 'ask' as const : saved, risks, ...(stopped ? { stopped } : {}) };
}

/** Nobody is asked before a program that settings start by themselves, so one of these actions is refused there. */
export function refuseDangers(dangers: readonly Danger[], what: string) {
  if (dangers.length) throw new Error(what + ' ' + (stopText(dangers) ?? reasonsFor(dangers).join('. ') + '. Orbit only runs this after you approve that exact command.'));
}
