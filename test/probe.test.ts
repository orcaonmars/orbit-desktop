import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'vitest';

const source = String.raw`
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
    string name = "OrbitSandbox-" + Guid.NewGuid().ToString("N");
    // WINSTA_ALL_ACCESS
    station = CreateWindowStation(name, 0, 0x37F, ref attributes);
    if (station == IntPtr.Zero) { var error = Failed("Window station"); LocalFree(descriptor); throw error; }
    IntPtr own = GetProcessWindowStation();
    if (!SetProcessWindowStation(station)) { var error = Failed("Window station"); CloseWindowStation(station); LocalFree(descriptor); throw error; }
    // GENERIC_ALL
    desktop = CreateDesktop("Default", IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, ref attributes);
    var failed = desktop == IntPtr.Zero ? Failed("Desktop") : null;
    SetProcessWindowStation(own);
    LocalFree(descriptor);
    if (failed != null) { CloseWindowStation(station); throw failed; }
    return name + "\\Default";
  }

  public static int Run(string application, string commandLine, string directory, bool offline) { return Run2(application, commandLine, directory, true, true, 0x08000000u, false); }
  public static int Run2(string application, string commandLine, string directory, bool lowLevel, bool ownDesk, uint creation, bool offline) {
    IntPtr token, low, administrators, level;
    // TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT
    if (!OpenProcessToken(GetCurrentProcess(), 0x0001 | 0x0002 | 0x0008 | 0x0080, out token)) throw Failed("Open token");
    // Administrators only ever denies, even when Orbit itself runs elevated.
    if (!ConvertStringSidToSid("S-1-5-32-544", out administrators)) throw Failed("SID");
    var disable = new SidAndAttributes[] { new SidAndAttributes { Sid = administrators } };
    // DISABLE_MAX_PRIVILEGE
    if (!CreateRestrictedToken(token, 0x1, 1, disable, 0, IntPtr.Zero, 0, IntPtr.Zero, out low)) throw Failed("Restrict token");
    if (!ConvertStringSidToSid("S-1-16-4096", out level)) throw Failed("SID");
    // TokenIntegrityLevel with SE_GROUP_INTEGRITY. What the process makes is labeled low too, so its own programs can use it.
    var label = new SidAndAttributes { Sid = level, Attributes = 0x20 };
    if (lowLevel && !SetTokenInformation(low, 25, ref label, Marshal.SizeOf(label) + GetLengthSid(level))) throw Failed("Low integrity");
    // When Orbit runs elevated, what a process makes belongs to Administrators, which only denies here. Then Windows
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
    IntPtr station = IntPtr.Zero, desktop = IntPtr.Zero;
    var startup = new StartupInfo();
    startup.cb = Marshal.SizeOf(startup);
    if (ownDesk) startup.desktop = OwnDesktop(out station, out desktop);
    startup.flags = 0x100 | 0x1; // STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW
    startup.stdin = GetStdHandle(-10); startup.stdout = GetStdHandle(-11); startup.stderr = GetStdHandle(-12);
    ProcessInfo info;
    IntPtr job = offline ? OfflineJob() : IntPtr.Zero;
    // CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED: the limit is in place before the first instruction.
    if (!CreateProcessAsUser(low, application, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, true, creation | 0x400 | 0x4, IntPtr.Zero, directory, ref startup, out info)) throw Failed("Start");
    if (offline && !AssignProcessToJobObject(job, info.process)) { var error = Failed("Network limit"); TerminateProcess(info.process, 1); throw error; }
    if (ResumeThread(info.thread) == 0xFFFFFFFF) { var error = Failed("Start"); TerminateProcess(info.process, 1); throw error; }
    WaitForSingleObject(info.process, 0xFFFFFFFF);
    uint code; GetExitCodeProcess(info.process, out code);
    CloseHandle(info.thread); CloseHandle(info.process); CloseHandle(low); CloseHandle(token);
    if (ownDesk) { CloseDesktop(desktop); CloseWindowStation(station); }
    // The limit stays on programs the command left running.
    if (offline) CloseHandle(job);
    return (int)code;
  }
}`;

describe.runIf(process.platform === 'win32')('probe', () => {
  it('tries variants', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'probe-'));
    const variants: string[] = [];
    const sys = process.env.SystemRoot + '\\System32\\';
    const programs: [string, string][] = [[sys + 'cmd.exe', 'cmd /c exit 3'], [sys + 'whoami.exe', 'whoami'], [process.execPath, 'node -v']];
    for (const [low, desk, flags] of [[true, false, '0x08000000'], [true, true, '0x08000000'], [false, false, '0x08000000']] as const)
      for (const [app, line] of programs) variants.push("try { $c = [OrbitSandbox]::Run2('" + app + "', '" + line + "', '" + dir + "', $" + low + ", $" + desk + ", " + flags + ", $false); 'RESULT low=" + low + " desk=" + desk + " " + path.basename(app) + " code=' + $c } catch { 'RESULT low=" + low + " desk=" + desk + " " + path.basename(app) + " error ' + $_.Exception.Message }");
    const script = path.join(dir, 'p.ps1');
    writeFileSync(script, ['Add-Type -TypeDefinition $env:SRC', ...variants].join('\n'));
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { env: { ...process.env, SRC: source }, encoding: 'utf8', timeout: 100_000 });
    console.log('PROBE\n' + result.stdout + '\n' + result.stderr);
  }, 120_000);
});
