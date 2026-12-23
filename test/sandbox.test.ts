import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launcherScript, prepareSandbox, programLauncherScript, programSandboxEnvironment, sandboxEnvironment, windowsCommandLine, workspaceSid } from '../src/main/sandbox';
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

  it('restricts writes to the sandbox SID and keeps the command out of the visible script', () => {
    const sandboxSid = workspaceSid('1:20');
    const script = launcherScript(sandboxSid);
    expect(script).toContain("'" + sandboxSid + "', 'S-1-5-12', 'S-1-1-0'");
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

// Runs real commands under the restricted token, so it needs Windows.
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
