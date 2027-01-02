import { join, win32 } from 'node:path';
import { cliSearchPath, executable } from '../installed-cli';

const packageRunner = /^(npx|npm)(?:\.cmd)?$/i;

/** `npx` is how most servers are started. On Windows it is a batch file, which only a shell can run. */
export const needsLauncher = (command: string) => process.platform === 'win32' && packageRunner.test(win32.basename(command));

/**
 * The program behind `npx` or `npm`: node.exe with npm's own script. The arguments then never pass through a shell.
 * Undefined when Node.js isn't installed in the usual way.
 */
export async function packageLauncher(command: string, args: readonly string[], path = process.env.PATH ?? process.env.Path ?? '') {
  const name = packageRunner.exec(win32.basename(command))?.[1].toLowerCase();
  if (!name) return;
  const folders = cliSearchPath(path);
  for (const folder of win32.isAbsolute(command) ? [win32.dirname(command)] : folders) {
    const script = join(folder, 'node_modules', 'npm', 'bin', name + '-cli.js');
    if (!await executable(script)) continue;
    for (const place of [folder, ...folders]) {
      const node = join(place, 'node.exe');
      if (await executable(node)) return { command: node, args: [script, ...args] };
    }
  }
}
