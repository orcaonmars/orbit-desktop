import { expect, it, vi } from 'vitest';
import { projectGit } from '../src/main/fleet/goal-review';

const run = vi.hoisted(() => vi.fn((_file: string, _args: string[], _options: { env: NodeJS.ProcessEnv },
  done: (error: Error | null, output: string) => void) => done(null, 'checked')));

vi.mock('node:child_process', () => ({ execFile: run }));
vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(), devNull: '\\\\.\\nul',
}));

it('uses Git’s own null path and only the four permitted Windows worker variables', async () => {
  const saved = process.env;
  try {
    process.env = {
      Path: 'tools', SYSTEMROOT: 'os', Temp: 'temp', Tmp: 'tmp',
      GIT_CONFIG_GLOBAL: 'other', GIT_DIR: 'other', GIT_ASKPASS: 'other', HOME: 'other',
    };
    await projectGit('project')(['rev-parse', '--verify', 'HEAD^{commit}']);
  } finally { process.env = saved; }
  const [file, args, options] = run.mock.calls[0];
  expect(file).toBe('git');
  expect(args).toContain('core.hooksPath=/dev/null');
  // Git before 2.44 refuses the option and so every project. The variable does the same and older Git ignores it.
  expect(args).not.toContain('--no-lazy-fetch');
  expect(options.env).toEqual({
    PATH: 'tools', SystemRoot: 'os', TEMP: 'temp', TMP: 'tmp', GIT_NO_LAZY_FETCH: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '', LC_ALL: 'C',
  });
});
