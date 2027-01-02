// Stands in for ssh on a PC without a server: it runs what Pagoda sends in this PC's own sh. `mode` picks what goes wrong.
import { spawn, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const [mode, log, home, ...args] = process.argv.slice(2);
appendFileSync(log, JSON.stringify({ args }) + '\n');
const says = {
  key: 'Load key "C:/Users/someone/.ssh/id_private": bad permissions\nsomeone@devbox: Permission denied (publickey,password).',
  unknown: 'No ED25519 host key is known for devbox and you have requested strict checking.\nHost key verification failed.',
  changed: '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.',
  name: 'ssh: Could not resolve hostname devbox: No such host is known.',
  closed: 'ssh: connect to host devbox port 22: Connection refused',
}[mode];
if (says) {
  process.stderr.write(says + '\n');
  process.exitCode = 255;
} else {
  let sh = 'sh', path = process.env.PATH;
  if (process.platform === 'win32') {
    const git = dirname(dirname(execFileSync('where.exe', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0]));
    const bin = [join(git, 'usr', 'bin'), join(dirname(git), 'usr', 'bin')].find(folder => existsSync(join(folder, 'sh.exe')));
    sh = join(bin, 'sh.exe');
    path = bin + delimiter + path;
  }
  if (mode === 'chatty') process.stdout.write('Welcome to devbox.\nLast login: today\n');
  const child = spawn(sh, ['-s'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, env: { ...process.env, PATH: path, HOME: home, SERVER_TOKEN: 'from-the-server' } });
  if (mode === 'cut') process.stdin.once('data', data => { child.stdin.end(data.subarray(0, data.length - 40)); });
  else process.stdin.pipe(child.stdin);
  child.stdin.on('error', () => {});
  let sent = '';
  child.stdout.on('data', data => {
    // The connection breaks once the command has said something.
    if (mode === 'drop' && (sent += data).includes('begun')) { process.stdout.write(data, () => process.exit(255)); return; }
    process.stdout.write(data);
  });
  child.on('close', code => { process.exitCode = code ?? 1; process.stdin.destroy(); });
}
