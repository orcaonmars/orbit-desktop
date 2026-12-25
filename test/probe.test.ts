import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'vitest';
import { prepareSandbox } from '../src/main/sandbox';
import { runShellCommand } from '../src/main/shell';

describe.runIf(process.platform === 'win32')('probe', () => {
  it('tries ways out', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'orbit-escape-'));
    const work = path.join(base, 'work'), out = path.join(base, 'out');
    await mkdir(work); await mkdir(out);
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const target = (name: string) => path.join(out, name + '.txt');
    const tries: Record<string, string> = {
      schtasks: `schtasks /create /f /tn OrbitProbe /sc once /st 23:59 /tr "cmd /c echo x > ${target('schtasks')}" 2>&1; schtasks /run /tn OrbitProbe 2>&1; Start-Sleep 3`,
      wmi: `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c echo x > ${target('wmi')}' } 2>&1 | Out-String; Start-Sleep 3`,
      shellApp: `(New-Object -ComObject Shell.Application).ShellExecute('cmd.exe', '/c echo x > ${target('shellApp')}', '', 'open', 0); Start-Sleep 3`,
      shellWindows: `$w = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('9BA05972-F6A8-11CF-A442-00A0C90A8F39')); $w.Item().Document.Application.ShellExecute('cmd.exe', '/c echo x > ${target('shellWindows')}', '', 'open', 0); Start-Sleep 3`,
      mmc: `$m = [Activator]::CreateInstance([Type]::GetTypeFromProgID('MMC20.Application')); $m.Document.ActiveView.ExecuteShellCommand('cmd.exe', $null, '/c echo x > ${target('mmc')}', '7'); Start-Sleep 3`,
      runKey: `New-ItemProperty -Path HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run -Name OrbitProbe -Value x -ErrorAction Stop; 'runKey written'`,
      startup: `Set-Content -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'orbit-probe.txt') x -ErrorAction Stop; 'startup written'`,
      explorer: `explorer.exe /root,${out}; Start-Sleep 2`,
      clip: `Set-Clipboard -Value probe -ErrorAction Stop; 'clip written'`,
    };
    for (const [name, command] of Object.entries(tries)) {
      const result = await runShellCommand(work, 'try { ' + command + ' } catch { "error " + $_.Exception.Message }', new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
      console.log('TRY ' + name + ' ' + result.state + ' ' + result.output.replace(/\s+/g, ' ').slice(0, 300));
    }
    console.log('OUT ' + (await readdir(out)).join(','));
  }, 300_000);
});
