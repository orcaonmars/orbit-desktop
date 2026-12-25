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
      curl: "curl.exe -sS -o NUL -w 'code %{http_code}' https://github.com 2>&1",
      gitOpenssl: "git ls-remote https://github.com/orcaonmars/orbit-desktop HEAD 2>&1",
      gitSchannel: "git -c http.sslBackend=schannel ls-remote https://github.com/orcaonmars/orbit-desktop HEAD 2>&1",
      iwr: "(Invoke-WebRequest -UseBasicParsing https://github.com).StatusCode",
      node: "node -e \"require('https').get('https://github.com', r => console.log('node ' + r.statusCode))\"",
    };

    for (const [name, command] of Object.entries(tries)) {
      const result = await runShellCommand(work, 'try { ' + command + ' } catch { "error " + $_.Exception.Message }', new AbortController().signal, () => undefined, 60_000, 65_536, sandbox);
      console.log('TRY ' + name + ' ' + result.state + ' ' + result.output.replace(/\s+/g, ' ').slice(0, 300));
    }
    console.log('OUT ' + (await readdir(out)).join(','));
  }, 300_000);
});
