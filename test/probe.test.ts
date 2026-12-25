import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'vitest';
import { prepareSandbox } from '../src/main/sandbox';
import { runShellCommand } from '../src/main/shell';

describe.runIf(process.platform === 'win32')('probe', () => {
  it('reports what works at low integrity', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'orbit-probe-'));
    const work = path.join(base, 'work');
    await mkdir(work);
    const sandbox = await prepareSandbox(path.join(base, 'data'), work);
    const command = [
      "'curl ' + (curl.exe -sS -o NUL -w '%{http_code}' https://github.com 2>&1)",
      "'git ' + ((git ls-remote https://github.com/orcaonmars/orbit-desktop HEAD 2>&1) -join ' ')",
      "'npm ' + ((npm --version 2>&1) -join ' ')",
      "'icacls ' + ((icacls . 2>&1) -join ' | ')",
      "'whoami ' + ((whoami /groups 2>&1 | Select-String 'Mandatory') -join ' ')",
    ].join('; ');
    const result = await runShellCommand(work, command, new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
    console.log('PROBE\n' + result.state + '\n' + result.output);
  }, 120_000);
});
