import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { updateConfig } from '../scripts/update-feed.mjs';

// Compile the production launcher with a tiny non-executable payload. Every invocation is
// fixture-scoped: no user profile, installed program, real registry key, app launch or release.
it.runIf(process.platform === 'win32')('updates only a marked per-user fixture and preserves its data', async () => {
  const stage = await mkdtemp(join(tmpdir(), 'orbit-update-test-'));
  const root = join(stage, 'package-smoke-' + randomUUID().replaceAll('-', ''));
  const install = join(root, 'Programs', 'Orbit');
  const setup = join(stage, 'Setup.exe');
  const options = { cwd: stage, windowsHide: true, timeout: 20_000, encoding: 'utf8' };
  function run(program, args, code = 0) {
    const result = spawnSync(program, args, options);
    expect(result.status, result.error?.message ?? (result.stdout || '') + (result.stderr || '')).toBe(code);
  }
  const windows = process.env.SystemRoot;
  const mount = ['--package-test', root];
  const update = [...mount, '--updated', '/S', '--force-run'];
  try {
    await mkdir(join(root, 'user-data'), { recursive: true });
    await writeFile(join(root, '.orbit-fixture'), 'Orbit package test fixture');
    await writeFile(join(root, 'user-data', 'sentinel'), 'keep');
    await mkdir(join(stage, 'payload', 'resources', 'app', 'dist', 'main'), { recursive: true });
    await writeFile(join(stage, 'payload', 'resources', 'app', 'dist', 'main', 'index.cjs'), '');
    await writeFile(join(stage, 'payload', 'resources', 'app-update.yml'), updateConfig);
    await writeFile(join(stage, 'payload', 'Orbit.exe'), 'fixture');
    await writeFile(join(stage, 'Uninstall.exe'), 'fixture');
    run(join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command',
      "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory('payload', 'payload.zip')",
    ]);
    run(join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
      '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/define:SETUP', '/out:Setup.exe',
      '/reference:System.IO.Compression.dll', '/reference:System.Windows.Forms.dll', '/reference:Microsoft.CSharp.dll',
      '/resource:payload.zip,OrbitPayload', '/resource:Uninstall.exe,OrbitUninstaller', resolve('packaging/Launcher.cs'),
    ]);
    run(setup, [...mount, '--verify-package']);
    run(setup, update, 1);

    // An earlier update left a replaced copy because Windows briefly held its Orbit.exe.
    // Install retries through a short lock and removes it; look-alike folders stay.
    const programs = join(root, 'Programs');
    const stale = join(programs, 'Orbit-previous-' + randomUUID().replaceAll('-', ''));
    const unmarked = join(programs, 'Orbit-previous-' + randomUUID().replaceAll('-', ''));
    const unnamed = join(programs, 'Orbit-previous-keep');
    for (const folder of [stale, unmarked, unnamed]) await mkdir(folder, { recursive: true });
    await writeFile(join(stale, 'Orbit.exe'), 'replaced');
    await writeFile(join(stale, '.orbit-install'), 'Orbit Desktop');
    await writeFile(join(unmarked, 'notes.txt'), 'not Orbit');
    await writeFile(join(unnamed, '.orbit-install'), 'Orbit Desktop');
    const holder = spawn(join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
      "$f = [IO.File]::Open($env:ORBIT_LOCKED, 'Open', 'Read', 'None'); 'locked'; Start-Sleep -Milliseconds 1500; $f.Close()"],
    { env: { ...process.env, ORBIT_LOCKED: join(stale, 'Orbit.exe') }, windowsHide: true });
    await new Promise((ready, fail) => { holder.stdout.on('data', ready); holder.on('exit', fail); });
    run(setup, mount);
    await new Promise(done => holder.exitCode === null ? holder.on('exit', done) : done());
    await expect(access(stale)).rejects.toThrow();
    await access(join(unmarked, 'notes.txt'));
    await access(join(unnamed, '.orbit-install'));
    expect(await readFile(join(install, '.orbit-install'), 'utf8')).toBe('Orbit Desktop');
    run(setup, [...mount, '--updated'], 2);
    await writeFile(join(install, 'Orbit.exe'), 'previous');
    run(setup, update);
    expect(await readFile(join(install, 'Orbit.exe'), 'utf8')).toBe('fixture');
    expect((await readdir(programs)).sort()).toEqual(['Orbit', 'Orbit-previous-keep', unmarked.slice(programs.length + 1)].sort());
    expect(await readFile(join(install, 'resources', 'app-update.yml'), 'utf8')).toBe(updateConfig);
    expect(await readFile(join(root, 'user-data', 'sentinel'), 'utf8')).toBe('keep');
    await writeFile(join(install, '.orbit-install'), 'not Orbit');
    run(setup, update, 1);
    expect(await readFile(join(install, '.orbit-install'), 'utf8')).toBe('not Orbit');
  } finally { await rm(stage, { recursive: true, force: true, maxRetries: 5 }); }
}, 60_000);
