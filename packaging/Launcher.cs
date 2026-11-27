using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class OrbitLauncher
{
    private const string Marker = ".orbit-install";
    private const string MarkerValue = "Orbit Desktop";
    private const string AppFile = "Orbit.exe";
    private const string Uninstaller = "Uninstall.exe";
    private const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbit";

    [STAThread]
    private static int Main(string[] args)
    {
        bool isTest = args.Length >= 2 && args[0] == "--package-test";
        Locations locations = null;
        try
        {
            locations = isTest ? Locations.ForFixture(args[1]) : Locations.ForUser();
#if UNINSTALL
            if (args.Contains("--finish-uninstall"))
            {
                var processId = Int32.Parse(args[args.Length - 1], CultureInfo.InvariantCulture);
                var worker = Assembly.GetExecutingAssembly().Location;
                var parent = Path.GetDirectoryName(worker);
                if (!SamePath(Path.GetDirectoryName(parent), locations.WorkerRoot) ||
                    !Path.GetFileName(parent).StartsWith("Orbit-uninstall-", StringComparison.Ordinal) ||
                    !SamePath(worker, Path.Combine(parent, Uninstaller))) return 2;
                try
                {
                    Process initiatingProcess;
                    try { initiatingProcess = Process.GetProcessById(processId); }
                    catch (ArgumentException) { initiatingProcess = null; }
                    using (initiatingProcess)
                        if (initiatingProcess != null && !initiatingProcess.WaitForExit(12000)) return 2;
                    Uninstall(locations, args.Contains("--remove-data"));
                    return 0;
                }
                finally { ScheduleWorkerCleanup(worker); }
            }
            return StartUninstall(locations, args.Contains("--remove-data"));
#else
            if (args.Contains("--verify-package"))
            {
                using (var stream = Resource("OrbitPayload"))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    var names = archive.Entries.Select(entry => entry.FullName.Replace('\\', '/')).ToList();
                    return names.Contains(AppFile) && names.Contains("resources/app/dist/main/index.cjs") ? 0 : 2;
                }
            }
#if SETUP
            return Install(locations);
#else
            return LaunchPortable(locations, args);
#endif
#endif
        }
        catch (Exception error)
        {
            if (!isTest)
                MessageBox.Show("Orbit could not finish. Close any Orbit windows and check that the installation belongs to this Windows account.",
                    "Orbit", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else if (locations != null)
                File.WriteAllText(Path.Combine(locations.Fixture, "package-error.txt"), error.GetType().Name + ": " + error.Message);
            return 1;
        }
    }

    private sealed class Locations
    {
        internal string Programs;
        internal string Menu;
        internal string Data;
        internal string Cache;
        internal string WorkerRoot;
        internal string Fixture;
        internal string InstallDirectory { get { return Path.Combine(Programs, "Orbit"); } }

        internal static Locations ForUser()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return new Locations {
                Programs = Path.Combine(local, "Programs"),
                Menu = Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Orbit"),
                Cache = Path.Combine(local, "Orbit", "portable"),
                WorkerRoot = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar),
            };
        }

        internal static Locations ForFixture(string path)
        {
            string root = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
            string name = Path.GetFileName(root);
            const string prefix = "package-smoke-";
            Guid id;
            if (!name.StartsWith(prefix, StringComparison.Ordinal) ||
                !Guid.TryParseExact(name.Substring(prefix.Length), "N", out id) ||
                !HasMarker(root, ".orbit-fixture", "Orbit package test fixture"))
                throw new IOException("Invalid package fixture.");
            return new Locations {
                Fixture = root,
                Programs = Path.Combine(root, "Programs"),
                Menu = Path.Combine(root, "Start Menu"),
                Data = Path.Combine(root, "user-data"),
                Cache = Path.Combine(root, "cache"),
                WorkerRoot = root,
            };
        }
    }

    private static Stream Resource(string name)
    {
        var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (stream == null) throw new IOException("Missing package resource.");
        return stream;
    }

    private static void Unpack(string directory)
    {
        var root = Path.GetFullPath(directory) + Path.DirectorySeparatorChar;
        using (var stream = Resource("OrbitPayload"))
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                var destination = Path.GetFullPath(Path.Combine(directory, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new IOException("Invalid package entry.");
                if (String.IsNullOrEmpty(entry.Name)) { Directory.CreateDirectory(destination); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using (var content = entry.Open())
                using (var file = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    content.CopyTo(file);
            }
        }
    }

    private static string Quote(string value)
    {
        var result = new StringBuilder("\"");
        var slashCount = 0;
        foreach (var character in value)
        {
            if (character == '\\') { slashCount++; continue; }
            result.Append('\\', character == '"' ? slashCount * 2 + 1 : slashCount);
            result.Append(character);
            slashCount = 0;
        }
        result.Append('\\', slashCount * 2).Append('"');
        return result.ToString();
    }

    private static bool SamePath(string left, string right)
    {
        return !String.IsNullOrWhiteSpace(left) && !String.IsNullOrWhiteSpace(right) &&
            String.Equals(Path.GetFullPath(left), Path.GetFullPath(right), StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPlainPath(string path)
    {
        for (string current = path; !String.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
        {
            if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return false;
        }
        return true;
    }

    private static void MakeDirectory(string path)
    {
        string existing = path;
        while (!Directory.Exists(existing)) existing = Path.GetDirectoryName(existing);
        if (!IsPlainPath(existing)) throw new IOException("Invalid package directory.");
        Directory.CreateDirectory(path);
    }

    private static bool HasMarker(string directory, string marker, string value)
    {
        string file = Path.Combine(directory, marker);
        return File.Exists(file) && IsPlainPath(file) && new FileInfo(file).Length <= 256 && File.ReadAllText(file) == value;
    }

    private static void MoveDirectory(string source, string target)
    {
        // Windows can briefly hold files for scanning immediately after extraction. Retry only
        // transient permission or sharing failures, keeping both paths fixed throughout.
        for (int attempt = 0; ; attempt++)
        {
            try { Directory.Move(source, target); return; }
            catch (IOException error)
            {
                int code = error.HResult & 0xffff;
                if (attempt == 6 || (code != 5 && code != 32 && code != 33)) throw;
            }
            catch (UnauthorizedAccessException) { if (attempt == 6) throw; }
            Thread.Sleep(100 * (attempt + 1));
        }
    }

    private static string Version()
    {
        return Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    }

    private static int LaunchPortable(Locations locations, string[] args)
    {
        string hash;
        using (var payload = Resource("OrbitPayload"))
        using (var sha = SHA256.Create())
            hash = BitConverter.ToString(sha.ComputeHash(payload)).Replace("-", "").ToLowerInvariant();
        string cacheDirectory = Path.Combine(locations.Cache, Version() + "-" + hash.Substring(0, 16));
        string cacheMarker = "Orbit Desktop portable\n" + Version() + "\n" + hash;
        MakeDirectory(locations.Cache);
        if (!Directory.Exists(cacheDirectory))
        {
            var stage = Path.Combine(locations.Cache, "Orbit-stage-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            try
            {
                Unpack(stage);
                File.WriteAllText(Path.Combine(stage, Marker), cacheMarker);
                try { MoveDirectory(stage, cacheDirectory); }
                catch (IOException) { if (!HasMarker(cacheDirectory, Marker, cacheMarker)) throw; }
            }
            finally { CleanStage(stage, locations.Cache, "Orbit-stage-"); }
        }
        string app = Path.Combine(cacheDirectory, AppFile);
        string entry = Path.Combine(cacheDirectory, @"resources\app\dist\main\index.cjs");
        if (!HasMarker(cacheDirectory, Marker, cacheMarker) || !IsPlainPath(app) || !IsPlainPath(entry))
            throw new IOException("Invalid Orbit portable cache.");
        var profile = locations.Fixture != null ? "--user-data-dir=" + locations.Data :
            args.FirstOrDefault(arg => arg.StartsWith("--user-data-dir=", StringComparison.Ordinal));
        var settings = new ProcessStartInfo(app, profile == null ? "" : Quote(profile));
        settings.WorkingDirectory = cacheDirectory;
        settings.UseShellExecute = false;
        settings.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        settings.EnvironmentVariables.Remove("NODE_OPTIONS");
        using (var child = Process.Start(settings))
        {
            child.WaitForExit();
            return child.ExitCode;
        }
    }

    private static int Install(Locations locations)
    {
        string destination = locations.InstallDirectory;
        if (locations.Fixture == null &&
            MessageBox.Show("Install Orbit for this Windows account?\n\n" + destination, "Orbit Setup",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            return 0;

        if (Directory.Exists(destination) && !HasMarker(destination, Marker, MarkerValue))
            throw new IOException("The destination is not an Orbit installation.");
        MakeDirectory(locations.Programs);
        MakeDirectory(locations.Menu);

        string nonce = Guid.NewGuid().ToString("N");
        string staging = Path.Combine(locations.Programs, "Orbit-staging-" + nonce);
        string previous = Path.Combine(locations.Programs, "Orbit-previous-" + nonce);
        Directory.CreateDirectory(staging);
        try
        {
            Unpack(staging);
            using (var helper = Resource("OrbitUninstaller"))
            using (var target = File.Open(Path.Combine(staging, Uninstaller), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                helper.CopyTo(target);
            File.WriteAllText(Path.Combine(staging, Marker), MarkerValue);
            if (Directory.Exists(destination)) MoveDirectory(destination, previous);
            try { MoveDirectory(staging, destination); }
            catch
            {
                if (Directory.Exists(previous) && !Directory.Exists(destination)) MoveDirectory(previous, destination);
                throw;
            }
        }
        finally { CleanStage(staging, locations.Programs, "Orbit-staging-"); }
        CleanStage(previous, locations.Programs, "Orbit-previous-");

        SetShortcut(locations, "Orbit.lnk", AppFile, true);
        SetShortcut(locations, "Uninstall Orbit.lnk", Uninstaller, true);
        SetRegistry(locations, true);
        if (locations.Fixture == null)
            MessageBox.Show("Orbit was installed for this Windows account.", "Orbit Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }

    private static string AppIconPath(Locations locations)
    {
        return Path.Combine(locations.InstallDirectory, "resources", "app", "dist", "ui", "orbit.ico");
    }

    private static void SetShortcut(Locations locations, string name, string executable, bool install)
    {
        string shortcut = Path.Combine(locations.Menu, name);
        string target = Path.Combine(locations.InstallDirectory, executable);
        bool exists = File.Exists(shortcut);
        if (exists && !IsPlainPath(shortcut)) return;
        if (!install && !exists) return;
        var type = Type.GetTypeFromProgID("WScript.Shell");
        dynamic shell = Activator.CreateInstance(type);
        dynamic link = shell.CreateShortcut(shortcut);
        if (exists && !SamePath(link.TargetPath as string, target)) return;
        if (install)
        {
            link.TargetPath = target;
            link.WorkingDirectory = locations.InstallDirectory;
            link.IconLocation = (executable == AppFile ? AppIconPath(locations) : target) + ",0";
            link.Save();
        }
        else File.Delete(shortcut);
    }

    private static void SetRegistry(Locations locations, bool install)
    {
        var command = Quote(Path.Combine(locations.InstallDirectory, Uninstaller));
        if (locations.Fixture != null)
        {
            string file = Path.Combine(locations.Fixture, "uninstall-entry.txt");
            if (install) File.WriteAllLines(file, new[] { "Orbit Desktop", locations.InstallDirectory, command, Version() });
            else if (File.Exists(file) && IsPlainPath(file) && File.ReadAllLines(file).Contains(command)) File.Delete(file);
            return;
        }

        using (var existing = Registry.CurrentUser.OpenSubKey(RegistryPath))
        {
            if (existing != null && !SamePath(existing.GetValue("InstallLocation") as string, locations.InstallDirectory))
                throw new IOException("Another app owns the Orbit registry entry.");
        }
        if (!install)
        {
            Registry.CurrentUser.DeleteSubKey(RegistryPath, false);
            return;
        }
        using (var entry = Registry.CurrentUser.CreateSubKey(RegistryPath))
        {
            entry.SetValue("DisplayName", "Orbit Desktop");
            entry.SetValue("InstallLocation", locations.InstallDirectory);
            entry.SetValue("UninstallString", command);
            entry.SetValue("DisplayIcon", AppIconPath(locations));
            entry.SetValue("Publisher", "Orbit contributors");
            entry.SetValue("DisplayVersion", Version());
            entry.SetValue("NoModify", 1, RegistryValueKind.DWord);
            entry.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    private static int StartUninstall(Locations locations, bool removeFixtureData)
    {
        string destination = locations.InstallDirectory;
        string source = Assembly.GetExecutingAssembly().Location;
        if (!SamePath(source, Path.Combine(destination, Uninstaller)) || !HasMarker(destination, Marker, MarkerValue))
            throw new IOException("This is not an Orbit installation.");
        bool removeData = removeFixtureData && locations.Fixture != null;
        if (locations.Fixture == null)
        {
            if (MessageBox.Show("Remove Orbit Desktop from this Windows account?", "Uninstall Orbit",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            if (Directory.Exists(locations.Data))
                removeData = MessageBox.Show("Also delete Orbit Desktop’s chats, settings, and saved connections?\n\nChoose No to keep your data.",
                    "Uninstall Orbit", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        }

        string stage = Path.Combine(locations.WorkerRoot, "Orbit-uninstall-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            string worker = Path.Combine(stage, Uninstaller);
            File.Copy(source, worker);
            string test = locations.Fixture == null ? "" : "--package-test " + Quote(locations.Fixture) + " ";
            string args = test + (removeData ? "--remove-data " : "") + "--finish-uninstall " +
                Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
            using (Process.Start(new ProcessStartInfo(worker, args) { WorkingDirectory = stage, UseShellExecute = false })) { }
        }
        catch
        {
            CleanStage(stage, locations.WorkerRoot, "Orbit-uninstall-");
            throw;
        }
        return 0;
    }

    private static void Uninstall(Locations locations, bool removeData)
    {
        string destination = locations.InstallDirectory;
        if (!HasMarker(destination, Marker, MarkerValue)) throw new IOException("This is not an Orbit installation.");
        if (removeData && Directory.Exists(locations.Data) && !IsPlainPath(locations.Data))
            throw new IOException("Invalid Orbit data folder.");
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppFile)))
        {
            using (process)
            {
                string executable;
                try { executable = process.MainModule.FileName; }
                catch (System.ComponentModel.Win32Exception) { continue; }
                catch (InvalidOperationException) { continue; }
                if (SamePath(executable, Path.Combine(destination, AppFile)))
                    throw new IOException("Close Orbit before uninstalling.");
            }
        }
        string stage = Path.Combine(locations.Programs, "Orbit-removed-" + Guid.NewGuid().ToString("N"));
        MoveDirectory(destination, stage);
        try { DeleteTree(stage); }
        catch
        {
            if (HasMarker(stage, Marker, MarkerValue) && !Directory.Exists(destination)) MoveDirectory(stage, destination);
            throw;
        }
        SetShortcut(locations, "Orbit.lnk", AppFile, false);
        SetShortcut(locations, "Uninstall Orbit.lnk", Uninstaller, false);
        SetRegistry(locations, false);
        if (removeData && Directory.Exists(locations.Data)) DeleteTree(locations.Data);
        if (locations.Fixture != null) File.WriteAllText(Path.Combine(locations.Fixture, "uninstall-complete"), "Orbit uninstalled");
    }

    private static void DeleteTree(string directory)
    {
        foreach (string child in Directory.GetDirectories(directory))
        {
            if ((File.GetAttributes(child) & FileAttributes.ReparsePoint) == 0) DeleteTree(child);
            else Directory.Delete(child);
        }
        foreach (string file in Directory.GetFiles(directory).OrderBy(file => Path.GetFileName(file) == Marker))
            File.Delete(file);
        Directory.Delete(directory);
    }

    private static void CleanStage(string directory, string parent, string prefix)
    {
        try
        {
            var target = Path.GetFullPath(directory);
            if (!SamePath(Path.GetDirectoryName(target), parent) ||
                !Path.GetFileName(target).StartsWith(prefix, StringComparison.Ordinal)) return;
            if (Directory.Exists(target) && IsPlainPath(target)) DeleteTree(target);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void ScheduleWorkerCleanup(string worker)
    {
        try
        {
            const string script = "Wait-Process -Id ([int]$env:ORBIT_WORKER_PID) -Timeout 20 -ErrorAction SilentlyContinue; " +
                "Remove-Item -LiteralPath $env:ORBIT_WORKER_FILE -ErrorAction SilentlyContinue; " +
                "$folder = Split-Path -LiteralPath $env:ORBIT_WORKER_FILE; " +
                "if ([IO.Directory]::Exists($folder)) { [IO.Directory]::Delete($folder) }";
            string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
            var settings = new ProcessStartInfo(shell, "-NoProfile -NonInteractive -EncodedCommand " + encoded) {
                UseShellExecute = false, CreateNoWindow = true,
            };
            settings.EnvironmentVariables["ORBIT_WORKER_FILE"] = worker;
            settings.EnvironmentVariables["ORBIT_WORKER_PID"] = Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
            using (Process.Start(settings)) { }
        }
        catch (System.ComponentModel.Win32Exception) { }
    }
}
