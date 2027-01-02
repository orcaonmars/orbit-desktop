import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { agentStep } from '../src/main/bridge/host';
import { reviewRequest } from '../src/main/fleet/agent-request';

vi.mock('electron', () => ({ safeStorage: {} }));

let base: string, copy: string;
const options = [{ optionId: 'y', kind: 'allow_once', name: 'Yes' }, { optionId: 'n', kind: 'reject_once', name: 'No' }];
const review = (call: object, autonomy: FleetTask['autonomy'] = 'review') => reviewRequest({ workspace: copy, autonomy, agent: { id: 'gemini', name: 'Gemini CLI' } } as FleetTask, { title: 'Do it', ...call }, options);
const diff = (path: string, newText = 'new\n', oldText: string | null = 'old\n') => ({ kind: 'edit', content: [{ type: 'diff', path: join(copy, path), oldText, newText }] });

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'orbit-review-')));
  copy = join(base, 'copy');
  await mkdir(join(copy, 'src'), { recursive: true });
  await mkdir(join(base, 'copy-other'));
  await writeFile(join(copy, 'src', 'a.ts'), 'old\n');
});
afterEach(() => rm(base, { recursive: true, force: true, maxRetries: 5 }));

it('shows the real command, its folder and what else the agent sent', async () => {
  const { approval } = await review({ title: 'Run the tests', kind: 'execute', rawInput: { command: 'npm test', cwd: join(copy, 'src'), description: 'Runs tests' } });
  expect(approval!.detail.startsWith('npm test\n\nRun the tests\n\n')).toBe(true);
  expect(approval!.detail).toContain('"cwd"');
  // A phone would hide the folder, so only the PC can say yes.
  expect(agentStep('a', approval!.ask!)).toBeUndefined();
  expect(agentStep('a', (await review({ kind: 'execute', rawInput: { command: ['npm', 'run', 'two words'] } })).approval!.ask!)).toMatchObject({ command: 'npm run "two words"' });
  // Only described, never spelled out: a person on the PC can judge it, a phone can't.
  const described = (await review({ title: 'npm run lint', kind: 'execute' })).approval!;
  expect(described.summary).toContain('by its own description');
  expect(agentStep('a', described.ask!)).toBeUndefined();
});

it('shows and checks arguments that come apart from the command', async () => {
  const run = (rawInput: object) => review({ kind: 'execute', rawInput });
  for (const command of ['npm', ['npm']]) {
    const { approval } = await run({ command, args: ['run', 'lint'] });
    expect(approval!.detail.startsWith('npm run lint')).toBe(true);
    expect(agentStep('a', approval!.ask!)).toMatchObject({ command: 'npm run lint' });
    await expect(run({ command, args: 'run lint' })).rejects.toThrow('can’t be read');
    await expect(run({ command, args: ['run', 1] })).rejects.toThrow('can’t be read');
  }
  await expect(run({ command: ['git'], args: ['push', 'origin', 'main'] })).rejects.toThrow('Publishes');
  expect((await review({ title: 'npm test', kind: 'execute', rawInput: { args: ['--other'] } })).approval!.detail).toContain('--other');
});

it('spells out hidden characters in an edit and keeps it from the phone', async () => {
  const { approval } = await review(diff('src/a.ts', 'let x\u202e = 1;\n'));
  expect(approval!.detail).toContain('⟨U+202E⟩');
  expect(agentStep('a', approval!.ask!)).toBeUndefined();
  expect(agentStep('a', (await review(diff('src/a.ts'))).approval!.ask!)!.diff).toContain('+new');
});

it('lets the task’s edit setting cover ordinary files in the copy and nothing else', async () => {
  expect(await review(diff('src/a.ts'), 'auto')).toMatchObject({ allowed: { paths: ['src/a.ts'] } });
  expect((await review({ ...diff('src/a.ts'), rawInput: { command: 'str_replace', path: 'src/a.ts' } }, 'auto')).allowed).toBeTruthy();
  for (const call of [diff('package.json'), diff('.github/workflows/ci.yml'), { ...diff('src/a.ts'), kind: 'other' }, { ...diff('src/a.ts'), rawInput: { command: 'npm test' } }, { kind: 'edit', locations: [{ path: join(copy, 'src', 'a.ts') }] },
    { kind: 'delete', locations: [{ path: join(copy, 'src', 'a.ts') }] }, { ...diff('src/a.ts'), locations: [{ path: join(copy, 'package.json') }] }]) {
    expect((await review(call, 'auto')).approval, JSON.stringify(call)).toBeTruthy();
  }
});

it('refuses what Pagoda’s own workers could not do, with a reason', async () => {
  await symlink(join(base, 'copy-other'), join(copy, 'out'), process.platform === 'win32' ? 'junction' : 'dir');
  const run = (command: unknown, more = {}) => ({ kind: 'execute', rawInput: { command, ...more } });
  const refused: [object, string][] = [
    [run('git push --force'), 'never runs'], [run('git push origin main'), 'Publishes'], [run('type .env'), 'Blocked'], [run('npm test\nshutdown /s'), 'Blocked'],
    [run('npm test', { cmd: 'npm run other' }), 'more than one command'], [run({ a: 1 }), 'can’t be read'],
    [run('npm test', { cwd: base }), 'outside'], [run(`cat ${join(base, 'copy-other', 'x')}`), 'Blocked'], [run('npm\u200b test'), 'hidden'],
    [{ kind: 'execute', title: 'x'.repeat(400) }, 'in full'], [{ kind: 'execute', title: 'format c: /y' }, 'Blocked'],
    [{ kind: 'read', locations: [{ path: join(base, 'copy-other', 'x') }] }, 'outside'], [{ kind: 'read', locations: [{ path: join(copy, '.env') }] }, 'secret'],
    [{ kind: 'read' }, 'names no file'], [{ kind: 'edit', locations: [{ path: join(copy, 'out', 'x') }] }, 'link'], [diff('.git/config'), 'secret'],
    [{ kind: 'edit', content: [{ type: 'diff', path: join(copy, 'a'), newText: 5 }] }, 'can’t be read'], [{ kind: 'switch_mode' }, 'change how it asks'], [{ kind: 'teleport' }, 'kind of request'], [{ kind: 'other', title: ' ' }, 'what it is for'],
  ];
  for (const [call, reason] of refused) await expect(review(call, 'auto'), JSON.stringify(call).slice(0, 200)).rejects.toThrow(reason);
  await expect(review(diff('src/a.ts', 'x'.repeat(200_001)))).rejects.toThrow('too long');
  // Without a way to allow only this one, nothing can be allowed.
  await expect(reviewRequest({ workspace: copy, autonomy: 'auto', agent: { id: 'gemini', name: 'G' } } as FleetTask, { title: 'x', kind: 'fetch' }, [{ optionId: 'a', kind: 'allow_always' }])).rejects.toThrow('only this request');
});
