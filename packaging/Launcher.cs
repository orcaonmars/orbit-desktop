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

[assembly: AssemblyCompany("Orcaonmars")]
[assembly: AssemblyProduct("Pagoda Desktop")]
[assembly: AssemblyTitle("Pagoda Desktop")]
[assembly: AssemblyDescription("Pagoda Desktop for Windows")]

internal static class OrbitLauncher
{
    private const string Marker = ".orbit-install";
    private const string MarkerValue = "Orbit Desktop";
    private const string AppFile = "Pagoda.exe";
    private const string Uninstaller = "Uninstall.exe";
    private const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Pagoda";
    // The app was called Orbit before. The marker and the data folder keep that name.
    private const string OldAppFile = "Orbit.exe";
    private const string OldRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbit";

    [STAThread]
    private static int Main(string[] args)
    {
        bool isTest = args.Length >= 2 && args[0] == "--package-test";
        bool silent = args.Contains("/S");
        bool updating = args.Contains("--updated");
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
            return StartUninstall(locations, args.Contains("--remove-data"), silent);
#else
            if (args.Contains("--verify-package"))
            {
                using (var stream = Resource("OrbitPayload"))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    var names = archive.Entries.Select(entry => entry.FullName.Replace('\\', '/')).ToList();
                    return names.Contains(AppFile) && names.Contains("resources/app.asar")
                        && names.Contains("resources/app-update.yml") ? 0 : 2;
                }
            }
#if SETUP
            if (updating && (!args.Contains("/S") || !args.Contains("--force-run"))) return 2;
            return Install(locations, updating, silent);
#else
            return LaunchPortable(locations, args);
#endif
#endif
        }
        catch (Exception error)
        {
#if SETUP
            // The app quit to hand over to this update. Never leave the user with no Pagoda at all.
            if (!isTest && updating && locations != null)
            {
                RecoverFromFailedUpdate(locations);
                return 1;
            }
#endif
            if (!isTest && !silent)
                MessageBox.Show("Pagoda could not finish. Close any Pagoda windows and check that the installation belongs to this Windows account.",
                    "Pagoda", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else if (isTest && locations != null)
                File.WriteAllText(Path.Combine(locations.Fixture, "package-error.txt"), error.GetType().Name + ": " + error.Message);
            return 1;
        }
    }

    private sealed class Locations
    {
        internal string Programs;
        internal string Menu;
        internal string Desktop;
        internal string Data;
        internal string Cache;
        internal string WorkerRoot;
        internal string Fixture;
        internal string InstallDirectory { get { return Path.Combine(Programs, "Pagoda"); } }
        internal string OldDirectory { get { return Path.Combine(Programs, "Orbit"); } }

        internal static Locations ForUser()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return new Locations {
                Programs = Path.Combine(local, "Programs"),
                Menu = Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                Desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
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
                Desktop = Path.Combine(root, "Desktop"),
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

    private static void MoveDirectory(string source, string target, bool installed = false)
    {
        // A recently closed Electron tree or a scanner may still hold the installed
        // directory. Allow a bounded wait only for access and sharing errors. Recheck
        // ownership on each retry, never switch paths or remove a live installation.
        var elapsed = Stopwatch.StartNew();
        int limit = installed ? 12000 : 2100;
        for (int attempt = 0; ; attempt++)
        {
            if (installed && !HasMarker(source, Marker, MarkerValue))
                throw new IOException("The installation changed while waiting for Windows.");
            try { Directory.Move(source, target); return; }
            catch (IOException error)
            {
                int code = error.HResult & 0xffff;
                if (elapsed.ElapsedMilliseconds >= limit || (code != 5 && code != 32 && code != 33)) throw;
            }
            catch (UnauthorizedAccessException) { if (elapsed.ElapsedMilliseconds >= limit) throw; }
            Thread.Sleep(Math.Min(500, 100 * (attempt + 1)));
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
        string entry = Path.Combine(cacheDirectory, @"resources\app.asar");
        if (!HasMarker(cacheDirectory, Marker, cacheMarker) || !IsPlainPath(app) || !IsPlainPath(entry))
            throw new IOException("Invalid Pagoda portable cache.");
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

    private static int Install(Locations locations, bool updating, bool silent)
    {
        string destination = locations.InstallDirectory;
        // Only the existing, marked per-user install may accept an updater handoff.
        string old = HasMarker(locations.OldDirectory, Marker, MarkerValue) ? locations.OldDirectory : null;
        string current = HasMarker(destination, Marker, MarkerValue) ? destination : old;
        if (updating && current == null)
            throw new IOException("The target is not an installed copy of Pagoda.");
        if (!silent && !updating && locations.Fixture == null &&
            MessageBox.Show("Install Pagoda for this Windows account?\n\n" + destination, "Pagoda Setup",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            return 0;

        if (Directory.Exists(destination) && !HasMarker(destination, Marker, MarkerValue))
            throw new IOException("The destination is not a Pagoda installation.");
        MakeDirectory(locations.Programs);
        MakeDirectory(locations.Menu);
        bool createDesktop = !String.IsNullOrWhiteSpace(locations.Desktop) &&
            (!updating || File.Exists(Path.Combine(locations.Desktop, "Pagoda.lnk")) || IsOldShortcut(locations, locations.Desktop, "Orbit.lnk", OldAppFile));
        if (createDesktop) MakeDirectory(locations.Desktop);

        string nonce = Guid.NewGuid().ToString("N");
        string staging = Path.Combine(locations.Programs, "Orbit-staging-" + nonce);
        string previous = Path.Combine(locations.Programs, "Orbit-previous-" + nonce);
        string previousOld = Path.Combine(locations.Programs, "Orbit-previous-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            Unpack(staging);
            using (var helper = Resource("OrbitUninstaller"))
            using (var target = File.Open(Path.Combine(staging, Uninstaller), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                helper.CopyTo(target);
            File.WriteAllText(Path.Combine(staging, Marker), MarkerValue);
            if (updating)
            {
                // The updater starts Setup just before quitting. Wait for the executable to
                // be released without terminating any process or replacing a locked install.
                string executable = Path.Combine(current, current == old ? OldAppFile : AppFile);
                if (!IsPlainPath(executable)) throw new IOException("Invalid application path.");
                for (int retry = 0; ; retry++)
                {
                    try { using (File.Open(executable, FileMode.Open, FileAccess.Read, FileShare.None)) { } break; }
                    catch (IOException) { if (retry == 100) throw; Thread.Sleep(200); }
                }
                if (!HasMarker(current, Marker, MarkerValue)) throw new IOException("Installation changed.");
            }
            if (old != null) MoveDirectory(old, previousOld, true);
            try
            {
                if (Directory.Exists(destination)) MoveDirectory(destination, previous, true);
                try { MoveDirectory(staging, destination); }
                catch
                {
                    if (Directory.Exists(previous) && !Directory.Exists(destination)) MoveDirectory(previous, destination);
                    throw;
                }
            }
            catch
            {
                if (old != null && Directory.Exists(previousOld) && !Directory.Exists(old)) MoveDirectory(previousOld, old);
                throw;
            }
        }
        finally { CleanStage(staging, locations.Programs, "Orbit-staging-"); }
        CleanStage(previous, locations.Programs, "Orbit-previous-");
        CleanStage(previousOld, locations.Programs, "Orbit-previous-");
        RemovePreviousCopies(locations);

        SetShortcut(locations, locations.Menu, "Pagoda.lnk", AppFile, true);
        if (createDesktop) SetShortcut(locations, locations.Desktop, "Pagoda.lnk", AppFile, true);
        SetShortcut(locations, locations.Menu, "Uninstall Pagoda.lnk", Uninstaller, true);
        SetRegistry(locations, true);
        RemoveOldEntries(locations);
        if (locations.Fixture == null && updating) StartInstalled(Path.Combine(destination, AppFile));
        else if (!silent && locations.Fixture == null)
            MessageBox.Show("Pagoda was installed for this Windows account.", "Pagoda Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }

    private static void StartInstalled(string executable)
    {
        var start = new ProcessStartInfo(executable);
        start.WorkingDirectory = Path.GetDirectoryName(executable);
        start.UseShellExecute = false;
        start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        using (Process.Start(start)) { }
    }

    /// Install restores the previous folder when the swap fails, so the installed copy is still usable.
    private static void RecoverFromFailedUpdate(Locations locations)
    {
        string destination = locations.InstallDirectory;
        bool reopened = false;
        try
        {
            bool moved = HasMarker(destination, Marker, MarkerValue);
            if (!moved) destination = locations.OldDirectory;
            string executable = Path.Combine(destination, moved ? AppFile : OldAppFile);
            if (HasMarker(destination, Marker, MarkerValue) && File.Exists(executable) && IsPlainPath(executable))
            {
                StartInstalled(executable);
                reopened = true;
            }
        }
        catch (Exception) { }
        MessageBox.Show(reopened
                ? "Pagoda could not install the update, so the current version was opened again. Close other Pagoda windows, then choose Restart to update to try again."
                : "Pagoda could not install the update. Open Pagoda from the Start menu, or download the installer again.",
            "Pagoda", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    private static string AppIconPath(Locations locations)
    {
        return Path.Combine(locations.InstallDirectory, "resources", "app", "dist", "ui", "orbit.ico");
    }

    private static void SetShortcut(Locations locations, string folder, string name, string executable, bool install)
    {
        if (String.IsNullOrWhiteSpace(folder)) return;
        string shortcut = Path.Combine(folder, name);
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

    private static bool IsOldShortcut(Locations locations, string folder, string name, string executable)
    {
        if (String.IsNullOrWhiteSpace(folder)) return false;
        string shortcut = Path.Combine(folder, name);
        if (!File.Exists(shortcut) || !IsPlainPath(shortcut)) return false;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        return SamePath(shell.CreateShortcut(shortcut).TargetPath as string, Path.Combine(locations.OldDirectory, executable));
    }

    /// Takes away the shortcuts and the uninstall entry that point to the old folder, once it is gone. Others stay.
    private static void RemoveOldEntries(Locations locations)
    {
        if (Directory.Exists(locations.OldDirectory)) return;
        foreach (string folder in new[] { locations.Menu, locations.Desktop })
            if (IsOldShortcut(locations, folder, "Orbit.lnk", OldAppFile)) File.Delete(Path.Combine(folder, "Orbit.lnk"));
        if (IsOldShortcut(locations, locations.Menu, "Uninstall Orbit.lnk", Uninstaller))
            File.Delete(Path.Combine(locations.Menu, "Uninstall Orbit.lnk"));
        if (locations.Fixture != null) return;
        bool owned;
        using (var entry = Registry.CurrentUser.OpenSubKey(OldRegistryPath))
            owned = entry != null && SamePath(entry.GetValue("InstallLocation") as string, locations.OldDirectory);
        if (owned) Registry.CurrentUser.DeleteSubKey(OldRegistryPath, false);
    }

    private static void SetRegistry(Locations locations, bool install)
    {
        var command = Quote(Path.Combine(locations.InstallDirectory, Uninstaller));
        if (locations.Fixture != null)
        {
            string file = Path.Combine(locations.Fixture, "uninstall-entry.txt");
            if (install) File.WriteAllLines(file, new[] { "Pagoda Desktop", locations.InstallDirectory, command, Version() });
            else if (File.Exists(file) && IsPlainPath(file) && File.ReadAllLines(file).Contains(command)) File.Delete(file);
            return;
        }

        using (var existing = Registry.CurrentUser.OpenSubKey(RegistryPath))
        {
            if (existing != null && !SamePath(existing.GetValue("InstallLocation") as string, locations.InstallDirectory))
                throw new IOException("Another app owns the Pagoda registry entry.");
        }
        if (!install)
        {
            Registry.CurrentUser.DeleteSubKey(RegistryPath, false);
            return;
        }
        using (var entry = Registry.CurrentUser.CreateSubKey(RegistryPath))
        {
            entry.SetValue("DisplayName", "Pagoda Desktop");
            entry.SetValue("InstallLocation", locations.InstallDirectory);
            entry.SetValue("UninstallString", command);
            entry.SetValue("QuietUninstallString", command + " /S");
            entry.SetValue("DisplayIcon", AppIconPath(locations));
            entry.SetValue("Publisher", "Orcaonmars");
            entry.SetValue("DisplayVersion", Version());
            entry.SetValue("NoModify", 1, RegistryValueKind.DWord);
            entry.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    private static int StartUninstall(Locations locations, bool removeFixtureData, bool silent)
    {
        string destination = locations.InstallDirectory;
        string source = Assembly.GetExecutingAssembly().Location;
        if (!SamePath(source, Path.Combine(destination, Uninstaller)) || !HasMarker(destination, Marker, MarkerValue))
            throw new IOException("This is not a Pagoda installation.");
        bool removeData = removeFixtureData && locations.Fixture != null;
        if (!silent && locations.Fixture == null)
        {
            if (MessageBox.Show("Remove Pagoda Desktop from this Windows account?", "Uninstall Pagoda",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            if (Directory.Exists(locations.Data))
                removeData = MessageBox.Show("Also delete Pagoda Desktop’s chats, settings, and saved connections?\n\nChoose No to keep your data.",
                    "Uninstall Pagoda", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        }

        string stage = Path.Combine(locations.WorkerRoot, "Orbit-uninstall-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            string worker = Path.Combine(stage, Uninstaller);
            File.Copy(source, worker);
            string test = locations.Fixture == null ? "" : "--package-test " + Quote(locations.Fixture) + " ";
            string args = test + (silent ? "/S " : "") + (removeData ? "--remove-data " : "") + "--finish-uninstall " +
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
        if (!HasMarker(destination, Marker, MarkerValue)) throw new IOException("This is not a Pagoda installation.");
        if (removeData && Directory.Exists(locations.Data) && !IsPlainPath(locations.Data))
            throw new IOException("Invalid Pagoda data folder.");
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppFile)))
        {
            using (process)
            {
                string executable;
                try { executable = process.MainModule.FileName; }
                catch (System.ComponentModel.Win32Exception) { continue; }
                catch (InvalidOperationException) { continue; }
                if (SamePath(executable, Path.Combine(destination, AppFile)))
                    throw new IOException("Close Pagoda before uninstalling.");
            }
        }
        string stage = Path.Combine(locations.Programs, "Orbit-removed-" + Guid.NewGuid().ToString("N"));
        MoveDirectory(destination, stage, true);
        try { DeleteTree(stage); }
        catch
        {
            if (HasMarker(stage, Marker, MarkerValue) && !Directory.Exists(destination)) MoveDirectory(stage, destination);
            throw;
        }
        // Remove only shortcuts whose targets belong to this installation.
        SetShortcut(locations, locations.Menu, "Pagoda.lnk", AppFile, false);
        SetShortcut(locations, locations.Desktop, "Pagoda.lnk", AppFile, false);
        SetShortcut(locations, locations.Menu, "Uninstall Pagoda.lnk", Uninstaller, false);
        SetRegistry(locations, false);
        RemovePreviousCopies(locations);
        if (removeData && Directory.Exists(locations.Data)) DeleteTree(locations.Data);
        if (locations.Fixture != null) File.WriteAllText(Path.Combine(locations.Fixture, "uninstall-complete"), "Pagoda uninstalled");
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

    // Right after Pagoda quits, Windows can keep its executable open for a moment, so one
    // attempt could strand a partial copy. Retry briefly; a later install or uninstall sweeps it.
    private static void CleanStage(string directory, string parent, string prefix)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                var target = Path.GetFullPath(directory);
                if (!SamePath(Path.GetDirectoryName(target), parent) ||
                    !Path.GetFileName(target).StartsWith(prefix, StringComparison.Ordinal)) return;
                if (Directory.Exists(target) && IsPlainPath(target)) DeleteTree(target);
                return;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            if (attempt == 25) return;
            Thread.Sleep(200);
        }
    }

    /// Removes replaced copies an earlier update could not delete. Only marked Pagoda folders qualify.
    private static void RemovePreviousCopies(Locations locations)
    {
        const string prefix = "Orbit-previous-";
        if (!Directory.Exists(locations.Programs)) return;
        foreach (string folder in Directory.GetDirectories(locations.Programs, prefix + "*"))
        {
            Guid nonce;
            string name = Path.GetFileName(folder);
            if (!Guid.TryParseExact(name.Substring(prefix.Length), "N", out nonce) || name != prefix + nonce.ToString("N")) continue;
            if (!IsPlainPath(folder) || !HasMarker(folder, Marker, MarkerValue)) continue;
            CleanStage(folder, locations.Programs, prefix);
        }
    }

    private static void ScheduleWorkerCleanup(string worker)
    {
        try
        {
            // The temporary worker cannot delete its own mapped image. Use only Windows'
            // built-in commands, with no user path or profile text in the command string.
            string parent = Path.GetDirectoryName(worker);
            const string prefix = "Orbit-uninstall-";
            string leaf = Path.GetFileName(parent);
            Guid nonce;
            if (!leaf.StartsWith(prefix, StringComparison.Ordinal) ||
                !Guid.TryParseExact(leaf.Substring(prefix.Length), "N", out nonce)) return;
            string folder = prefix + nonce.ToString("N");
            string relative = folder + @"\Uninstall.exe";
            string command = "for /l %i in (1,1,200) do @(del /q " + relative +
                " 2>nul & if not exist " + relative + " (rd " + folder + " 2>nul & exit /b))";
            var settings = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                "/d /q /v:off /c " + command) {
                WorkingDirectory = Path.GetDirectoryName(parent), UseShellExecute = false, CreateNoWindow = true,
            };
            using (Process.Start(settings)) { }
        }
        catch (System.ComponentModel.Win32Exception) { }
    }
}
