import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { gitAlias, sharedBranch } from './danger-git';
import { readStages, unknown, type Dialect, type Stage, type Word } from './danger-parse';

/**
 * The one list of commands that always need a person's fresh yes, whatever a mode, saved permission, hook or
 * lead model says. It reads the command line. It can't see what a script or program does once it runs, so it is
 * a question before known actions, not a sandbox.
 */
export const dangerReasons = {
  shutdown: 'Shuts down or restarts this PC',
  service: 'Starts, stops or changes system services',
  disk: 'Changes disks, partitions or startup settings',
  container: 'Deletes containers, images or their data',
  cluster: 'Deletes resources from a Kubernetes cluster',
  force: 'Force-pushes and can overwrite remote history',
  reset: 'Throws away work on a branch others may use',
  outside: 'Deletes folders outside the project',
  database: 'Deletes database tables or their data',
  hidden: 'Hides what it runs, so Orbit can’t check it',
} as const;
export type Danger = keyof typeof dangerReasons;

const order = Object.keys(dangerReasons) as Danger[];
const depthLimit = 16;
const textLimit = 20_000;

interface Context {
  found: Set<Danger>;
  /** The project. Without one, every path counts as outside. */
  root?: string;
  /** The folder a relative path starts from, or nothing once a command moved somewhere that can't be read. */
  base?: string;
  dialect: Dialect;
  depth: number;
  /** An earlier command on the same line may have switched branch. */
  switched?: boolean;
}

const has = (text: string) => text.includes(unknown);
const list = (text: string) => new Set(text.split(' '));
const plain = (text: string): Word => ({ text, quoted: false });
/** Words joined for a second program to read again. */
const joined = (words: readonly Word[]) => words.map(({ text }) => /\s/.test(text) && !text.includes('"') ? '"' + text + '"' : text).join(' ');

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

function realPath(target: string, api: path.PlatformPath): string {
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
/** Resolves a path against the current folder, or nothing when its value isn't known before the command runs. */
function located(text: string, context: Context): string | undefined {
  if (context.base === undefined) return;
  const windows = drivePath.test(context.base);
  let target = text.replace(/^microsoft\.powershell\.core\\/i, '').replace(/^filesystem::/i, '');
  // Git Bash and WSL write C:\ as /c/ and /mnt/c/.
  if (windows) target = target.replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, '$1:/');
  if (!target || has(target) || /^~|%[^%]+%/.test(target)) return;
  if (windows && /^[^\\/]*:/.test(target) && !/^[a-z]:([\\/]|$)/i.test(target)) return;
  if (windows && /^[a-z]:$/i.test(target)) target += '\\';
  return (windows ? path.win32 : path.posix).resolve(context.base, target);
}

function outside(text: string, context: Context): boolean {
  if (context.root === undefined) return true;
  // A wildcard only picks names, so judge the folder it looks in.
  const wild = text.search(/[*?[]/);
  // What follows a wildcard could still climb out again.
  if (wild >= 0 && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(text.slice(wild))) return true;
  const target = located(wild < 0 ? text : text.slice(0, wild).replace(/[^\\/]*$/, '') || '.', context);
  if (target === undefined) return true;
  const api = drivePath.test(target) ? path.win32 : path.posix;
  const inside = api.relative(realPath(context.root, api), realPath(target, api));
  return /^\.\.(?:[\\/]|$)/.test(inside) || api.isAbsolute(inside);
}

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
  if (source.trimStart().startsWith(unknown)) context.found.add('hidden');
  scan(source.replaceAll(unknown, dialect === 'cmd' ? '%x%' : '$x'), { ...context, dialect, depth: context.depth + 1 });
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
  if (/execute|query|cursor|sql|\.run\(|database/i.test(code) && literals.some(text => dropsData.test(sqlText(text)))) context.found.add('database');
  for (const match of code.matchAll(/(?:rmtree|rmSync|rmdirSync|removeSync|rm_rf|rm_r|rimraf|\bfs(?:\.promises)?\.rm)\s*\(?\s*(?:(["'])(.*?)\1)?/g)) {
    if (match[2] === undefined || outside(match[2], context)) context.found.add('outside');
  }
}

const readers = list('get-childitem gci ls dir get-item gi find fd');
const filters = list('where-object where ? select-object select sort-object sort foreach-object %');
function deletes(name: string, words: readonly Word[], stage: Stage, context: Context) {
  const { dialect } = context;
  const args = words.map(word => word.text);
  const flag = (paths: readonly string[]) => { if (paths.some(item => outside(item, context))) context.found.add('outside'); };
  if (name === 'find') {
    if (args.includes('-delete')) flag(args.slice(0, args.findIndex(arg => /^[-(!]/.test(arg))));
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
  if (!recursive) return;
  if (paths.length) return flag(paths);
  // The names come from the command before it.
  const text = pipedText(stage);
  if (text) return flag(text.split(/\s+/).filter(Boolean));
  let source = stage.from;
  while (source && filters.has(source.words[0]?.text.toLowerCase())) source = source.from;
  if (!source?.words.length) return;
  if (!readers.has(source.words[0].text.toLowerCase())) { context.found.add('outside'); return; }
  const all = source.words.slice(1).map(word => word.text);
  flag(all.filter((item, index) => !/^-/.test(item) && !(dialect !== 'sh' && /^\/[a-z](?::|$)/i.test(item))
    && !/^-(?:filter|include|exclude|depth|name|type|maxdepth|mindepth|iname|mtime|size|newer|regex|attributes|erroraction|ea)$/i.test(all[index - 1] ?? '')));
}

const gitValues = list('-C -c --git-dir --work-tree --namespace --super-prefix --config-env --attr-source');
const gitBuiltins = list('push pull fetch reset commit add status log diff show checkout switch restore branch merge rebase tag stash clone init clean remote rm mv grep config bisect submodule worktree cherry-pick revert blame describe apply am gc');
function git(words: readonly Word[], context: Context) {
  let folder = context.base;
  let index = 0;
  for (; index < words.length && words[index].text.startsWith('-'); index++) {
    const { text } = words[index];
    const next = words[index + 1]?.text ?? '';
    if (text === '-C') folder = located(next, { ...context, base: folder });
    if (/^--(?:git-dir|work-tree)/.test(text)) folder = undefined;
    // A setting given on the command line can turn any name into another command, or a plain push into a forced one.
    if (/^(?:alias\.|remote\..*\.(?:push|mirror)$)/i.test((text === '-c' || text === '--config-env' ? next : /^--config-env=(.*)/.exec(text)?.[1] ?? '').split('=')[0])) context.found.add('hidden');
    if (gitValues.has(text)) index++;
  }
  const verb = words[index]?.text.toLowerCase();
  const rest = words.slice(index + 1);
  if (!verb) return;
  if (has(verb)) { context.found.add('hidden'); return; }
  const args = rest.map(word => word.text);
  if (verb === 'push') {
    for (let at = 0; at < args.length; at++) {
      const arg = args[at];
      if (/^(?:-o|--push-option|--repo|--receive-pack|--exec)$/.test(arg)) { at++; continue; }
      const long = arg.toLowerCase().split('=')[0];
      if (long.startsWith('--forc') || long.length > 3 && '--mirror'.startsWith(long) || /^-[a-z]*f/i.test(arg.split('o')[0]) || /^\+./.test(arg)) context.found.add('force');
    }
  } else if (verb === 'reset') {
    if (args.some(arg => arg.length > 3 && '--hard'.startsWith(arg.toLowerCase())) && (context.switched || folder === undefined || sharedBranch(folder))) context.found.add('reset');
  } else if (verb === 'clean') {
    if (folder !== context.base && args.some(arg => /^-[a-z]*f|^--force/.test(arg)) && args.some(arg => /^-[a-z]*d/.test(arg)) && (folder === undefined || outside(folder, context))) context.found.add('outside');
  } else if (verb === 'checkout' || verb === 'switch') context.switched = true;
  else if (verb === 'submodule' && args[0] === 'foreach') runText(joined(rest.slice(args[1] === '--recursive' ? 2 : 1)), 'sh', context);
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
  for (let index = 0; index < Math.min(words.length, 40); index++) {
    if (databases.test(words[index].text) || /^(?:.*\/)?(?:ba|da|a)?sh$/.test(words[index].text)) launch(words.slice(index), { ...context, found });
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
function launch(words: readonly Word[], context: Context, stage: Stage = { words: [], call: true, methods: [] }): void {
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
  const name = programName(head.text, context);
  if (has(name) || dialect === 'sh' && /[*?{]|\[.+\]/.test(name)) { context.found.add('hidden'); return; }

  if (dialect === 'ps' && /^(?:return|foreach-object|%|foreach)$/.test(name)) return name === 'return' ? again(rest) : undefined;
  if (dialect === 'sh') {
    if (/^(?:if|then|elif|else|do|while|until|!|time)$/.test(name)) return again(rest);
    if (name === 'for' || name === 'case') return;
  }
  if (dialect === 'cmd' && name === 'else') return again(rest);
  if (dialect === 'cmd' && name === 'for') {
    const start = args.findIndex(arg => arg.toLowerCase() === 'do');
    return start < 0 ? undefined : again(rest.slice(start + 1));
  }
  if (dialect === 'cmd' && name === 'if') {
    let index = 0;
    while (/^(?:\/i|not)$/i.test(args[index] ?? '')) index++;
    index += /^(?:exist|defined|errorlevel|cmdextversion)$/i.test(args[index] ?? '') ? 2 : /.==./.test(args[index] ?? '') ? 1 : 3;
    return again(rest.slice(index));
  }

  if (/^(?:nohup|setsid|command|builtin|exec|doas|winpty|cross-env|busybox|call|unbuffer|caffeinate|stdbuf)$/.test(name)) {
    if (name === 'command' && /^-v$/i.test(args[0] ?? '')) return;
    let next = afterOptions(rest, none);
    while (/^\w+=/.test(next[0]?.text ?? '')) next = next.slice(1);
    return again(next);
  }
  if (name === 'env') {
    const split = args.findIndex(arg => /^(?:-S|--split-string)$/.test(arg));
    if (split >= 0) return runText(joined(rest.slice(split + 1)), 'sh', context);
    let next = afterOptions(rest, list('-u --unset -C --chdir'));
    while (/^\w+=/.test(next[0]?.text ?? '')) next = next.slice(1);
    return again(next);
  }
  if (name === 'nice' || name === 'ionice') return again(afterOptions(rest, list('-n --adjustment -c')));
  if (name === 'timeout' || name === 'gtimeout') return again(afterOptions(rest, list('-s --signal -k --kill-after')).slice(1));
  if (name === 'xargs' || name === 'parallel') return again(afterOptions(rest, xargsValues));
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
    return runText(inner.length === 1 ? inner[0].text : joined(inner), 'cmd', context);
  }
  if (name === 'powershell' || name === 'pwsh') return powershell(name, args, stage, context);
  if (shells.has(name)) {
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (/^-[a-z]*c[a-z]*$/i.test(arg)) return runText(args.slice(index + 1).find(item => !/^[-+]/.test(item)) ?? '', 'sh', context);
      if (/^[-+]o$|^--(?:rcfile|init-file)$/i.test(arg)) index++;
      else if (arg === '-s') break;
      else if (!/^[-+]/.test(arg)) return; // A script file. What it does can't be read from here.
    }
    return standardInput(stage, 'sh', context);
  }
  if (name === 'eval') return runText(args.join(' '), 'sh', context);
  if (dialect !== 'sh' && (name === 'iex' || name === 'invoke-expression')) {
    const text = args.filter(arg => !/^-c(?:ommand)?$/i.test(arg)).join(' ');
    if (has(text)) context.found.add('hidden');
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
    return at < 0 ? undefined : runText(args[at + 1] ?? '', 'cmd', { ...context, base });
  }
  if (name === 'find' || name === 'fd') {
    args.forEach((arg, at) => {
      if (!/^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(arg)) return;
      const end = args.findIndex((item, index) => index > at && /^(?:;|\+)$/.test(item));
      const places = name === 'find' ? args.slice(0, args.findIndex(item => /^[-(!]/.test(item))) : [];
      // `{}` is something below the folders searched.
      launch(rest.slice(at + 1, end < 0 ? undefined : end).flatMap(word => word.text.includes('{}') ? (places.length ? places : ['.']).map(plain) : [word]), context);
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
    } else if (!args.length || args[0] === '-') inlineCode(pipedText(stage) ?? '', context);
    return;
  }

  if (/^(?:cd|chdir|set-location|sl|pushd|push-location|popd|pop-location)$/.test(name)) {
    const target = args.find(arg => !/^-(?:path|literalpath)$/i.test(arg) && !/^\/d$/i.test(arg));
    if (name.startsWith('pop') || target === '-') context.base = undefined;
    else if (target !== undefined) context.base = located(target, context);
    else if (dialect === 'sh') context.base = undefined;
    return;
  }
  if (name === 'git') return git(rest, context);
  if (/^(?:docker|podman|nerdctl|docker-compose|podman-compose)$/.test(name)) return docker(name, rest, context);
  if (/^(?:kubectl|oc|k3s|minikube|microk8s|kubecolor|k)$/.test(name)) return kubernetes(rest, context);
  if (/^(?:rm|remove-item|ri|rmdir|rd|del|erase|rimraf|del-cli)$/.test(name)) return deletes(name, rest, stage, context);
  if (name === 'robocopy') {
    if (args.some(arg => /^\/(?:mir|purge)$/i.test(arg)) && outside(args.filter(arg => !/^\/[a-z]+(?::|$)/i.test(arg))[1] ?? '', context)) context.found.add('outside');
    return;
  }
  if (name === 'rsync') {
    const target = args.filter(arg => !arg.startsWith('-')).at(-1);
    if (args.some(arg => /^--del/.test(arg)) && (target === undefined || outside(target, context))) context.found.add('outside');
    return;
  }
  if (/^\/etc\/(?:init|rc)\.d\//.test(head.text)) { if (args.length && !/^status$/i.test(args[0])) context.found.add('service'); return; }
  machine(name, rest, context);
  database(name, rest, stage, context);
}

function startProcess(args: readonly string[], context: Context) {
  const skipped = /^-(?:workingdirectory|windowstyle|verb|redirect\w+|credential|id|cimsession|erroraction|ea)$/i;
  const named = /^-(?:filepath|argumentlist|args|execute|argument|wait|nonewwindow|passthru|usenewenvironment|loaduserprofile)$/i;
  const parts = args.filter((arg, index) => !skipped.test(arg) && !named.test(arg) && !skipped.test(args[index - 1] ?? ''));
  if (!parts.length) return;
  if (has(programName(parts[0], context))) context.found.add('hidden');
  // Start-Process puts its arguments behind the program without quoting them.
  runText(parts.map((part, index) => index || !/\s/.test(part) ? part : '"' + part + '"').join(' '), 'cmd', context);
}

/** A shell that reads its commands from the program before it. */
function standardInput(stage: Stage, dialect: Dialect, context: Context) {
  const text = pipedText(stage);
  if (text === undefined) context.found.add('hidden');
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
      if (literal === undefined || literal.includes('$') || outside(literal, context)) context.found.add('outside');
    } else if (/(?:^\[|\.)process\]::start$/i.test(name)) {
      if (literal === undefined) context.found.add('hidden');
      else runText([...args.matchAll(/(['"])(.*?)\1/gs)].map((match, index) => !index && /\s/.test(match[2]) ? '"' + match[2] + '"' : match[2]).join(' '), 'cmd', context);
    } else if (/\.(?:reboot|win32shutdown|win32shutdowntracker)$/i.test(name)) context.found.add('shutdown');
    else if (/^\[scriptblock\]::create$|invokecommand\.invokescript$/i.test(name)) context.found.add('hidden');
  }
}

function scan(source: string, context: Context) {
  if (context.depth > depthLimit) { context.found.add('hidden'); return; }
  for (const stage of readStages(source, context.dialect)) {
    methods(stage, context);
    launch(stage.words, context, stage);
  }
}

function collect(work: (found: Set<Danger>) => void): Danger[] {
  const found = new Set<Danger>();
  // Text built to exhaust the reader is text Orbit can't check.
  try { work(found); } catch { found.add('hidden'); }
  return order.filter(danger => found.has(danger));
}

/** What a command line would do that always needs a person. `directory` is the project folder it runs in. */
export function commandDangers(source: string, directory: string | undefined, dialect: Dialect = 'ps'): Danger[] {
  if (source.length > textLimit) return ['hidden'];
  return collect(found => scan(source, { found, root: directory, base: directory, dialect, depth: 0 }));
}

/** The same check for a program started with separate arguments and no shell, such as a hook. */
export function programDangers(command: string, args: readonly string[], directory: string | undefined): Danger[] {
  return collect(found => launch([command, ...args].map(plain), { found, root: directory, base: directory, dialect: 'sh', depth: 0 }));
}

const commandKey = /^(?:commands?|cmd|commandline|script|shell|exec|program|executable|run)$/;
const sqlKey = /^(?:sql|query|queries|statements?)$/;
const nameParts = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
const label = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '');

/**
 * A call to an external tool. Orbit can't see what the tool does with its input, so this looks at text the tool
 * is likely to run. Relative paths count as outside, because the tool's own folder isn't known.
 */
export function toolDangers(tool: string, input: unknown): Danger[] {
  const names = nameParts(tool);
  const runs = names.some(part => /^(?:run|exec|execute|shell|bash|sh|terminal|powershell|pwsh|cmd|command|console|spawn|ssh)$/.test(part));
  const queries = names.some(part => /^(?:sql|query|queries|db|database|postgres|postgresql|mysql|sqlite|mariadb|execute)$/.test(part));
  return collect(found => {
    const text = (value: string, key: string) => {
      const isCommand = commandKey.test(key);
      if (isCommand || runs && !/^(?:cwd|workdir|workingdirectory|directory|path|description|reason|explanation|title)$/.test(key)) {
        for (const dialect of ['ps', 'cmd', 'sh'] as const) {
          for (const danger of commandDangers(value, undefined, dialect)) if (isCommand || danger !== 'hidden') found.add(danger);
        }
      }
      if (sqlKey.test(key) || queries || isCommand) {
        const sql = sqlText(value);
        const match = dropsData.exec(sql);
        // Only as a statement of its own, so a search for these words is left alone.
        if (match && /(?:^|;|\bbegin\b|\bgo\b)\s*(?:alter\b[^;]*)?$/i.test(sql.slice(0, match.index))) found.add('database');
      }
    };
    const program = (value: readonly unknown[]) => { for (const danger of programDangers(String(value[0]), value.slice(1).map(String), undefined)) found.add(danger); };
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

/** What a saved permission for an external tool is worth for this one call. “Allow” covers a tool, not one of these actions. */
export function reviewTool(tool: string, input: unknown, saved: 'ask' | 'allow' | 'deny') {
  const risks = reasonsFor(toolDangers(tool, input));
  return { permission: risks.length && saved === 'allow' ? 'ask' as const : saved, risks };
}

/** Nobody is asked before a program that settings start by themselves, so one of these actions is refused there. */
export function refuseDangers(dangers: readonly Danger[], what: string) {
  if (dangers.length) throw new Error(what + ' ' + reasonsFor(dangers).join('. ') + '. Orbit only runs this after you approve that exact command.');
}
