param([string]$Version = '0.1.0')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a three-part package version.' }
$releaseName = if ($Version -eq '0.1.0') { 'release' } else { "release-$Version" }
$release = Join-Path $root $releaseName
$setup = Join-Path $release "Orbit-Setup-$Version-x64.exe"
$portable = Join-Path $release "Orbit-Portable-$Version-x64.exe"

$verifyIcons = [version]$Version -ge [version]'0.2.1'
if ($verifyIcons) {
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class OrbitPackageIcons
{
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

function Test-OrbitIcon([IntPtr]$Handle, [string]$Source) {
    if ($Handle -eq [IntPtr]::Zero) { throw "Missing icon for $Source" }
    $icon = [Drawing.Icon]::FromHandle($Handle)
    try {
        $bitmap = $icon.ToBitmap()
        try {
            $unseen = [Collections.Generic.HashSet[int]]::new([int[]]@(0xFFF2B14C, 0xFFF1ECE4, 0xFF1F1E1B))
            for ($y = 0; $y -lt $bitmap.Height -and $unseen.Count; $y++) {
                for ($x = 0; $x -lt $bitmap.Width; $x++) {
                    [void]$unseen.Remove($bitmap.GetPixel($x, $y).ToArgb())
                }
            }
            if ($unseen.Count) { throw "Orbit palette was missing from $Source" }
        } finally { $bitmap.Dispose() }
    } finally { $icon.Dispose() }
}

function Invoke-Package([string]$File, [string]$Arguments, [int]$ExpectedExit = 0) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -WindowStyle Hidden
    try {
        if (!$process.WaitForExit(45000)) { throw "Package process timed out: $File" }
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
    $embedded = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($File))
    if (!$embedded.Contains('level="asInvoker"')) { throw "Expected a per-user asInvoker manifest in $File" }
    if ((Get-AuthenticodeSignature -LiteralPath $File).Status -ne 'NotSigned') { throw "Expected an unsigned Orbit package." }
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
        $handle = [OrbitPackageIcons]::Extract($File)
        try { Test-OrbitIcon $handle ([IO.Path]::GetFileName($File)) }
        finally { if ($handle -ne [IntPtr]::Zero) { [void][OrbitPackageIcons]::DestroyIcon($handle) } }
    }
    Get-FileHash -LiteralPath $File -Algorithm SHA256
}

function Test-App([string]$File, [string]$Arguments, [string]$Under, [bool]$CheckWindowIcon = $false) {
    $style = if ($verifyIcons -and $CheckWindowIcon) { 'Normal' } else { 'Hidden' }
    $launcher = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -WindowStyle $style
    $prefix = $Under + [IO.Path]::DirectorySeparatorChar
    $fixtureProcesses = @()
    try {
        $deadline = (Get-Date).AddSeconds(35)
        do {
            if ($launcher.HasExited) { throw "Orbit exited before starting a renderer ($($launcher.ExitCode))." }
            $fixtureProcesses = @(Get-CimInstance Win32_Process -Filter "Name='Orbit.exe'" |
                Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) })
            $renderer = $fixtureProcesses | Where-Object { $_.CommandLine -match '(?:^|\s)--type=renderer(?:\s|$)' }
            if (!$renderer) { Start-Sleep -Milliseconds 350 }
        } until ($renderer -or (Get-Date) -ge $deadline)
        if (!$renderer -or !(Test-Path -LiteralPath (Join-Path $profile 'Code Cache') -PathType Container)) {
            throw 'The isolated Orbit renderer or profile did not initialize.'
        }
        $ids = @($fixtureProcesses | Select-Object -ExpandProperty ProcessId)
        $tcp = @(Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in $ids })
        $udp = @(Get-NetUDPEndpoint | Where-Object { $_.OwningProcess -in $ids })
        if ($tcp.Count -or $udp.Count) { throw 'A packaged Orbit process opened a listening endpoint.' }
        if ($verifyIcons -and $CheckWindowIcon) {
            do {
                $launcher.Refresh()
                $window = $launcher.MainWindowHandle
                if ($window -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 150 }
            } until ($window -ne [IntPtr]::Zero -or (Get-Date) -ge $deadline)
            if ($window -eq [IntPtr]::Zero) { throw 'The installed Orbit window did not become interactive.' }
            Test-OrbitIcon ([OrbitPackageIcons]::WindowIcon($window)) 'the installed Orbit window taskbar icon'
            'Windows loaded the new icon for the installed Orbit window.'
        }
    } finally {
        foreach ($proc in $fixtureProcesses) {
            $child = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
            if ($child -and (!$child.CloseMainWindow() -or !$child.WaitForExit(2500))) {
                Stop-Process -Id $child.Id -ErrorAction SilentlyContinue
                [void]$child.WaitForExit(4000)
            }
        }
        if (!$launcher.HasExited -and !$launcher.WaitForExit(3000)) { $launcher.Kill() }
        $launcher.Dispose()
    }
}

function Remove-TestInstall([bool]$RemoveData) {
    $complete = Join-Path $fixture 'uninstall-complete'
    if (Test-Path -LiteralPath $complete) { Remove-Item -LiteralPath $complete }
    $arguments = $fixtureArg
    if ($RemoveData) { $arguments += ' --remove-data' }
    Invoke-Package (Join-Path $installed 'Uninstall.exe') $arguments

    $deadline = (Get-Date).AddSeconds(20)
    while (!(Test-Path -LiteralPath $complete) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
    if (!(Test-Path -LiteralPath $complete)) {
        $errorFile = Join-Path $fixture 'package-error.txt'
        $detail = if (Test-Path -LiteralPath $errorFile) { Get-Content -LiteralPath $errorFile -Raw }
        throw "The isolated uninstaller did not finish. $detail"
    }
    $removed = @($installed, $appLink, $uninstallLink, $registration)
    foreach ($path in $removed) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
    }
    if ((Test-Path -LiteralPath $userFile) -eq $RemoveData) { throw 'Uninstall did not honor the data choice.' }
}

Test-Package $setup
Test-Package $portable

$cacheRoot = [IO.Path]::GetFullPath((Join-Path $root '.cache'))
$fixture = Join-Path $cacheRoot ('package-smoke-' + [guid]::NewGuid().ToString('N'))
$profile = Join-Path $fixture 'user-data'
$cache = Join-Path $fixture 'cache'
$installed = Join-Path $fixture 'Programs/Orbit'
$appLink = Join-Path $fixture 'Start Menu/Orbit.lnk'
$uninstallLink = Join-Path $fixture 'Start Menu/Uninstall Orbit.lnk'
$registration = Join-Path $fixture 'uninstall-entry.txt'
$userFile = Join-Path $profile 'orbit-v1.json'
$sample = '{"firstRun":false,"theme":"dark","connections":[],"threads":[],"prompts":[],"personas":[]}'
$fixtureArg = '--package-test "' + $fixture + '"'
New-Item -Path $profile -ItemType Directory -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $fixture '.orbit-fixture'), 'Orbit package test fixture')
[IO.File]::WriteAllText($userFile, $sample)

try {
    New-Item -Path $installed -ItemType Directory -Force | Out-Null
    $foreign = Join-Path $installed 'foreign.txt'
    [IO.File]::WriteAllText($foreign, 'Do not replace this directory.')
    Invoke-Package $setup $fixtureArg 1
    if (!(Test-Path -LiteralPath $foreign)) { throw 'Setup did not protect an unmarked folder.' }
    Remove-Item -LiteralPath (Join-Path $fixture 'package-error.txt') -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $foreign
    Remove-Item -LiteralPath $installed

    Invoke-Package $setup $fixtureArg
    $app = Join-Path $installed 'Orbit.exe'
    $uninstall = Join-Path $installed 'Uninstall.exe'
    $shell = New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($appLink).TargetPath -ne $app -or
        $shell.CreateShortcut($uninstallLink).TargetPath -ne $uninstall) { throw 'Unexpected shortcut target.' }
    $record = @(Get-Content -LiteralPath $registration)
    if ($record.Count -ne 4 -or $record[0] -ne 'Orbit Desktop' -or $record[1] -ne $installed -or
        $record[2] -ne ('"' + $uninstall + '"') -or $record[3] -ne $Version) { throw 'Unexpected test uninstall entry.' }
    if ($verifyIcons) {
        $iconPath = Join-Path $installed 'resources/app/dist/ui/orbit.ico'
        $iconLocation = $shell.CreateShortcut($appLink).IconLocation
        if (!(Test-Path -LiteralPath $iconPath -PathType Leaf) -or $iconLocation.Split(',')[0] -ne $iconPath) {
            throw 'The installed Orbit shortcut did not select the bundled icon.'
        }
    }
    Test-App $app ('"--user-data-dir=' + $profile + '"') $installed $true
    Remove-TestInstall $false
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
} finally {
    $target = [IO.Path]::GetFullPath($fixture)
    if ([IO.Path]::GetDirectoryName($target) -eq $cacheRoot -and
        [IO.Path]::GetFileName($target) -match '^package-smoke-[a-f0-9]{32}$' -and
        (Get-Content -LiteralPath (Join-Path $target '.orbit-fixture') -Raw) -eq 'Orbit package test fixture') {
        Remove-Item -LiteralPath $target -Recurse -ErrorAction SilentlyContinue
    }
}
