import { execFileSync, spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import { vi } from 'vitest';

const freePort = () => new Promise<number>(resolve => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

/** A real sshd on this computer with keys of its own. It never touches the account's own ssh files. */
export async function realServer(base: string) {
  const at = (name: string) => join(base, 'ssh', name), bin = join(base, 'bin');
  await mkdir(join(base, 'ssh'), { mode: 0o700 });
  await mkdir(bin, { recursive: true });
  for (const name of ['host', 'user', 'stranger']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', at(name)]);
  await copyFile(at('user.pub'), at('authorized'));
  const port = await freePort();
  await writeFile(at('sshd_config'), ['ListenAddress 127.0.0.1', 'Port ' + port, 'HostKey ' + at('host'), 'AuthorizedKeysFile ' + at('authorized'), 'PidFile none',
    'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', ''].join('\n'));
  const knownAs = async (key: string) => `[127.0.0.1]:${port} ` + (await readFile(at(key + '.pub'), 'utf8')).trim() + '\n';
  await writeFile(at('known'), await knownAs('host'));
  await writeFile(at('wrong'), await knownAs('stranger'));
  await writeFile(at('none'), '');
  const host = (name: string, key: string, hosts: string, to = port) => [`Host ${name}`, 'HostName 127.0.0.1', 'Port ' + to, 'User ' + userInfo().username, 'IdentitiesOnly yes', 'IdentityAgent none',
    'IdentityFile ' + at(key), 'UserKnownHostsFile ' + at(hosts), 'GlobalKnownHostsFile /dev/null', 'StrictHostKeyChecking ask'].join('\n  ');
  await writeFile(at('config'), [host('devbox', 'user', 'known'), host('refused', 'stranger', 'known'), host('unknown', 'user', 'none'), host('changed', 'user', 'wrong'), host('closed', 'user', 'known', await freePort()), ''].join('\n'));
  await writeFile(join(bin, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${at('config')}' "$@"\n`);
  await chmod(join(bin, 'ssh'), 0o755);
  vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
  const server = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', at('sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  await new Promise<void>((resolve, reject) => {
    server.stderr.on('data', data => { if ((said += data).includes('Server listening')) resolve(); });
    server.once('error', reject);
    server.once('exit', () => reject(new Error('sshd ended: ' + said)));
  });
  return { stop: () => { server.kill(); }, secret: await readFile(at('user'), 'utf8') };
}
