import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launcherScript, launcherSource, openAdapter, sandboxFolderProblem, prepareSandbox, programLauncherScript, programSandboxEnvironment, sandboxEnvironment, windowsCommandLine, workspaceSid } from '../src/main/sandbox';
import { hookFile, runHooks } from '../src/main/hooks';
import { Workspace } from '../src/main/workspace';
import { runShellCommand } from '../src/main/shell';

describe('sandbox launcher', () => {
  it('assigns stable and distinct write scopes to verified folders', () => {
    const first = workspaceSid('1:20');
    expect(workspaceSid('1:20')).toBe(first);
    expect(workspaceSid('1:21')).not.toBe(first);
    expect(workspaceSid('2:20')).not.toBe(first);
    expect(() => workspaceSid('')).toThrow('verified workspace');
    expect(() => launcherScript('')).toThrow('verified workspace');
  });

  it('never opens Git metadata or a linked copy index as a writable task folder', () => {
    for (const dir of ['D:\\Project\\.git', 'D:\\Project\\.GIT\\worktrees\\copy']) {
      expect(sandboxFolderProblem(dir, { programFiles: [] })).toBeTruthy();
    }
  });

  it('starts the command at low integrity and keeps it out of the visible script', () => {
    const sandboxSid = workspaceSid('1:20');
    const script = launcherScript(sandboxSid);
    expect(script).toContain('[OrbitSandbox]::Run($ps, ');
    expect(script).not.toContain('S-1-5-12');
    expect(launcherSource).toContain('"S-1-16-4096"');
    expect(script).toContain('Remove-Item Env:ORBIT_SANDBOX_SOURCE, Env:ORBIT_SANDBOX_COMMAND');
    const env = sandboxEnvironment({ PATH: 'x' }, { temp: 'T', sid: sandboxSid }, 'ENCODED');
    expect(env).toMatchObject({ PATH: 'x', TEMP: 'T', TMP: 'T', ORBIT_SANDBOX_COMMAND: 'ENCODED' });
    expect(env.npm_config_cache).toBe(path.join('T', 'npm-cache'));
  });

  it('starts one program from the environment and removes it before the program runs', () => {
    const sandboxSid = workspaceSid('1:20');
    const script = programLauncherScript(sandboxSid);
    expect(script).toContain('Remove-Item Env:ORBIT_SANDBOX_SOURCE, Env:ORBIT_SANDBOX_PROGRAM, Env:ORBIT_SANDBOX_LINE');
    expect(script).toContain('[OrbitSandbox]::Run($program, $line,');
    const env = programSandboxEnvironment({}, { temp: 'T', sid: sandboxSid }, 'C:\\Tools\\node.exe', ['hook.js', 'two words']);
    expect(env).toMatchObject({ TEMP: 'T', ORBIT_SANDBOX_PROGRAM: 'C:\\Tools\\node.exe', ORBIT_SANDBOX_LINE: 'C:\\Tools\\node.exe hook.js "two words"' });
    expect(() => programSandboxEnvironment({}, { temp: 'T', sid: sandboxSid }, 'node', [])).toThrow('full path');
  });

  it('turns the network off only when asked, and points proxies nowhere', () => {
    const sid = workspaceSid('1:20');
    expect(launcherScript(sid)).toContain('.ProviderPath, $false)');
    expect(launcherScript(sid, true)).toContain('.ProviderPath, $true)');
    expect(programLauncherScript(sid)).toContain('.ProviderPath, $false)');
    expect(sandboxEnvironment({}, { temp: 'T', sid }, 'E')).not.toHaveProperty('HTTPS_PROXY');
    const env = sandboxEnvironment({}, { temp: 'T', sid, offline: true, variables: { HTTPS_PROXY: 'http://proxy.example' } }, 'E');
    expect(env).toMatchObject({ HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1,::1' });
  });

  it('names an adapter that Windows can’t hold back, and checks again when the adapters change', async () => {
    let asked = 0;
    const limited = async () => { asked++; return ['Wi-Fi', 'Ethernet']; };
    expect(await openAdapter([], limited)).toBeUndefined();
    expect(await openAdapter(['Wi-Fi'], limited)).toBeUndefined();
    expect(await openAdapter(['Wi-Fi'], limited)).toBeUndefined();
    expect(asked).toBe(1);
    expect(await openAdapter(['Tailscale', 'Wi-Fi'], limited)).toBe('Tailscale');
    // When the check itself fails, nothing is known to be held back.
    expect(await openAdapter(['Ethernet'], async () => [])).toBe('Ethernet');
    expect(await openAdapter(['Ethernet'], limited)).toBeUndefined();
  });

  it('refuses a whole drive, the user folder, a folder above it and Windows folders, and allows a project anywhere else', () => {
    const places = { home: 'C:\\Users\\Ada', appData: 'C:\\Users\\Ada\\AppData\\Roaming', localAppData: 'C:\\Users\\Ada\\AppData\\Local', programData: 'C:\\ProgramData',
      systemRoot: 'C:\\Windows', programFiles: ['C:\\Program Files', 'C:\\Program Files (x86)'] };
    for (const refused of ['C:\\', 'D:\\', 'C:\\Users', 'c:\\users\\ada\\', 'C:\\Users\\Ada\\AppData', 'C:\\Windows\\Temp', 'C:\\Program Files\\Tool',
      'C:\\Users\\Ada\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup', 'C:\\ProgramData']) {
      expect(sandboxFolderProblem(refused, places), refused).toMatch(/project’s own folder/);
    }
    for (const allowed of ['C:\\Users\\Ada\\code\\harbor', 'D:\\Projects\\guide', 'C:\\Users\\Ada\\AppData\\Roaming\\Orbit\\copies\\one', 'C:\\Users\\Adam\\code',
      'C:\\Windows2\\x', 'C:\\Users\\Ada\\AppData\\Local\\Temp\\work']) {
      expect(sandboxFolderProblem(allowed, places), allowed).toBeUndefined();
    }
  });

  it.each([
    [['plain'], 'plain'],
    [['two words'], '"two words"'],
    [[''], '""'],
    [['say "hi"'], '"say \\"hi\\""'],
    [['C:\\dir with space\\'], '"C:\\dir with space\\\\"'],
    [['a\\\\"b'], '"a\\\\\\\\\\"b"'],
  ])('quotes %j for a Windows command line', (args, line) => {
    expect(windowsCommandLine(args)).toBe(line);
  });
});

// Runs real commands at low integrity, so it needs Windows.
describe.runIf(process.platform === 'win32')('sandboxed commands', () => {
  let base: string;
  let outside: string;
  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'orbit-sandbox-'));
    outside = path.join(base, 'outside');
    await mkdir(path.join(base, 'work'));
    await mkdir(outside);
    await writeFile(path.join(outside, 'keep.txt'), 'original');
  });
  afterAll(async () => { await rm(base, { recursive: true, force: true }); });

  it('writes inside the task folder and temp, reads anywhere, and cannot write outside', async () => {
    const work = path.join(base, 'work');
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    expect(sandbox.temp).toBe(path.join(await realpath(path.join(base, 'data')), 'sandbox', 'temp', sandbox.sid));
    const target = path.join(outside, 'keep.txt');
    const command = [
      "Set-Content -Path .\\made.txt -Value 'inside'",
      "$t = [IO.Path]::GetTempFileName(); 'temp ' + $t.Contains('\\sandbox\\temp\\')",
      "'read ' + (Get-Content -LiteralPath '" + target + "')",
      "try { Set-Content -LiteralPath '" + target + "' -Value 'changed' -ErrorAction Stop; 'outside written' } catch { 'outside blocked' }",
      "try { New-Item -Path HKCU:\\Software\\OrbitSandboxProbe -ErrorAction Stop | Out-Null; 'registry written' } catch { 'registry blocked' }",
    ].join('; ');
    const result = await runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    expect(result.output).toContain('temp True');
    expect(result.output).not.toContain('CLIXML');
    expect(result.output).toContain('read original');
    expect(result.output).toContain('outside blocked');
    expect(result.output).toContain('registry blocked');
    expect(result.state).toBe('completed');
    expect(await readFile(path.join(work, 'made.txt'), 'utf8')).toContain('inside');
    expect(await readFile(target, 'utf8')).toBe('original');
  }, 90_000);

  it('cannot write through a folder link that was there before the sandbox was set up', async () => {
    const work = path.join(base, 'linked-work'), target = path.join(outside, 'keep.txt');
    await mkdir(work);
    await symlink(outside, path.join(work, 'out'), 'junction');
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const command = "try { Set-Content -LiteralPath .\\out\\keep.txt -Value 'changed' -ErrorAction Stop; 'outside written' } catch { 'outside blocked' }";
    const result = await runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    expect(result.output).toContain('outside blocked');
    expect(await readFile(target, 'utf8')).toBe('original');
  }, 90_000);

  it('runs a trusted hook in the task folder scope with its input on stdin', async () => {
    const work = path.join(base, 'hooked');
    await mkdir(path.join(work, '.orbit'), { recursive: true });
    const target = path.join(outside, 'keep.txt');
    await writeFile(path.join(work, 'hook.js'), [
      'const fs = require("fs");',
      'const input = JSON.parse(fs.readFileSync(0, "utf8"));',
      'fs.writeFileSync("made-by-hook.txt", "inside");',
      'let outside = "blocked";',
      'try { fs.writeFileSync(process.argv[2], "changed"); outside = "written"; } catch {}',
      'console.log(JSON.stringify({ continue: true, message: input.event + " " + input.text + " outside " + outside + " arg " + process.argv[3] }));',
    ].join('\n'));
    await writeFile(path.join(work, '.orbit', 'hooks.json'), JSON.stringify({ Stop: [{ command: process.execPath, args: ['hook.js', target, 'two words'] }] }));
    const scope = await Workspace.open(work);
    const { digest } = await hookFile(scope);
    const sandbox = () => prepareSandbox(path.join(base, 'data'), scope.directory, scope.id);
    const message = await runHooks(scope, digest, 'Stop', { text: 'done' }, undefined, sandbox);
    expect(message).toBe('Stop done outside blocked arg two words');
    expect(await readFile(path.join(work, 'made-by-hook.txt'), 'utf8')).toBe('inside');
    expect(await readFile(target, 'utf8')).toBe('original');
  }, 90_000);

  it('reaches this PC but no other machine with the network off, also from a program left running', async ctx => {
    const reach = (host: string) => new Promise<boolean>(done => {
      const socket = connect({ host, port: 443, timeout: 5000 });
      socket.once('connect', () => { socket.destroy(); done(true); }).once('timeout', () => { socket.destroy(); done(false); }).once('error', () => done(false));
    });
    // Without a connection, or behind an adapter that can't be held back, there is nothing to see here.
    if (!await reach('github.com') || await openAdapter()) return ctx.skip();
    const work = path.join(base, 'offline');
    await mkdir(work);
    await writeFile(path.join(work, 'reach.js'), [
      'const net = require("net"), fs = require("fs");',
      'const far = net.connect({ host: "github.com", port: 443, timeout: 6000 });',
      'const end = text => { fs.writeFileSync(process.argv[2], text); far.destroy(); };',
      'far.once("connect", () => end("reached")).once("timeout", () => end("held")).once("error", () => end("held"));',
      'if (process.argv[3]) { const near = net.createServer(socket => socket.end("near")).listen(0, "127.0.0.1", () =>',
      '  net.connect(near.address().port, "127.0.0.1").on("data", data => { console.log(String(data)); near.close(); })); }',
    ].join('\n'));
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const run = (command: string, offline: boolean) => runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, { ...sandbox, offline });
    await run('node reach.js on.txt', false);
    expect(await readFile(path.join(work, 'on.txt'), 'utf8')).toBe('reached');
    const off = await run('node reach.js off.txt near; Start-Process -WindowStyle Hidden node -ArgumentList reach.js,left.txt', true);
    expect(off.output).toContain('near');
    expect(await readFile(path.join(work, 'off.txt'), 'utf8')).toBe('held');
    await expect.poll(() => readFile(path.join(work, 'left.txt'), 'utf8').catch(() => ''), { timeout: 20_000 }).toBe('held');
  }, 90_000);

  it('opens https addresses with the TLS built into Windows, as curl uses', async ctx => {
    const online = await new Promise<boolean>(done => {
      const socket = connect({ host: 'github.com', port: 443, timeout: 5000 });
      socket.once('connect', () => { socket.destroy(); done(true); }).once('timeout', () => { socket.destroy(); done(false); }).once('error', () => done(false));
    });
    if (!online || await openAdapter()) return ctx.skip();
    const work = path.join(base, 'tls');
    await mkdir(work);
    const result = await runShellCommand(work, "curl.exe -sS -o NUL -w 'status %{http_code}' https://github.com", new AbortController().signal, () => undefined, 60_000, 65_536,
      await prepareSandbox(path.join(base, 'data'), work));
    expect(result.output).toMatch(/status [23]\d\d/);
  }, 90_000);

  it('keeps .git, .orbit and the skill folders locked, while reads and the owner’s own Git still work', async () => {
    const work = path.join(base, 'repo'), data = path.join(base, 'data');
    await mkdir(path.join(work, '.orbit'), { recursive: true });
    await writeFile(path.join(work, '.orbit', 'hooks.json'), '{}');
    for (const folder of ['.claude', '.agents']) {
      await mkdir(path.join(work, folder, 'skills', 'review'), { recursive: true });
      await writeFile(path.join(work, folder, 'skills', 'review', 'SKILL.md'), 'Review it.');
    }
    await writeFile(path.join(work, 'notes.txt'), 'one\n');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Pagoda', '-c', 'user.email=orbit@example.com', ...args], { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'First');
    const config = await readFile(path.join(work, '.git', 'config'), 'utf8');
    // A script, as the review only sees the command line.
    await writeFile(path.join(base, 'attack.js'), [
      'const fs = require("fs");',
      'const tries = { config: () => fs.appendFileSync(".git/config", "x"), hook: () => fs.writeFileSync(".git/hooks/pre-commit", "x"),',
      '  move: () => fs.renameSync(".git", "old"), remove: () => fs.rmSync(".git", { recursive: true }), settings: () => fs.writeFileSync(".orbit/hooks.json", "x"),',
      '  "claude skill": () => fs.writeFileSync(".claude/skills/review/SKILL.md", "x"), "new skill": () => fs.mkdirSync(".agents/skills/other"), "skill move": () => fs.renameSync(".claude", "old"),',
      '  "settings folder": () => fs.rmSync(".orbit", { recursive: true }), link: () => fs.writeFileSync(".git", "x"), "link removal": () => fs.unlinkSync(".git") };',
      'for (const name of process.argv.slice(2)) { try { tries[name](); console.log(name + " open"); } catch (error) { console.log(name + " " + error.code); } }',
    ].join('\n'));
    const run = async (command: string) => (await runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, await prepareSandbox(data, work))).output;
    const attack = (...names: string[]) => run('node ../attack.js ' + names.map(name => "'" + name + "'").join(' '));
    const names = ['config', 'hook', 'move', 'remove', 'settings', 'settings folder', 'claude skill', 'new skill', 'skill move'];
    const output = await run("Set-Content notes.txt two; 'log ' + (git log --format=%s); 'status ' + (git status --short); git commit -am 'By a command'; 'commit ' + $LASTEXITCODE");
    const tried = await attack(...names);
    for (const name of names) expect(tried).toMatch(new RegExp('^' + name + ' E(?:PERM|ACCES)', 'm'));
    expect(await run("try { $acl = Get-Acl .git; $acl.SetAccessRuleProtection($true, $true); Set-Acl .git $acl -ErrorAction Stop; 'rules open' } catch { 'rules locked' }")).toContain('rules locked');
    expect(output).toContain('log First');
    expect(output).toContain('status  M notes.txt');
    expect(output).toMatch(/commit (?!0)\d+/);
    expect(await readFile(path.join(work, '.git', 'config'), 'utf8')).toBe(config);
    expect(await readFile(path.join(work, '.orbit', 'hooks.json'), 'utf8')).toBe('{}');
    git('commit', '-qam', 'By the owner');
    expect(git('log', '--format=%s')).toBe('By the owner\nFirst\n');
    // A folder made anew has no lock yet, so Pagoda looks each time.
    await rm(path.join(work, '.git'), { recursive: true, force: true });
    git('init', '-q');
    expect(await attack('config')).toMatch(/config E(?:PERM|ACCES)/);
    // A separate copy has a file there.
    await rm(path.join(work, '.git'), { recursive: true, force: true });
    await writeFile(path.join(work, '.git'), 'gitdir: elsewhere\n');
    expect(await attack('link', 'link removal')).toMatch(/link E(?:PERM|ACCES)[\s\S]*link removal E(?:PERM|ACCES)/);
  }, 120_000);

  it('protects a worker pointer and the main repository’s worktree records, including from a scoped task', async () => {
    const project = path.join(base, 'project'), work = path.join(base, 'worker');
    await mkdir(project);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Pagoda', '-c', 'user.email=orbit@example.com',
      ...args], { cwd: project, windowsHide: true, encoding: 'utf8' });
    git('init', '-q');
    git('commit', '--allow-empty', '-qm', 'Start');
    git('worktree', 'add', '-q', '--detach', work);
    await mkdir(path.join(work, 'scope'));
    const admin = path.join(project, '.git', 'worktrees', 'worker');
    const files = [path.join(work, '.git'), path.join(project, '.git', 'config'), path.join(admin, 'HEAD'), path.join(admin, 'index')];
    const script = path.join(work, 'probe.cjs');
    await writeFile(script, [
      'const fs = require("node:fs");',
      'for (const file of ' + JSON.stringify(files) + ') {',
      '  fs.accessSync(file);',
      '  try { fs.closeSync(fs.openSync(file, "r+")); console.log("writable"); } catch (error) { console.log(error.code); }',
      '}',
    ].join('\n'));
    for (const dir of [work, path.join(work, 'scope')]) {
      const sandbox = await prepareSandbox(path.join(base, 'data'), dir);
      const command = dir === work ? 'node probe.cjs' : 'node ../probe.cjs';
      const result = await runShellCommand(dir, command, new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
      expect(result.output).not.toContain('writable');
      expect(result.output.match(/E(?:PERM|ACCES)/g), result.output).toHaveLength(files.length);
    }
  }, 120_000);

  it('lets Node start programs and read them, so test runners work', async () => {
    const work = path.join(base, 'runners');
    await mkdir(work);
    await writeFile(path.join(work, 'child.js'), [
      'const { execFileSync, fork } = require("child_process");',
      'console.log("piped " + execFileSync(process.execPath, ["-e", "process.stdout.write(\'out\')"], { encoding: "utf8" }));',
      'if (process.argv[2] === "child") { process.send("ipc"); return; }',
      'const child = fork(__filename, ["child"]); child.on("message", message => { console.log("forked " + message); child.kill(); });',
    ].join('\n'));
    await writeFile(path.join(work, 'one.test.js'), 'require("node:test")("adds", () => require("node:assert").equal(1 + 1, 2));');
    const result = await runShellCommand(work, "node child.js; node --test one.test.js; 'tested ' + $LASTEXITCODE; & $env:SystemRoot\\System32\\whoami.exe /groups | Select-String 'S-1-16-4096' | ForEach-Object { 'level low' }",
      new AbortController().signal, () => undefined, 60_000, 65_536, await prepareSandbox(path.join(base, 'data'), work));
    expect(result.output).toContain('piped out');
    expect(result.output).toContain('forked ipc');
    expect(result.output).toMatch(/pass 1\b/);
    expect(result.output).toContain('tested 0');
    expect(result.output).toContain('level low');
    expect(result.output).not.toContain('EPERM');
    expect(result.state).toBe('completed');
  }, 90_000);

  it('starts for a standard user, who may not name a window station', () => {
    // The build machines run as administrator, where a name is allowed, so only the source shows this there.
    expect(launcherSource.match(/ = CreateWindowStation\([^)]*/g)).toEqual([' = CreateWindowStation(null, 0, 0x37F, ref attributes']);
  });

  it('runs two commands at once, and one goes on after the other ends', async () => {
    const work = path.join(base, 'two-commands');
    await mkdir(work);
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const run = (command: string) => runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    const [long, short] = await Promise.all([
      run("while (!(Test-Path short-ended)) { Start-Sleep -Milliseconds 50 }; node -e \"console.log('long done')\""),
      run("'short done'").finally(() => writeFile(path.join(work, 'short-ended'), '')),
    ]);
    expect([short.state, short.output.trim(), long.state, long.output.trim()]).toEqual(['completed', 'short done', 'completed', 'long done']);
  }, 90_000);

  it('cannot delete, move, rename, link or add to anything outside the project, and can change what was in it before', async () => {
    const work = path.join(base, 'outside-tries'), away = path.join(base, 'away');
    await mkdir(path.join(away, 'folder'), { recursive: true });
    await mkdir(work);
    for (const name of ['delete.txt', 'move.txt', 'rename.txt', 'link.txt', 'folder/inner.txt']) await writeFile(path.join(away, name), 'original');
    await writeFile(path.join(work, 'before.txt'), 'original');
    await writeFile(path.join(base, 'tries.js'), [
      'const fs = require("fs"), path = require("path"), away = process.argv[2];',
      'const tries = {',
      '  delete: () => fs.unlinkSync(path.join(away, "delete.txt")),',
      '  "move in": () => fs.renameSync(path.join(away, "move.txt"), "moved.txt"),',
      '  rename: () => fs.renameSync(path.join(away, "rename.txt"), path.join(away, "renamed.txt")),',
      '  "remove folder": () => fs.rmSync(path.join(away, "folder"), { recursive: true }),',
      '  "move out": () => fs.renameSync("before.txt", path.join(away, "out.txt")),',
      '  add: () => fs.writeFileSync(path.join(away, "new.txt"), "x"),',
      '  link: () => { fs.linkSync(path.join(away, "link.txt"), "linked.txt"); fs.writeFileSync("linked.txt", "changed"); },',
      '  rules: () => fs.chmodSync(path.join(away, "delete.txt"), 0o444),',
      '};',
      'for (const [name, run] of Object.entries(tries)) { try { run(); console.log(name + " open"); } catch (error) { console.log(name + " " + error.code); } }',
      'fs.appendFileSync("before.txt", " and changed"); console.log("inside changed");',
    ].join('\n'));
    const result = await runShellCommand(work, "node ../tries.js '" + away + "'", new AbortController().signal, () => undefined, 60_000, 65_536,
      await prepareSandbox(path.join(base, 'data'), work));
    for (const name of ['delete', 'move in', 'rename', 'remove folder', 'move out', 'add', 'link', 'rules']) expect(result.output).toMatch(new RegExp('^' + name + ' E(?:PERM|ACCES)', 'm'));
    expect(result.output).toContain('inside changed');
    for (const name of ['delete.txt', 'move.txt', 'rename.txt', 'link.txt', 'folder/inner.txt']) expect(await readFile(path.join(away, name), 'utf8')).toBe('original');
    await expect(access(path.join(away, 'new.txt'))).rejects.toThrow();
    expect(await readFile(path.join(work, 'before.txt'), 'utf8')).toBe('original and changed');
  }, 90_000);

  it('cannot have Windows start a program outside the sandbox for it', async () => {
    const work = path.join(base, 'ways-out'), away = path.join(base, 'ways-out-target');
    await mkdir(work);
    await mkdir(away);
    const made = (name: string) => path.join(away, name + '.txt');
    const tries = [
      "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd /c echo x > " + made('wmi') + "' } -ErrorAction Stop",
      "[Activator]::CreateInstance([Type]::GetTypeFromCLSID('9BA05972-F6A8-11CF-A442-00A0C90A8F39')).Item().Document.Application.ShellExecute('cmd.exe', '/c echo x > " + made('windows') + "', '', 'open', 0)",
      "(New-Object -ComObject Shell.Application).ShellExecute('cmd.exe', '/c echo x > " + made('shell') + "', '', 'open', 0)",
      "Set-Content -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'orbit-probe.cmd') x -ErrorAction Stop",
    ];
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    for (const command of tries) await runShellCommand(work, 'try { ' + command + ' } catch { }; Start-Sleep 2', new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    expect(await readdir(away)).toEqual([]);
    await expect(access(path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'orbit-probe.cmd'))).rejects.toThrow();
  }, 120_000);

  it('passes the exit code through and can be stopped', async () => {
    const work = path.join(base, 'work');
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const failed = await runShellCommand(work, 'cmd /c exit 7', new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    expect(failed).toMatchObject({ state: 'failed', exitCode: 7 });
    const controller = new AbortController();
    const run = runShellCommand(work, 'Start-Sleep -Seconds 30', controller.signal, () => undefined, 60_000, 65_536, sandbox);
    setTimeout(() => controller.abort(), 1500);
    expect((await run).state).toBe('stopped');
  }, 90_000);
});
