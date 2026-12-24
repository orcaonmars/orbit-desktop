// Stands in for ssh: runs Git's own server side on a folder of this test instead of on another computer.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [, , base, ...args] = process.argv;
const [, service, path] = /^(git-(?:upload|receive)-pack) '(.+)'$/.exec(args.at(-1)) ?? [];
appendFileSync(join(base, 'ssh.log'), service + ' ' + path + '\n');
if (!service || existsSync(join(base, 'offline')) || (service === 'git-receive-pack' && existsSync(join(base, 'read-only')))) {
  process.stderr.write('ERROR: Permission to ' + path + ' denied.\n');
  process.exitCode = 128;
} else spawn('git', [service.slice(4), join(base, path)], { stdio: 'inherit' }).on('close', code => { process.exitCode = code ?? 1; });
