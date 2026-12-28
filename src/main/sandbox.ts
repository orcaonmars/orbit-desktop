import { spawn } from 'node:child_process';
import { lstat, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { Workspace } from './workspace';

/**
 * Task commands run under a write-restricted Windows token. Reads work as usual, but a write
 * succeeds only where Orbit's sandbox SID is also allowed: the task folder, Orbit's sandbox temp folder,
 * and the few places Windows opens to everyone. The user's other files, the registry and other programs'
 * folders can't be written by the command or anything it starts, and the project's `.git` and `.orbit` are locked.
 * Windows does not hold such a token back from deleting: files elsewhere that the user may delete can be removed. With the network off, the command and all its
 * programs share a job that Windows holds to one byte a second, so no connection to another machine can open.
 * Programs on this PC can still talk to each other. No administrator rights or drivers are needed.
 */
/** Derive the scope from the volume and directory identity, not a reusable folder name. */
export function workspaceSid(id: string) {
  if (!/^\d+:\d+$/.test(id)) throw new Error('Choose a verified workspace.');
  const scope = createHash('sha256').update('orbit-workspace-v1:' + id).digest();
  return 'S-1-5-21-' + [0, 4, 8].map(n => scope.readUInt32LE(n)).join('-') + '-3389';
}

export interface CommandSandbox {
  temp: string; sid: string;
  /** A port of the worker's own, given to its commands as PORT. */
  port?: number;
  /** The owner's variables for this project. They never replace one of Orbit's. */
  variables?: Record<string, string>;
  /** The folder is a worker's own copy, so package tools keep their downloads with it too. */
  copy?: boolean;
  /** Nothing the command starts can reach another machine. */
  offline?: boolean;
}

/** Caches these tools would otherwise write in the user's profile, which the sandbox doesn't allow. */
const copyCaches = { YARN_CACHE_FOLDER: 'yarn-cache', npm_config_store_dir: 'pnpm-store', UV_CACHE_DIR: 'uv-cache', NUGET_PACKAGES: 'nuget', GRADLE_USER_HOME: 'gradle',
  GOCACHE: 'go-build', GOMODCACHE: 'go-mod', CARGO_HOME: 'cargo' };

/** The launcher, compiled by PowerShell each time. It starts one process with the restricted token and returns its exit code. */
export const launcherSource = String.raw`
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class OrbitSandbox {
  [StructLayout(LayoutKind.Sequential)] struct SidAndAttributes { public IntPtr Sid; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct StartupInfo {
    public int cb; public string reserved, desktop, title;
    public int x, y, width, height, columns, rows, fill, flags; public short show, reserved2size;
    public IntPtr reserved2, stdin, stdout, stderr; }
  [StructLayout(LayoutKind.Sequential)] struct NetRate { public ulong most; public uint flags; public byte tag; }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public int processId, threadId; }
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags, uint disableCount, IntPtr disable, uint deleteCount, IntPtr delete, uint restrictCount, SidAndAttributes[] restrict, out IntPtr result);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string sid, out IntPtr result);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertSidToStringSid(IntPtr sid, out string text);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr info, int length, out int needed);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, ref IntPtr info, int length);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl, int revision, out IntPtr descriptor, IntPtr size);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorDacl(IntPtr descriptor, out bool present, out IntPtr dacl, out bool defaulted);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr token, string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo info);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref NetRate info, int length);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);

  static Exception Failed(string step) { return new Exception(step + ": " + new Win32Exception().Message); }

  // The logon SID guards the window station and desktop. A write-restricted process needs it to start.
  static IntPtr LogonSid(IntPtr token) {
    int needed; GetTokenInformation(token, 2, IntPtr.Zero, 0, out needed);
    IntPtr buffer = Marshal.AllocHGlobal(needed);
    if (!GetTokenInformation(token, 2, buffer, needed, out needed)) throw Failed("Token groups");
    int count = Marshal.ReadInt32(buffer), size = Marshal.SizeOf(typeof(SidAndAttributes));
    for (int i = 0; i < count; i++) {
      var group = (SidAndAttributes)Marshal.PtrToStructure(new IntPtr(buffer.ToInt64() + IntPtr.Size + i * size), typeof(SidAndAttributes));
      if ((group.Attributes & 0xC0000000) == 0xC0000000) return group.Sid;
    }
    throw new Exception("This Windows session has no logon SID.");
  }

  // JobObjectNetRateControlInformation. A limit of 0 would mean none, so 1 byte a second is the least there is.
  static IntPtr OfflineJob() {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw Failed("Network limit");
    var rate = new NetRate(); rate.most = 1; rate.flags = 0x1 | 0x2; // ENABLE | MAX_BANDWIDTH
    if (!SetInformationJobObject(job, 32, ref rate, Marshal.SizeOf(rate))) throw Failed("Network limit");
    return job;
  }

  public static int Run(string application, string commandLine, string directory, string[] sids, bool offline) {
    IntPtr token, restricted, descriptor, dacl; bool present, defaulted;
    // TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT
    if (!OpenProcessToken(GetCurrentProcess(), 0x0001 | 0x0002 | 0x0008 | 0x0080, out token)) throw Failed("Open token");
    var restrict = new SidAndAttributes[sids.Length + 1];
    for (int i = 0; i < sids.Length; i++) if (!ConvertStringSidToSid(sids[i], out restrict[i].Sid)) throw Failed("SID");
    restrict[sids.Length].Sid = LogonSid(token);
    string logon; ConvertSidToStringSid(restrict[sids.Length].Sid, out logon);
    // DISABLE_MAX_PRIVILEGE | WRITE_RESTRICTED
    if (!CreateRestrictedToken(token, 0x1 | 0x8, 0, IntPtr.Zero, 0, IntPtr.Zero, (uint)restrict.Length, restrict, out restricted)) throw Failed("Restrict token");
    // Objects the process creates, including its own process, must also be writable through the restricting SIDs.
    string sddl = "D:(A;;GA;;;SY)(A;;GA;;;" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + ")(A;;GA;;;" + logon + ")";
    foreach (var sid in sids) sddl += "(A;;GA;;;" + sid + ")";
    if (!ConvertStringSecurityDescriptorToSecurityDescriptor(sddl, 1, out descriptor, IntPtr.Zero)) throw Failed("Default access");
    GetSecurityDescriptorDacl(descriptor, out present, out dacl, out defaulted);
    if (!SetTokenInformation(restricted, 6, ref dacl, IntPtr.Size)) throw Failed("Default access");
    var startup = new StartupInfo();
    startup.cb = Marshal.SizeOf(startup);
    startup.flags = 0x100 | 0x1; // STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW
    startup.stdin = GetStdHandle(-10); startup.stdout = GetStdHandle(-11); startup.stderr = GetStdHandle(-12);
    ProcessInfo info;
    IntPtr job = offline ? OfflineJob() : IntPtr.Zero;
    // CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED: the limit is in place before the first instruction.
    if (!CreateProcessAsUser(restricted, application, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, true, 0x08000000 | 0x400 | 0x4, IntPtr.Zero, directory, ref startup, out info)) throw Failed("Start");
    if (offline && !AssignProcessToJobObject(job, info.process)) { var error = Failed("Network limit"); TerminateProcess(info.process, 1); throw error; }
    if (ResumeThread(info.thread) == 0xFFFFFFFF) { var error = Failed("Start"); TerminateProcess(info.process, 1); throw error; }
    WaitForSingleObject(info.process, 0xFFFFFFFF);
    uint code; GetExitCodeProcess(info.process, out code);
    CloseHandle(info.thread); CloseHandle(info.process); CloseHandle(restricted); CloseHandle(token);
    // The limit stays on programs the command left running.
    if (offline) CloseHandle(job);
    return (int)code;
  }
}`;

/** A normal PowerShell that reads what to start from the environment, removes it, and starts it under the restricted token. */
function launcher(scope: string, read: string[], application: string, commandLine: string, offline = false) {
  if (!/^S-1-5-21-(?:\d{1,10}-){3}3389$/.test(scope)) throw new Error('Choose a verified workspace.');
  const restrictingSids = [scope, 'S-1-5-12', 'S-1-1-0'];
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    '  Add-Type -TypeDefinition $env:ORBIT_SANDBOX_SOURCE',
    ...read.map(line => '  ' + line),
    '  $code = [OrbitSandbox]::Run(' + application + ', ' + commandLine + ', (Get-Location).ProviderPath, @(' +
      restrictingSids.map(sid => "'" + sid + "'").join(', ') + '), $' + offline + ')',
    '} catch {',
    "  [Console]::Error.WriteLine('Orbit could not start the command sandbox: ' + $_.Exception.Message)",
    '  exit 1',
    '}',
    'exit $code',
  ].join('\n');
}

/** Runs in a normal PowerShell. It starts the real command, passed in ORBIT_SANDBOX_COMMAND, under the restricted token. */
export function launcherScript(scope: string, offline = false) {
  return launcher(scope, [
    '$inner = $env:ORBIT_SANDBOX_COMMAND',
    'Remove-Item Env:ORBIT_SANDBOX_SOURCE, Env:ORBIT_SANDBOX_COMMAND',
    "$ps = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'",
  ], '$ps', "'\"' + $ps + '\" -NoLogo -NoProfile -NonInteractive -EncodedCommand ' + $inner", offline);
}

/**
 * Runs in a normal PowerShell. It starts one program, ORBIT_SANDBOX_PROGRAM with the full command line in
 * ORBIT_SANDBOX_LINE, under the restricted token. Its standard input and output are the launcher's.
 */
export function programLauncherScript(scope: string) {
  return launcher(scope, [
    '$program = $env:ORBIT_SANDBOX_PROGRAM',
    '$line = $env:ORBIT_SANDBOX_LINE',
    'Remove-Item Env:ORBIT_SANDBOX_SOURCE, Env:ORBIT_SANDBOX_PROGRAM, Env:ORBIT_SANDBOX_LINE',
  ], '$program', '$line');
}

/** A folder of the task's own for databases and other files that don't belong in the project. It goes with the copy. */
const dataName = 'data';
export const sandboxData = (dataFolder: string, id: string) => path.join(sandboxTemp(dataFolder), workspaceSid(id), dataName);

/** Nothing answers on this port. Tools that honor a proxy then fail at once instead of waiting for a connection. */
export const noProxy = 'http://127.0.0.1:9';
const local = 'localhost,127.0.0.1,::1';
// Windows treats names that differ only in case as one variable.
const offlineProxy = { HTTP_PROXY: noProxy, HTTPS_PROXY: noProxy, ALL_PROXY: noProxy, NO_PROXY: local, npm_config_fetch_retries: '0', PIP_RETRIES: '0' };

/** Windows gives a restricted program no keys for its own TLS, so Git uses the TLS that comes with it. */
const gitTls = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.sslBackend', GIT_CONFIG_VALUE_0: 'openssl' };

function scratchEnvironment(base: Record<string, string>, sandbox: CommandSandbox) {
  return { ...base, ...gitTls, ...sandbox.variables, TEMP: sandbox.temp, TMP: sandbox.temp, npm_config_cache: path.join(sandbox.temp, 'npm-cache'),
    PIP_CACHE_DIR: path.join(sandbox.temp, 'pip-cache'),
    ...(sandbox.copy ? Object.fromEntries(Object.entries(copyCaches).map(([name, folder]) => [name, path.join(sandbox.temp, folder)])) : {}),
    ORBIT_DATA: path.join(sandbox.temp, dataName),
    ...(sandbox.offline ? offlineProxy : {}),
    ...(sandbox.port ? { PORT: String(sandbox.port) } : {}), ORBIT_SANDBOX_SOURCE: launcherSource };
}

/** Environment for a sandboxed command: temp files and the npm and pip caches go to Orbit's sandbox folder. */
export function sandboxEnvironment(base: Record<string, string>, sandbox: CommandSandbox, encodedCommand: string) {
  return { ...scratchEnvironment(base, sandbox), ORBIT_SANDBOX_COMMAND: encodedCommand };
}

/** Environment for one sandboxed program, such as a project hook, with the same scratch folders as a command. */
export function programSandboxEnvironment(base: Record<string, string>, sandbox: CommandSandbox, program: string, args: readonly string[]) {
  if (!path.win32.isAbsolute(program) || /[\r\n\0"]/.test(program)) throw new Error('Choose a program by its full path.');
  return { ...scratchEnvironment(base, sandbox), ORBIT_SANDBOX_PROGRAM: program, ORBIT_SANDBOX_LINE: windowsCommandLine([program, ...args]) };
}

/** Quotes arguments the way Windows programs split their command line, so each one arrives unchanged. */
export function windowsCommandLine(args: readonly string[]) {
  return args.map(arg => {
    if (/[\0\r\n]/.test(arg)) throw new Error('Arguments cannot contain line breaks.');
    if (arg && !/[\s"]/.test(arg)) return arg;
    let quoted = '"';
    let slashes = 0;
    for (const character of arg) {
      if (character === '\\') { slashes++; continue; }
      quoted += character === '"' ? '\\'.repeat(slashes * 2 + 1) + '"' : '\\'.repeat(slashes) + character;
      slashes = 0;
    }
    return quoted + '\\'.repeat(slashes * 2) + '"';
  }).join(' ');
}

const grantScript = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  'try {',
  "$sid = New-Object Security.Principal.SecurityIdentifier $env:ORBIT_SANDBOX_SCOPE",
  "foreach ($folder in ($env:ORBIT_GRANT -split \"`n\" | Where-Object { $_ })) {",
  '  $acl = Get-Acl -LiteralPath $folder',
  '  $granted = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object {',
  "    $_.IdentityReference -eq $sid -and $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::Modify) -eq [Security.AccessControl.FileSystemRights]::Modify -and" +
    " $_.InheritanceFlags -eq 'ContainerInherit, ObjectInherit' }",
  '  if (-not $granted) {',
  "    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, 'Modify, Synchronize', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))",
  '    Set-Acl -LiteralPath $folder -AclObject $acl',
  '  }',
  '}',
  // A rule that denies comes before the one these get from the task folder. Reading stays possible.
  // Windows also lets a program delete through the right to delete from the folder above, and doesn't hold a restricted
  // token to that. So nobody gets that right here. Anyone who may delete a file itself, as its owner may, still can.
  "$locked = [Security.AccessControl.FileSystemRights]'Write, Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership'",
  "$everyone = New-Object Security.Principal.SecurityIdentifier 'S-1-1-0'",
  "$children = [Security.AccessControl.FileSystemRights]'DeleteSubdirectoriesAndFiles'",
  "foreach ($place in ($env:ORBIT_LOCK -split \"`n\" | Where-Object { $_ })) {",
  '  $acl = Get-Acl -LiteralPath $place',
  '  $held = $acl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]) | Where-Object {',
  "    $_.IdentityReference -eq $sid -and $_.AccessControlType -eq 'Deny' -and ($_.FileSystemRights -band $locked) -eq $locked }",
  '  if (-not $held) {',
  "    $folder = Test-Path -LiteralPath $place -PathType Container",
  "    $inherit = if ($folder) { 'ContainerInherit, ObjectInherit' } else { 'None' }",
  "    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, $locked, $inherit, 'None', 'Deny')))",
  "    if ($folder) { $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone, $children, 'ContainerInherit', 'None', 'Deny'))) }",
  '    Set-Acl -LiteralPath $place -AclObject $acl',
  '    $above = Split-Path -LiteralPath $place',
  '    $acl = Get-Acl -LiteralPath $above',
  "    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone, $children, 'None', 'None', 'Deny')))",
  '    Set-Acl -LiteralPath $above -AclObject $acl',
  '  }',
  '}',
  '} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('\n');

const granted = new Set<string>();

/** Git's folder, or the file a separate copy has in its place, and the folder that steers Orbit. */
const lockedNames = ['.git', '.orbit'];

/** What of these the folder has now, each with a key that changes when it is made anew. */
async function lockedPlaces(folder: string) {
  const found: { place: string; key: string }[] = [];
  for (const name of lockedNames) {
    const place = path.join(folder, name);
    const info = await lstat(place, { bigint: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (info) found.push({ place, key: place.toLowerCase() + ':' + info.dev + ':' + info.ino + ':' + info.birthtimeNs });
  }
  return found;
}

/** Lets sandboxed commands write in these folders by adding one access rule for Orbit's sandbox SID, and locks some places in them again. */
async function grantSandbox(folders: readonly string[], sid: string, locks: readonly { place: string; key: string }[]) {
  if (folders.some(folder => !path.isAbsolute(folder) || /[\r\n\0]/.test(folder))) throw new Error('Choose a local task folder.');
  const key = (folder: string) => sid + ':' + folder.toLowerCase();
  const missing = folders.map(folder => path.resolve(folder)).filter(folder => !granted.has(key(folder)));
  const open = locks.filter(lock => !granted.has(key(lock.key)));
  if (!missing.length && !open.length) return;
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const executable = path.win32.resolve(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(grantScript, 'utf16le').toString('base64');
  await new Promise<void>((done, fail) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: { SystemRoot: root, WINDIR: root, PATH: path.win32.resolve(root, 'System32'), ORBIT_GRANT: missing.join('\n'), ORBIT_LOCK: open.map(lock => lock.place).join('\n'), ORBIT_SANDBOX_SCOPE: sid },
    });
    child.stderr.on('error', () => fail(new Error('Could not read the sandbox status.')));
    child.stderr.resume();
    child.once('error', () => fail(new Error('Windows PowerShell could not start.')));
    child.once('close', code => code === 0 ? done() : fail(new Error('Orbit could not let the sandbox write in the task folder.')));
  });
  for (const folder of missing) granted.add(key(folder));
  for (const lock of open) granted.add(key(lock.key));
}

/** Prints the adapters whose traffic Windows can hold back for one job. */
const limitedScript = "$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
  "Get-NetAdapterBinding -ComponentID ms_pacer -ErrorAction Stop | Where-Object Enabled | ForEach-Object { $_.Name }";

async function limitedAdapters() {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const executable = path.win32.resolve(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise<string[]>(done => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', limitedScript],
      { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
    let text = '';
    child.stdout.setEncoding('utf8').on('error', () => undefined).on('data', (chunk: string) => { text += chunk; });
    child.once('error', () => done([]));
    child.once('close', code => done(code === 0 ? text.split(/\r?\n/).filter(Boolean) : []));
  });
}

const connected = () => Object.entries(networkInterfaces()).filter(([, addresses]) => addresses?.some(address => !address.internal)).map(([name]) => name).sort();
let checked: { names: string; open: string | undefined } | undefined;

/**
 * A connected adapter that Windows can't hold back for one job, or nothing. Some VPN adapters are like that: their
 * traffic goes around the limit, so Orbit can't say the network is off. Checked again when the adapters change.
 */
export async function openAdapter(names = connected(), limited = limitedAdapters): Promise<string | undefined> {
  if (!names.length) return undefined;
  const key = names.join('\n');
  if (checked?.names !== key) {
    const held = await limited();
    const open = names.find(name => !held.includes(name));
    // A failed check counts as open, and is tried again next time.
    if (!held.length) return open;
    checked = { names: key, open };
  }
  return checked.open;
}

/** Holds one temporary folder for each task folder. */
export const sandboxTemp = (dataFolder: string) => path.join(dataFolder, 'sandbox', 'temp');

/** Makes Orbit's sandbox temp folder and lets sandboxed commands write there and in the task folder, except in `.git` and `.orbit`. */
export async function prepareSandbox(dataFolder: string, directory: string, expectedId?: string): Promise<CommandSandbox> {
  const workspace = await Workspace.open(directory, expectedId);
  const sid = workspaceSid(workspace.id);
  // Windows may expose the app data root by its short name. Resolve that
  // trusted root once, then require a direct path for every scratch component.
  await mkdir(dataFolder, { recursive: true });
  const data = await Workspace.open(dataFolder);
  const temp = path.join(sandboxTemp(data.directory), sid);
  await mkdir(path.join(temp, dataName), { recursive: true });
  const scratch = await Workspace.open(temp);
  if (path.relative(temp, scratch.directory)) throw new Error('Choose a local temporary folder.');
  await grantSandbox([temp, workspace.directory], sid, await lockedPlaces(workspace.directory));
  await Workspace.open(directory, workspace.id);
  await Workspace.open(dataFolder, data.id);
  await Workspace.open(temp, scratch.id);
  return { temp, sid };
}

/** Removes what commands left in the temporary folder of a copy that is gone. */
export async function clearSandbox(dataFolder: string, id: string) {
  await rm(path.join(sandboxTemp(dataFolder), workspaceSid(id)), { recursive: true, force: true, maxRetries: 3 });
}
