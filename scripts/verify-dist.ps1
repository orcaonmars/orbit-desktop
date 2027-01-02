param(
    [string]$Version,
    [ValidateSet('signed', 'unsigned')][string]$Signing = 'unsigned',
    [switch]$HostedInstall
)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$Version) { $Version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version }
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a three-part package version.' }
$releaseName = if ($Version -eq '0.1.0') { 'release' } else { "release-$Version" }
$release = Join-Path $root $releaseName
$setup = Join-Path $release "Pagoda-Setup-$Version-x64.exe"
$portable = Join-Path $release "Pagoda-Portable-$Version-x64.exe"

$portableZip = Join-Path $release "Pagoda-Portable-$Version-x64.zip"
$verifyIcons = [version]$Version -ge [version]'0.2.1'
if ($verifyIcons) {
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class OrbitPackageNative
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFile(string path, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);

    public static Microsoft.Win32.SafeHandles.SafeFileHandle HoldFolder(string path)
    {
        // FILE_LIST_DIRECTORY with read/write sharing but no FILE_SHARE_DELETE.
        var handle = CreateFile(path, 1, 3, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
        if (handle.IsInvalid) throw new System.ComponentModel.Win32Exception();
        return handle;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern uint PrivateExtractIconsW(string file, int index, int width, int height,
        out IntPtr icon, out uint iconId, uint count, uint flags);

    [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
    private static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, UIntPtr kind,
        IntPtr dpi, uint flags, uint timeout, out UIntPtr result);

    [DllImport("user32.dll")]
    public static extern bool DestroyIcon(IntPtr icon);

    public static IntPtr Extract(string file)
    {
        IntPtr icon;
        uint id;
        return PrivateExtractIconsW(file, 0, 32, 32, out icon, out id, 1, 0) == 1 ? icon : IntPtr.Zero;
    }

    public static IntPtr WindowIcon(IntPtr window)
    {
        UIntPtr icon;
        var sent = SendMessageTimeoutW(window, 0x007f, new UIntPtr(1), IntPtr.Zero, 2, 2000, out icon);
        return sent == IntPtr.Zero ? IntPtr.Zero : new IntPtr(unchecked((long)icon.ToUInt64()));
    }
}
'@
}

# The tile, mark and dot colors that scripts/icon.mjs draws the icon with.
function Get-IconColors {
    $line = Select-String -LiteralPath (Join-Path $root 'scripts\icon.mjs') -Pattern '^export const iconColors' | Select-Object -First 1
    $colors = @{}
    foreach ($m in [regex]::Matches("$($line.Line)", "(\w+): '([0-9A-Fa-f]{6})'")) {
        $colors[$m.Groups[1].Value] = [Drawing.ColorTranslator]::FromHtml('#' + $m.Groups[2].Value)
    }
    if ($colors.Count -ne 3) { throw 'Could not read the icon colors from scripts/icon.mjs' }
    $colors
}

function Test-OrbitIcon([IntPtr]$Handle, [string]$Source) {
    if ($Handle -eq [IntPtr]::Zero) { throw "Missing icon for $Source" }
    $icon = [Drawing.Icon]::FromHandle($Handle)
    try {
        $bitmap = $icon.ToBitmap()
        try {
            # Windows may resample the icon, so a pixel close to each color is enough.
            $wanted = Get-IconColors
            $found = @{}
            for ($y = 0; $y -lt $bitmap.Height; $y++) {
                for ($x = 0; $x -lt $bitmap.Width; $x++) {
                    $p = $bitmap.GetPixel($x, $y)
                    if ($p.A -lt 200) { continue }
                    foreach ($name in $wanted.Keys) {
                        $c = $wanted[$name]
                        if ([Math]::Abs($p.R - $c.R) -le 24 -and [Math]::Abs($p.G - $c.G) -le 24 -and
                            [Math]::Abs($p.B - $c.B) -le 24) { $found[$name] = $true }
                    }
                }
            }
            $missing = @($wanted.Keys | Where-Object { !$found[$_] } | Sort-Object)
            if ($missing.Count) { throw "Pagoda's icon colors ($($missing -join ', ')) were missing from $Source" }
        } finally { $bitmap.Dispose() }
    } finally { $icon.Dispose() }
}

function Invoke-Package([string]$File, [string]$Arguments, [int]$ExpectedExit = 0) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -WindowStyle Hidden
    try {
        if (!$process.WaitForExit(120000)) { throw "Package process timed out: $File" }
        if ($process.ExitCode -ne $ExpectedExit) {
            $detail = if ($fixture) {
                $errorFile = Join-Path $fixture 'package-error.txt'
                if (Test-Path -LiteralPath $errorFile) { Get-Content -LiteralPath $errorFile -Raw }
            }
            throw "Package process exited $($process.ExitCode), expected ${ExpectedExit}: $File. $detail"
        }
    } finally {
        if (!$process.HasExited) { $process.Kill() }
        $process.Dispose()
    }
}

function Test-Package([string]$File) {
    Invoke-Package $File '--verify-package'
    $stream = [IO.File]::OpenRead($File)
    try {
        # The manifest follows the payload. Avoid decoding the entire runtime into memory.
        $tail = [byte[]]::new([int][math]::Min([long]1048576, $stream.Length))
        $stream.Position = $stream.Length - $tail.Length
        $read = $stream.Read($tail, 0, $tail.Length)
        if (![Text.Encoding]::UTF8.GetString($tail, 0, $read).Contains('level="asInvoker"')) {
            throw "Expected a per-user asInvoker manifest in $File"
        }
    } finally { $stream.Dispose() }
    $expected = if ($File -eq $setup -and $Signing -eq 'signed') { 'Valid' } else { 'NotSigned' }
    if ((Get-AuthenticodeSignature -LiteralPath $File).Status -ne $expected) { throw "Unexpected signature status: $File" }
    if ((Get-Item -LiteralPath $File).VersionInfo.CompanyName -cne 'Orcaonmars') { throw 'Unexpected publisher.' }
    $assembly = [Reflection.Assembly]::LoadFile([IO.Path]::GetFullPath($File))
    $payload = $assembly.GetManifestResourceStream('OrbitPayload')
    if (!$payload) { throw "Missing OrbitPayload in $File" }
    try {
        $zip = [IO.Compression.ZipArchive]::new($payload, [IO.Compression.ZipArchiveMode]::Read, $true)
        try {
            if ($zip.Entries.FullName -match '(?:^|[\\/])(?:\.cache|site|site-next)(?:[\\/]|$)') {
                throw "Unexpected preview cache or website content in $File"
            }
        } finally {
            $zip.Dispose()
        }
    } finally {
        $payload.Dispose()
    }
    if ($verifyIcons) {
        $handle = [OrbitPackageNative]::Extract($File)
        try { Test-OrbitIcon $handle ([IO.Path]::GetFileName($File)) }
        finally { if ($handle -ne [IntPtr]::Zero) { [void][OrbitPackageNative]::DestroyIcon($handle) } }
    }
    Get-FileHash -LiteralPath $File -Algorithm SHA256
}

function Get-AppProcesses([string]$Prefix) {
    Get-CimInstance Win32_Process -Filter "Name='Pagoda.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($Prefix, [StringComparison]::OrdinalIgnoreCase) }
}

# Reads the fuses back from the real program. With -Tamper, copies with a changed app.asar must refuse to start.
function Test-Hardening([string]$File, [switch]$Tamper) {
    $checkArguments = @((Join-Path $PSScriptRoot 'check-package.mjs'), $File)
    if ($Tamper) { $checkArguments += '--tamper' }
    & node $checkArguments
    if ($LASTEXITCODE -ne 0) { throw "The Electron hardening check failed for $File" }
}

function Measure-IdleApp([string]$Prefix) {
    # Include the renderer, GPU and utility processes. Report private RAM separately
    # because summing working sets can count the same shared DLL several times.
    Start-Sleep -Seconds 10
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        $before = @(Get-AppProcesses $Prefix)
        $clock = [Diagnostics.Stopwatch]::StartNew()
        Start-Sleep -Seconds 15
        $after = @(Get-AppProcesses $Prefix)
        $seconds = $clock.Elapsed.TotalSeconds
        # A utility process can exit while the app settles. Sample again if the group changed.
        if (!$before.Count -or !$after.Count -or
            !($after | Where-Object { $_.CommandLine -match '(?:^|\s)--type=renderer(?:\s|$)' }) -or
            (Compare-Object $before $after -Property ProcessId, CreationDate)) { continue }
        $ids = @($after.ProcessId)
        $memory = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "Name LIKE 'Pagoda%'" |
            Where-Object { $_.IDProcess -in $ids })
        if ($memory.Count -ne $ids.Count -or (Compare-Object $ids @($memory.IDProcess))) { continue }
        $ticks = 0.0
        foreach ($part in 'KernelModeTime', 'UserModeTime') {
            $ticks += ($after | Measure-Object -Property $part -Sum).Sum - ($before | Measure-Object -Property $part -Sum).Sum
        }
        $cpu = 100 * $ticks / [TimeSpan]::TicksPerSecond / $seconds / [Environment]::ProcessorCount
        $privateBytes = ($memory | Measure-Object WorkingSetPrivate -Sum).Sum
        $totalBytes = ($after | Measure-Object WorkingSetSize -Sum).Sum
        if ($cpu -lt 0 -or $cpu -gt 100 -or $privateBytes -le 0 -or $totalBytes -le 0) {
            throw 'Invalid idle process counters.'
        }
        "Idle over $([math]::Round($seconds, 2)) s for $($ids.Count) processes. CPU $([math]::Round($cpu, 3))%, private working set $privateBytes bytes, summed working sets $totalBytes bytes."
        return
    }
    throw 'Could not get a stable set of installed Pagoda processes for the idle sample.'
}

function Test-App([string]$File, [string]$Arguments, [string]$Under, [bool]$CheckWindowIcon = $false, [switch]$MeasureStartup) {
    $style = if ($verifyIcons -and $CheckWindowIcon) { 'Normal' } else { 'Hidden' }
    if ($MeasureStartup) { $startup = [Diagnostics.Stopwatch]::StartNew() }
    $launcher = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -WindowStyle $style
    $prefix = $Under + [IO.Path]::DirectorySeparatorChar
    $fixtureProcesses = @()
    try {
        $deadline = (Get-Date).AddSeconds(35)
        if ($MeasureStartup) {
            # Record the first visible window before the slower renderer and network checks.
            do {
                $launcher.Refresh()
                if ($launcher.MainWindowHandle -ne [IntPtr]::Zero) { break }
                Start-Sleep -Milliseconds 25
            } until ($launcher.HasExited -or (Get-Date) -ge $deadline)
            if ($launcher.HasExited -or $launcher.MainWindowHandle -eq [IntPtr]::Zero) { throw 'No visible app window.' }
            "Installed window visible in $($startup.ElapsedMilliseconds) ms."
        }
        do {
            if ($launcher.HasExited) { throw "Pagoda exited before starting a renderer ($($launcher.ExitCode))." }
            $fixtureProcesses = @(Get-AppProcesses $prefix)
            $renderer = $fixtureProcesses | Where-Object { $_.CommandLine -match '(?:^|\s)--type=renderer(?:\s|$)' }
            $ready = $renderer -and (Test-Path -LiteralPath (Join-Path $profile 'Code Cache') -PathType Container)
            if (!$ready) { Start-Sleep -Milliseconds 350 }
        } until ($ready -or (Get-Date) -ge $deadline)
        if (!$ready) {
            throw 'The isolated Pagoda renderer or profile did not initialize.'
        }
        $ids = @($fixtureProcesses | Select-Object -ExpandProperty ProcessId)
        $tcp = @(Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in $ids })
        $udp = @(Get-NetUDPEndpoint | Where-Object { $_.OwningProcess -in $ids })
        if ($tcp.Count -or $udp.Count) { throw 'A packaged Pagoda process opened a listening endpoint.' }
        if ($verifyIcons -and $CheckWindowIcon) {
            do {
                $launcher.Refresh()
                $window = $launcher.MainWindowHandle
                if ($window -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 150 }
            } until ($window -ne [IntPtr]::Zero -or (Get-Date) -ge $deadline)
            if ($window -eq [IntPtr]::Zero) { throw 'The installed Pagoda window did not become interactive.' }
            Test-OrbitIcon ([OrbitPackageNative]::WindowIcon($window)) 'the installed Pagoda window taskbar icon'
            'Windows loaded the new icon for the installed Pagoda window.'
        }
        if ($MeasureStartup) { Measure-IdleApp $prefix }
    } finally {
        # Close the visible app first. Renderer processes may have changed since
        # the first window check; never stop an unrelated or recycled process ID.
        if (!$launcher.HasExited -and $launcher.CloseMainWindow()) { [void]$launcher.WaitForExit(5000) }
        foreach ($proc in @(Get-AppProcesses $prefix)) {
            $child = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
            if (!$child) { continue }
            try {
                if ($child.HasExited -or $child.Path -ne $proc.ExecutablePath) { continue }
                if (!$child.CloseMainWindow() -or !$child.WaitForExit(2500)) {
                    # Windows refuses to end a process that is already ending. Only one that stays is a failure.
                    if (!$child.HasExited) { try { $child.Kill() } catch [System.ComponentModel.Win32Exception] { } }
                    if (!$child.WaitForExit(4000)) { throw 'The isolated process did not exit.' }
                }
            } catch [InvalidOperationException] {
                if (!$child.HasExited) { throw }
            } finally { $child.Dispose() }
        }
        if (!$launcher.HasExited -and !$launcher.WaitForExit(3000)) {
            $launcher.Kill()
            [void]$launcher.WaitForExit(4000)
        }
        $launcher.Dispose()
        $deadline = (Get-Date).AddSeconds(10)
        while (@(Get-AppProcesses $prefix).Count) {
            if ((Get-Date) -ge $deadline) { throw 'The isolated application did not finish closing.' }
            Start-Sleep -Milliseconds 200
        }
    }
}

function Remove-TestInstall([bool]$RemoveData, [bool]$LockFolder = $false) {
    $complete = Join-Path $fixture 'uninstall-complete'
    if (Test-Path -LiteralPath $complete) { Remove-Item -LiteralPath $complete }
    $arguments = $fixtureArg
    if ($RemoveData) { $arguments += ' --remove-data' }
    # Recreate a transient folder lock longer than the former 2.1-second
    # retry budget. The same worker must finish without a second launch.
    if ($LockFolder) { $held = [OrbitPackageNative]::HoldFolder($installed) }
    try {
        Invoke-Package (Join-Path $installed 'Uninstall.exe') $arguments
        if ($LockFolder) {
            Start-Sleep -Milliseconds 3500
            if (!(Test-Path -LiteralPath $installed)) { throw 'Fixture lock was not respected.' }
        }
    } finally { if ($LockFolder) { $held.Dispose() } }

    $deadline = (Get-Date).AddSeconds(45)
    while (!(Test-Path -LiteralPath $complete) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
    if (!(Test-Path -LiteralPath $complete)) {
        $errorFile = Join-Path $fixture 'package-error.txt'
        $detail = if (Test-Path -LiteralPath $errorFile) { Get-Content -LiteralPath $errorFile -Raw }
        throw "The isolated uninstaller did not finish. $detail"
    }
    $removed = @($installed, $appLink, $desktopLink, $uninstallLink, $registration)
    foreach ($path in $removed) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
    }
    if ((Test-Path -LiteralPath $userFile) -eq $RemoveData) { throw 'Uninstall did not honor the data choice.' }
}

function Test-HostedInstall {
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
        throw 'A real install is allowed only on a disposable hosted runner.'
    }
    $menu = [Environment]::GetFolderPath('Programs', 'Create')
    $desktop = [Environment]::GetFolderPath('DesktopDirectory', 'Create')
    $folder = Join-Path $env:LOCALAPPDATA 'Programs\Pagoda'
    $app = Join-Path $folder 'Pagoda.exe'
    $uninstall = Join-Path $folder 'Uninstall.exe'
    $icon = Join-Path $folder 'resources\app\dist\ui\orbit.ico'
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Pagoda'
    $links = @((Join-Path $menu 'Pagoda.lnk'), (Join-Path $desktop 'Pagoda.lnk'))
    $removeLink = Join-Path $menu 'Uninstall Pagoda.lnk'
    $old = Join-Path $env:LOCALAPPDATA 'Programs\Orbit'
    $oldKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbit'
    $paths = $links + @($folder, $key, $removeLink, $old, $oldKey)
    foreach ($path in $paths) {
        if (Test-Path -LiteralPath $path) { throw 'Refusing to touch an existing Pagoda installation.' }
    }
    # The app and installer must not need Node, npm or a shell on PATH.
    $previousPath = $env:PATH
    try {
        $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
        # A copy from when the app was called Orbit. Setup moves it and takes its entry out of Windows.
        New-Item -Path $old -ItemType Directory | Out-Null
        [IO.File]::WriteAllText((Join-Path $old '.orbit-install'), 'Orbit Desktop')
        [IO.File]::WriteAllText((Join-Path $old 'Orbit.exe'), 'previous')
        New-Item -Path $oldKey -Force | Out-Null
        Set-ItemProperty -LiteralPath $oldKey -Name InstallLocation -Value $old
        Invoke-Package $setup '/S'
        try {
            foreach ($path in @($old, $oldKey)) { if (Test-Path -LiteralPath $path) { throw "Setup left $path" } }
            $record = Get-ItemProperty -LiteralPath $key
            if ($record.Publisher -cne 'Orcaonmars' -or $record.DisplayVersion -ne $Version -or
                $record.InstallLocation -ne $folder -or $record.DisplayIcon -ne $icon -or
                $record.QuietUninstallString -ne ('"' + $uninstall + '" /S')) {
                throw 'Invalid per-user uninstall registration.'
            }
            $shell = New-Object -ComObject WScript.Shell
            foreach ($link in $links) {
                $shortcut = $shell.CreateShortcut($link)
                if ($shortcut.TargetPath -ne $app -or $shortcut.IconLocation.Split(',')[0] -ne $icon) {
                    throw 'Incorrect Pagoda shortcut target or icon.'
                }
            }
            if ($shell.CreateShortcut($removeLink).TargetPath -ne $uninstall) { throw 'Missing uninstall shortcut.' }
            foreach ($file in @($app, $uninstall)) {
                $handle = [OrbitPackageNative]::Extract($file)
                try { Test-OrbitIcon $handle ([IO.Path]::GetFileName($file)) }
                finally { if ($handle -ne [IntPtr]::Zero) { [void][OrbitPackageNative]::DestroyIcon($handle) } }
            }
            $config = Get-Content -LiteralPath (Join-Path $folder 'resources\app-update.yml')
            if ($config -notcontains 'provider: github' -or $config -notcontains 'owner: orcaonmars' -or
                $config -notcontains 'repo: orbit-desktop' -or $config -notcontains 'verifyUpdateCodeSignature: false') { throw 'Invalid update target.' }
            Test-App $app ('"--user-data-dir=' + $profile + '"') $folder $true -MeasureStartup
            # Reopen the installed app with the same profile. Exercise Chromium's device
            # scale at launch without changing the runner's Windows display settings.
            Test-App $app ('"--user-data-dir=' + $profile + '" --force-device-scale-factor=2') $folder $true
            'The installed app reopened at 200% device scale with a renderer and a window icon.'
        } finally {
            Invoke-Package $uninstall '/S'
            $deadline = (Get-Date).AddSeconds(45)
            do {
                $remaining = @($paths | Where-Object { Test-Path -LiteralPath $_ })
                if ($remaining.Count) { Start-Sleep -Milliseconds 300 }
            } until (!$remaining.Count -or (Get-Date) -ge $deadline)
            if ($remaining.Count) { throw 'The uninstaller left files, shortcuts or an uninstall entry.' }
        }
    } finally { $env:PATH = $previousPath }
    'Silent per-user install, Start and desktop shortcuts, live window and silent uninstall passed.'
}

function Test-Receipts {
    $files = @($setup, $portableZip, (Join-Path $release 'latest.yml'))
    $sums = @(Get-Content -LiteralPath (Join-Path $release 'SHA256SUMS.txt'))
    if ($sums.Count -ne $files.Count) { throw 'Unexpected checksum file count.' }
    foreach ($file in $files) {
        $line = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash + '  ' + [IO.Path]::GetFileName($file)
        if ($sums -notcontains $line) { throw 'An artifact checksum does not match.' }
    }
    $sha = [Security.Cryptography.SHA512]::Create()
    $stream = [IO.File]::OpenRead($setup)
    try { $digest = [Convert]::ToBase64String($sha.ComputeHash($stream)) }
    finally { $stream.Dispose(); $sha.Dispose() }
    $feed = Get-Content -LiteralPath $files[2]
    $name = [IO.Path]::GetFileName($setup)
    if ($feed -notcontains "version: $Version" -or $feed -notcontains "  - url: $name" -or
        $feed -notcontains "path: $name" -or $feed -cnotcontains "sha512: $digest" -or
        $feed -cnotcontains "    sha512: $digest" -or $feed -notcontains "    size: $((Get-Item $setup).Length)") {
        throw 'The update feed does not match this installer.'
    }
}

if ($HostedInstall) { Test-Receipts }
Test-Package $setup
Test-Package $portable

$cacheRoot = [IO.Path]::GetFullPath((Join-Path $root '.cache'))
$fixture = Join-Path $cacheRoot ('package-smoke-' + [guid]::NewGuid().ToString('N'))
$profile = Join-Path $fixture 'user-data'
$cache = Join-Path $fixture 'cache'
$installed = Join-Path $fixture 'Programs/Pagoda'
$appLink = Join-Path $fixture 'Start Menu/Pagoda.lnk'
$desktopLink = Join-Path $fixture 'Desktop/Pagoda.lnk'
$uninstallLink = Join-Path $fixture 'Start Menu/Uninstall Pagoda.lnk'
$registration = Join-Path $fixture 'uninstall-entry.txt'
$userFile = Join-Path $profile 'orbit-v1.json'
$sample = '{"firstRun":false,"theme":"dark","connections":[],"threads":[],"prompts":[],"personas":[]}'
$fixtureArg = '--package-test "' + $fixture + '"'
New-Item -Path $profile -ItemType Directory -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $fixture '.orbit-fixture'), 'Orbit package test fixture')
[IO.File]::WriteAllText($userFile, $sample)

try {
    if ($HostedInstall) { Test-HostedInstall }
    $extracted = Join-Path $fixture 'Portable ZIP'
    [IO.Compression.ZipFile]::ExtractToDirectory($portableZip, $extracted)
    $extractedApp = Join-Path $extracted 'Pagoda.exe'
    if (Test-Path -LiteralPath (Join-Path $extracted '.orbit-install')) { throw 'Portable app marked as installed.' }
    Test-Hardening $extractedApp -Tamper
    Test-App $extractedApp ('"--user-data-dir=' + $profile + '"') $extracted $true
    'Portable ZIP opened a window without an installer.'

    New-Item -Path $installed -ItemType Directory -Force | Out-Null
    $foreign = Join-Path $installed 'foreign.txt'
    [IO.File]::WriteAllText($foreign, 'Do not replace this directory.')
    Invoke-Package $setup $fixtureArg 1
    if (!(Test-Path -LiteralPath $foreign)) { throw 'Setup did not protect an unmarked folder.' }
    Remove-Item -LiteralPath (Join-Path $fixture 'package-error.txt') -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $foreign
    Remove-Item -LiteralPath $installed

    Invoke-Package $setup $fixtureArg
    $app = Join-Path $installed 'Pagoda.exe'
    $uninstall = Join-Path $installed 'Uninstall.exe'
    $shell = New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($desktopLink).TargetPath -ne $app -or
        $shell.CreateShortcut($appLink).TargetPath -ne $app -or
        $shell.CreateShortcut($uninstallLink).TargetPath -ne $uninstall) { throw 'Unexpected shortcut target.' }
    $record = @(Get-Content -LiteralPath $registration)
    if ($record.Count -ne 4 -or $record[0] -ne 'Pagoda Desktop' -or $record[1] -ne $installed -or
        $record[2] -ne ('"' + $uninstall + '"') -or $record[3] -ne $Version) { throw 'Unexpected test uninstall entry.' }
    if ($verifyIcons) {
        $iconPath = Join-Path $installed 'resources/app/dist/ui/orbit.ico'
        $iconLocation = $shell.CreateShortcut($appLink).IconLocation
        if (!(Test-Path -LiteralPath $iconPath -PathType Leaf) -or $iconLocation.Split(',')[0] -ne $iconPath) {
            throw 'The installed Pagoda shortcut did not select the bundled icon.'
        }
    }
    if (!(Test-Path -LiteralPath (Join-Path $installed 'resources/app-update.yml'))) { throw 'Missing updater configuration.' }
    Remove-Item -LiteralPath $desktopLink
    Invoke-Package $setup ($fixtureArg + ' --updated /S --force-run')
    if (Test-Path -LiteralPath $desktopLink) { throw 'An update recreated a removed desktop shortcut.' }
    Test-Hardening $app
    Test-App $app ('"--user-data-dir=' + $profile + '"') $installed $true
    Remove-TestInstall $false $true
    'Uninstall waited for a temporary directory lock and resumed without a second launch.'
    Invoke-Package $setup $fixtureArg
    Remove-TestInstall $true
    'Isolated install, launch and uninstall passed. Uninstall kept data by default and honored explicit removal in a second fixture run.'

    New-Item -Path $profile -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText($userFile, $sample)
    Test-App $portable $fixtureArg $cache
    $entries = @(Get-ChildItem -LiteralPath $cache -Directory)
    if ($entries.Count -ne 1 -or $entries[0].Name -notmatch ('^' + [regex]::Escape($Version) + '-[a-f0-9]{16}$')) {
        throw 'Unexpected portable cache directory.'
    }
    Test-Hardening (Join-Path $entries[0].FullName 'Pagoda.exe')
    $marker = Join-Path $entries[0].FullName '.orbit-install'
    $originalMarker = Get-Item -LiteralPath $marker
    [IO.File]::WriteAllText((Join-Path $entries[0].FullName 'keep-for-second-run'), 'fixture cache reused')
    Test-App $portable $fixtureArg $cache
    if ((Get-Item -LiteralPath $marker).LastWriteTimeUtc -ne $originalMarker.LastWriteTimeUtc -or
        !(Test-Path -LiteralPath (Join-Path $entries[0].FullName 'keep-for-second-run'))) {
        throw 'The second portable run did not reuse the same cache.'
    }
    [IO.File]::WriteAllText($marker, 'wrong package marker')
    Invoke-Package $portable $fixtureArg 1
    'Portable cache creation, reuse and marker rejection passed. Neither package opened a listening endpoint.'
    $setupBytes = (Get-Item -LiteralPath $setup).Length
    "The installer is $setupBytes bytes."
    if ($HostedInstall -and $setupBytes -ge 150000000) {
        throw 'The Windows installer reached 150 MB. Check the payload and the 7-Zip installation on the build machine.'
    }
} finally {
    $target = [IO.Path]::GetFullPath($fixture)
    if ([IO.Path]::GetDirectoryName($target) -eq $cacheRoot -and
        [IO.Path]::GetFileName($target) -match '^package-smoke-[a-f0-9]{32}$' -and
        (Get-Content -LiteralPath (Join-Path $target '.orbit-fixture') -Raw) -eq 'Orbit package test fixture') {
        Remove-Item -LiteralPath $target -Recurse -ErrorAction SilentlyContinue
    }
}
