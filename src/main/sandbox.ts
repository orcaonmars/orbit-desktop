import { spawn } from 'node:child_process';
import { lstat, mkdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { Workspace } from './workspace';
import { checkCopy, linkedCopy } from './git-worktree';

/**
 * Task commands run at Windows' low integrity level. Reads and the network work as usual, but Windows lets a low
 * program write, rename or delete only what is labeled low: the task folder and Pagoda's sandbox temp folder, which
 * Pagoda labels, and the few places Windows keeps for low programs. The user's other files, the registry and other
 * programs can't be changed, moved or deleted by the command or anything it starts, and the project's `.git` and
 * `.orbit` keep the normal label, so they are locked too. Programs in the sandbox start and talk to each other as
 * usual, so test runners such as Vitest and Jest work. With the network off, the command and all its programs share
 * a job that Windows holds to one byte a second, so no connection to another machine can open. Programs on this PC
 * can still talk to each other. No administrator rights or drivers are needed.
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
  /** The owner's variables for this project. They never replace one of Pagoda's. */
  variables?: Record<string, string>;
  /** The folder is a worker's own copy, so package tools keep their downloads with it too. */
  copy?: boolean;
  /** Nothing the command starts can reach another machine. */
  offline?: boolean;
}

/** Caches these tools would otherwise write in the user's profile, which the sandbox doesn't allow. */
const copyCaches = { YARN_CACHE_FOLDER: 'yarn-cache', npm_config_store_dir: 'pnpm-store', UV_CACHE_DIR: 'uv-cache', NUGET_PACKAGES: 'nuget', GRADLE_USER_HOME: 'gradle',
  GOCACHE: 'go-build', GOMODCACHE: 'go-mod', CARGO_HOME: 'cargo' };

/** The launcher, compiled by PowerShell each time. It starts one process at low integrity and returns its exit code. It also labels folders. */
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
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags, uint disableCount, SidAndAttributes[] disable, uint deleteCount, IntPtr delete, uint restrictCount, IntPtr restrict, out IntPtr result);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSid(string sid, out IntPtr result);
  [DllImport("advapi32.dll", SetLastError = true)] static extern int GetLengthSid(IntPtr sid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, ref SidAndAttributes info, int length);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, ref IntPtr info, int length);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr info, int length, out int needed);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorDacl(IntPtr descriptor, out bool present, out IntPtr dacl, out bool defaulted);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertSidToStringSid(IntPtr sid, out string text);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl, int revision, out IntPtr descriptor, IntPtr size);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptor(IntPtr descriptor, int revision, uint info, out string sddl, out int length);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetSecurityDescriptorSacl(IntPtr descriptor, out bool present, out IntPtr sacl, out bool defaulted);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int GetNamedSecurityInfo(string name, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl, out IntPtr descriptor);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern int SetNamedSecurityInfo(string name, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr token, string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo info);
  [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int length; public IntPtr descriptor; public bool inherit; }
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStation(string name, uint flags, uint access, ref SecurityAttributes attributes);
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, uint flags, uint access, ref SecurityAttributes attributes);
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr handle, int kind, StringBuilder text, int length, out int needed);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
  [DllImport("user32.dll")] static extern bool CloseWindowStation(IntPtr station);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref NetRate info, int length);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);

  static Exception Failed(string step) { return new Exception(step + ": " + new Win32Exception().Message); }

  // The logon SID guards the window station and desktop.
  static IntPtr LogonSid(IntPtr token) {
    int needed; GetTokenInformation(token, 2, IntPtr.Zero, 0, out needed);
    IntPtr buffer = Marshal.AllocHGlobal(needed);
    if (!GetTokenInformation(token, 2, buffer, needed, out needed)) throw Failed("Token groups");
    int count = Marshal.ReadInt32(buffer), size = Marshal.SizeOf(typeof(SidAndAttributes));
    for (int i = 0; i < count; i++) {
      var group = (SidAndAttributes)Marshal.PtrToStructure(new IntPtr(buffer.ToInt64() + IntPtr.Size + i * size), typeof(SidAndAttributes));
      if ((group.Attributes & 0xC0000000) == 0xC0000000) return group.Sid;
    }
    return IntPtr.Zero;
  }

  // JobObjectNetRateControlInformation. A limit of 0 would mean none, so 1 byte a second is the least there is.
  static IntPtr OfflineJob() {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw Failed("Network limit");
    var rate = new NetRate(); rate.most = 1; rate.flags = 0x1 | 0x2; // ENABLE | MAX_BANDWIDTH
    if (!SetInformationJobObject(job, 32, ref rate, Marshal.SizeOf(rate))) throw Failed("Network limit");
    return job;
  }

  // SE_FILE_OBJECT and LABEL_SECURITY_INFORMATION. Windows uses the first label, and one set here comes before an inherited one.
  const int File = 1; const uint LabelInfo = 0x10;

  /** Gives a file or folder this mandatory label ACE, unless it has it already. Windows passes it on to what is inside. */
  public static bool Label(string path, string ace) {
    IntPtr descriptor, wanted, sacl; bool present, defaulted; string now; int length;
    int error = GetNamedSecurityInfo(path, File, LabelInfo, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out descriptor);
    if (error != 0) throw new Win32Exception(error);
    bool read = ConvertSecurityDescriptorToStringSecurityDescriptor(descriptor, 1, LabelInfo, out now, out length);
    LocalFree(descriptor);
    if (read && now != null && now.Contains(ace)) return false;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptor("S:" + ace, 1, out wanted, IntPtr.Zero)) throw Failed("Label");
    GetSecurityDescriptorSacl(wanted, out present, out sacl, out defaulted);
    error = SetNamedSecurityInfo(path, File, LabelInfo, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, sacl);
    LocalFree(wanted);
    if (error != 0) throw new Win32Exception(error);
    return true;
  }

  // A window station and desktop of the command's own, which a low program may use. The user's own desktop may not let it,
  // and then Windows can't start it. Windows the command opens stay out of sight there, and it can't reach the user's.
  static string OwnDesktop(out IntPtr station, out IntPtr desktop) {
    IntPtr descriptor;
    string sddl = "D:(A;;GA;;;SY)(A;;GA;;;" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value + ")S:(ML;;NW;;;LW)";
    if (!ConvertStringSecurityDescriptorToSecurityDescriptor(sddl, 1, out descriptor, IntPtr.Zero)) throw Failed("Desktop");
    var attributes = new SecurityAttributes { length = Marshal.SizeOf(typeof(SecurityAttributes)), descriptor = descriptor };
    // WINSTA_ALL_ACCESS. Only an administrator may choose the name. Without one, Windows names it after the sign-in, and
    // commands that run at the same time share it. So the desktop has a name of its own.
    station = CreateWindowStation(null, 0, 0x37F, ref attributes);
    if (station == IntPtr.Zero) { var error = Failed("Window station"); LocalFree(descriptor); throw error; }
    var name = new StringBuilder(256); int needed;
    // UOI_NAME
    if (!GetUserObjectInformation(station, 2, name, name.Capacity * 2, out needed)) { var error = Failed("Window station"); CloseWindowStation(station); LocalFree(descriptor); throw error; }
    string title = "OrbitSandbox-" + Guid.NewGuid().ToString("N");
    IntPtr own = GetProcessWindowStation();
    if (!SetProcessWindowStation(station)) { var error = Failed("Window station"); CloseWindowStation(station); LocalFree(descriptor); throw error; }
    // GENERIC_ALL
    desktop = CreateDesktop(title, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, ref attributes);
    var failed = desktop == IntPtr.Zero ? Failed("Desktop") : null;
    SetProcessWindowStation(own);
    LocalFree(descriptor);
    if (failed != null) { CloseWindowStation(station); throw failed; }
    return name + "\\" + title;
  }

  public static int Run(string application, string commandLine, string directory, bool offline) {
    IntPtr token, low, administrators, level;
    // TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT
    if (!OpenProcessToken(GetCurrentProcess(), 0x0001 | 0x0002 | 0x0008 | 0x0080, out token)) throw Failed("Open token");
    // Administrators only ever denies, even when Pagoda itself runs elevated.
    if (!ConvertStringSidToSid("S-1-5-32-544", out administrators)) throw Failed("SID");
    var disable = new SidAndAttributes[] { new SidAndAttributes { Sid = administrators } };
    // DISABLE_MAX_PRIVILEGE
    if (!CreateRestrictedToken(token, 0x1, 1, disable, 0, IntPtr.Zero, 0, IntPtr.Zero, out low)) throw Failed("Restrict token");
    if (!ConvertStringSidToSid("S-1-16-4096", out level)) throw Failed("SID");
    // TokenIntegrityLevel with SE_GROUP_INTEGRITY. What the process makes is labeled low too, so its own programs can use it.
    var label = new SidAndAttributes { Sid = level, Attributes = 0x20 };
    if (!SetTokenInformation(low, 25, ref label, Marshal.SizeOf(label) + GetLengthSid(level))) throw Failed("Low integrity");
    // When Pagoda runs elevated, what a process makes belongs to Administrators, which only denies here. Then Windows
    // can't give the command a console. So the user owns it, and the user, the session and the system may use it.
    var user = System.Security.Principal.WindowsIdentity.GetCurrent().User;
    byte[] userSid = new byte[user.BinaryLength]; user.GetBinaryForm(userSid, 0);
    IntPtr owner = Marshal.AllocHGlobal(userSid.Length); Marshal.Copy(userSid, 0, owner, userSid.Length);
    if (!SetTokenInformation(low, 4, ref owner, IntPtr.Size)) throw Failed("Owner");
    string session = null; IntPtr logon = LogonSid(token);
    if (logon != IntPtr.Zero) ConvertSidToStringSid(logon, out session);
    IntPtr descriptor, dacl; bool present, defaulted;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptor("D:(A;;GA;;;SY)(A;;GA;;;" + user.Value + ")" + (session != null ? "(A;;GA;;;" + session + ")" : ""), 1, out descriptor, IntPtr.Zero)) throw Failed("Default access");
    GetSecurityDescriptorDacl(descriptor, out present, out dacl, out defaulted);
    if (!SetTokenInformation(low, 6, ref dacl, IntPtr.Size)) throw Failed("Default access");
    IntPtr station, desktop;
    var startup = new StartupInfo();
    startup.cb = Marshal.SizeOf(startup);
    startup.desktop = OwnDesktop(out station, out desktop);
    startup.flags = 0x100 | 0x1; // STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW
    startup.stdin = GetStdHandle(-10); startup.stdout = GetStdHandle(-11); startup.stderr = GetStdHandle(-12);
    ProcessInfo info;
    IntPtr job = offline ? OfflineJob() : IntPtr.Zero;
    // CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED: the limit is in place before the first instruction.
    if (!CreateProcessAsUser(low, application, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, true, 0x08000000 | 0x400 | 0x4, IntPtr.Zero, directory, ref startup, out info)) throw Failed("Start");
    if (offline && !AssignProcessToJobObject(job, info.process)) { var error = Failed("Network limit"); TerminateProcess(info.process, 1); throw error; }
    if (ResumeThread(info.thread) == 0xFFFFFFFF) { var error = Failed("Start"); TerminateProcess(info.process, 1); throw error; }
    WaitForSingleObject(info.process, 0xFFFFFFFF);
    uint code; GetExitCodeProcess(info.process, out code);
    CloseHandle(info.thread); CloseHandle(info.process); CloseHandle(low); CloseHandle(token);
    CloseDesktop(desktop); CloseWindowStation(station);
    // The limit stays on programs the command left running.
    if (offline) CloseHandle(job);
    return (int)code;
  }
}`;

/** A normal PowerShell that reads what to start from the environment, removes it, and starts it at low integrity. */
function launcher(scope: string, read: string[], application: string, commandLine: string, offline = false) {
  if (!/^S-1-5-21-(?:\d{1,10}-){3}3389$/.test(scope)) throw new Error('Choose a verified workspace.');
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    '  Add-Type -TypeDefinition $env:ORBIT_SANDBOX_SOURCE',
    ...read.map(line => '  ' + line),
    '  $code = [OrbitSandbox]::Run(' + application + ', ' + commandLine + ', (Get-Location).ProviderPath, $' + offline + ')',
    '} catch {',
    "  [Console]::Error.WriteLine('Pagoda could not start the command sandbox: ' + $_.Exception.Message)",
    '  exit 1',
    '}',
    'exit $code',
  ].join('\n');
}

/** Runs in a normal PowerShell. It starts the real command, passed in ORBIT_SANDBOX_COMMAND, at low integrity. */
export function launcherScript(scope: string, offline = false) {
  return launcher(scope, [
    '$inner = $env:ORBIT_SANDBOX_COMMAND',
    'Remove-Item Env:ORBIT_SANDBOX_SOURCE, Env:ORBIT_SANDBOX_COMMAND',
    "$ps = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'",
  ], '$ps', "'\"' + $ps + '\" -NoLogo -NoProfile -NonInteractive -EncodedCommand ' + $inner", offline);
}

/**
 * Runs in a normal PowerShell. It starts one program, ORBIT_SANDBOX_PROGRAM with the full command line in
 * ORBIT_SANDBOX_LINE, at low integrity. Its standard input and output are the launcher's.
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

function scratchEnvironment(base: Record<string, string>, sandbox: CommandSandbox) {
  return { ...base, ...sandbox.variables, TEMP: sandbox.temp, TMP: sandbox.temp, npm_config_cache: path.join(sandbox.temp, 'npm-cache'),
    PIP_CACHE_DIR: path.join(sandbox.temp, 'pip-cache'),
    ...(sandbox.copy ? Object.fromEntries(Object.entries(copyCaches).map(([name, folder]) => [name, path.join(sandbox.temp, folder)])) : {}),
    ORBIT_DATA: path.join(sandbox.temp, dataName),
    ...(sandbox.offline ? offlineProxy : {}),
    ...(sandbox.port ? { PORT: String(sandbox.port) } : {}), ORBIT_SANDBOX_SOURCE: launcherSource };
}

/** Environment for a sandboxed command: temp files and the npm and pip caches go to Pagoda's sandbox folder. */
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
  'Add-Type -TypeDefinition $env:ORBIT_SANDBOX_SOURCE',
  // Low, passed on to files and folders, and nothing of a higher level may be written by a low program.
  "foreach ($folder in ($env:ORBIT_GRANT -split \"`n\" | Where-Object { $_ })) { [void][OrbitSandbox]::Label($folder, '(ML;OICI;NW;;;LW)') }",
  // Back to the normal level, ahead of the low label they get from the task folder, so a low program can't change, move or delete them.
  // Windows also lets a program delete through the right to delete from the folder above. So nobody gets that right
  // here. Anyone who may delete a file itself, as its owner may, still can.
  "$everyone = New-Object Security.Principal.SecurityIdentifier 'S-1-1-0'",
  "$children = [Security.AccessControl.FileSystemRights]'DeleteSubdirectoriesAndFiles'",
  "foreach ($place in ($env:ORBIT_LOCK -split \"`n\" | Where-Object { $_ })) {",
  "  $folder = Test-Path -LiteralPath $place -PathType Container",
  "  $level = if ($folder) { '(ML;OICI;NW;;;ME)' } else { '(ML;;NW;;;ME)' }",
  '  if ([OrbitSandbox]::Label($place, $level)) {',
  '    $acl = Get-Acl -LiteralPath $place',
  "    if ($folder) { $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone, $children, 'ContainerInherit', 'None', 'Deny'))); Set-Acl -LiteralPath $place -AclObject $acl }",
  '    $above = Split-Path -LiteralPath $place',
  '    $acl = Get-Acl -LiteralPath $above',
  "    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone, $children, 'None', 'None', 'Deny')))",
  '    Set-Acl -LiteralPath $above -AclObject $acl',
  '  }',
  '}',
  '} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('\n');

const granted = new Set<string>();

/** Git's folder, or the file a separate copy has in its place, and the folder that steers Pagoda. */
const lockedNames = ['.git', '.orbit'];
/** Folders of other tools that Pagoda reads skills from. It reads nothing through a link, so a link needs no lock. */
const lockedSkillFolders = ['.claude', '.agents'];

/** What of these the folder has now, each with a key that changes when it is made anew. */
async function lockedPlaces(folder: string) {
  const found: { place: string; key: string }[] = [];
  const places = new Set(lockedNames.map(name => path.join(folder, name)));
  const skills = new Set(lockedSkillFolders.map(name => path.join(folder, name)));
  const copy = await linkedCopy(folder, true);
  if (copy) {
    await checkCopy(copy.root);
    // A subfolder task can reach both the marker above it and the shared administration directory.
    for (const place of [copy.marker, copy.common, path.dirname(copy.admin), copy.admin]) places.add(place);
  }
  for (const place of [...places, ...skills]) {
    const info = await lstat(place, { bigint: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (info?.isSymbolicLink() && skills.has(place)) continue;
    if (info?.isSymbolicLink()) throw new Error('Choose a project with local Git and Pagoda settings.');
    if (info) found.push({ place, key: place.toLowerCase() + ':' + info.dev + ':' + info.ino + ':' + info.birthtimeNs });
  }
  return found;
}

/** Lets sandboxed commands write in these folders by labeling them low, and locks some places in them again. */
async function grantSandbox(folders: readonly string[], sid: string, temp: string, locks: readonly { place: string; key: string }[]) {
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
      // PowerShell compiles the labeler in TEMP.
      env: { SystemRoot: root, WINDIR: root, PATH: path.win32.resolve(root, 'System32'), TEMP: temp, TMP: temp, ORBIT_SANDBOX_SOURCE: launcherSource,
        ORBIT_GRANT: missing.join('\n'), ORBIT_LOCK: open.map(lock => lock.place).join('\n') },
    });
    let reason = '';
    child.stderr.setEncoding('utf8').on('error', () => fail(new Error('Could not read the sandbox status.'))).on('data', (text: string) => { reason = (reason + text).slice(-500); });
    child.once('error', () => fail(new Error('Windows PowerShell could not start.')));
    child.once('close', code => code === 0 ? done() : fail(new Error('Pagoda could not let the sandbox write in the task folder.' + (reason.trim() ? ' Windows said: ' + reason.trim() : ''))));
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
 * traffic goes around the limit, so Pagoda can't say the network is off. Checked again when the adapters change.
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

/** Folders whose own files and settings a command must never be able to change, from the environment. */
export interface SystemPlaces { home?: string; appData?: string; localAppData?: string; programData?: string; systemRoot?: string; programFiles: string[] }

export async function systemPlaces(env = process.env): Promise<SystemPlaces> {
  const real = async (value: string | undefined) => value && path.win32.isAbsolute(value) ? realpath(value).catch(() => value) : undefined;
  const [home, appData, localAppData, programData, systemRoot, ...programFiles] = await Promise.all([env.USERPROFILE, env.APPDATA, env.LOCALAPPDATA, env.ProgramData,
    env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].map(real));
  return { home, appData, localAppData, programData, systemRoot, programFiles: programFiles.filter((place): place is string => Boolean(place)) };
}

/**
 * Why commands can't be let loose in this folder, or nothing. Pagoda labels the folder and everything in it for the sandbox,
 * so a whole drive, the user's folder, a folder above one of those, Windows, the programs' folders or the Start menu
 * would open them to every program at that level.
 */
export function sandboxFolderProblem(directory: string, places: SystemPlaces): string | undefined {
  const plain = (value: string) => path.win32.normalize(value).replace(/[\\/]+$/, '').toLowerCase();
  const folder = plain(directory);
  const inside = (outer: string, inner: string) => inner === outer || inner.startsWith(outer + '\\');
  const holds = [places.home, places.appData, places.localAppData, places.programData, places.systemRoot, ...places.programFiles].filter((place): place is string => Boolean(place)).map(plain);
  const closed = [places.systemRoot, ...places.programFiles, places.appData && path.win32.join(places.appData, 'Microsoft')].filter((place): place is string => Boolean(place)).map(plain);
  const root = plain(path.win32.parse(path.win32.normalize(directory)).root);
  if (folder.split('\\').includes('.git')) return 'Choose the project folder outside Git’s own files.';
  if (folder === root || holds.some(place => inside(folder, place)) || closed.some(place => inside(place, folder))) {
    return 'Pagoda runs commands only in a project’s own folder, not in a whole drive, your user folder or a Windows folder. Open the project’s folder instead.';
  }
}

/** Commands start through Windows PowerShell, in a sandbox that only Windows has. */
export const commandsRunOn = (platform: NodeJS.Platform = process.platform) => platform === 'win32';
export const noCommandsHere = 'Commands run only on Windows for now. Use your own terminal instead.';

/** Makes Pagoda's sandbox temp folder and lets sandboxed commands write there and in the task folder, except in `.git` and `.orbit`. */
export async function prepareSandbox(dataFolder: string, directory: string, expectedId?: string): Promise<CommandSandbox> {
  if (!commandsRunOn()) throw new Error(noCommandsHere);
  const workspace = await Workspace.open(directory, expectedId);
  const problem = sandboxFolderProblem(workspace.directory, await systemPlaces());
  if (problem) throw new Error(problem);
  const sid = workspaceSid(workspace.id);
  // Windows may expose the app data root by its short name. Resolve that
  // trusted root once, then require a direct path for every scratch component.
  await mkdir(dataFolder, { recursive: true });
  const data = await Workspace.open(dataFolder);
  const temp = path.join(sandboxTemp(data.directory), sid);
  await mkdir(path.join(temp, dataName), { recursive: true });
  const scratch = await Workspace.open(temp);
  if (path.relative(temp, scratch.directory)) throw new Error('Choose a local temporary folder.');
  await grantSandbox([temp, workspace.directory], sid, temp, await lockedPlaces(workspace.directory));
  await Workspace.open(directory, workspace.id);
  await Workspace.open(dataFolder, data.id);
  await Workspace.open(temp, scratch.id);
  return { temp, sid };
}

/** Removes what commands left in the temporary folder of a copy that is gone. */
export async function clearSandbox(dataFolder: string, id: string) {
  await rm(path.join(sandboxTemp(dataFolder), workspaceSid(id)), { recursive: true, force: true, maxRetries: 3 });
}
