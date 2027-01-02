import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { FleetTask } from '../../src/fleet-types';
import { setNeverRun } from '../../src/main/danger';
import { FleetService } from '../../src/main/fleet/service';

const fixture = resolve('test/fixtures/acp-agent.mjs');
/** Real programs start and end here, so a busy PC needs more than the usual time. */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const slow = { timeout: 30_000, interval: 50 };
let secret = '';
export let base: string, root: string, data: string, log: string, fleet: FleetService;
export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
export const service = () => new FleetService({ directory: data, userData: data, secrets: { read: async () => secret, store: async (_id, value) => { secret = value; }, forget: async () => undefined } });
export const task = () => fleet.snapshot().tasks[0];
export const entries = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, never>);
export const logged = async (key: string) => (await entries()).filter(item => key in item).map(item => item[key]) as unknown[];
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const until = (check: () => unknown) => vi.waitFor(check, slow);

/** Puts a program on the PATH the way npm does, so Pagoda finds it like the real one. */
export async function install(program: string, fixture: string, ...first: string[]) {
  const bin = join(base, 'bin');
  // The agent and the exec provider must resolve the same npm entry on Windows.
  const entry = program === 'codex' ? ['@openai', 'codex', 'bin', 'codex.js'] : [program, 'cli.js'];
  const script = join(bin, 'node_modules', ...entry);
  await mkdir(dirname(script), { recursive: true });
  await writeFile(script, `process.argv.splice(2, 0, ...${JSON.stringify(first)}); void import(${JSON.stringify(pathToFileURL(resolve(fixture)).href)});\n`);
  await writeFile(join(bin, program + '.cmd'), `SET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\${entry.join('\\')}" %*\r\n`);
  if (process.platform !== 'win32') {
    await writeFile(join(bin, program), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    await chmod(join(bin, program), 0o755);
  }
  vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
}
export async function start(mode: string, input: Record<string, unknown> = {}) {
  const quote = (path: string) => '"' + path + '"';
  const agents = await fleet.addAgent({ name: 'Test agent', command: [quote(process.execPath), quote(fixture), mode, quote(log)].join(' ') }, async () => true);
  return fleet.createTask({ goal: 'Tidy the notes', agent: agents.at(-1)!.id, workspace: root, separate: true, ...input });
}
export const waits = () => until(() => expect(task().approval).toBeTruthy());
export const ended = (status: FleetTask['status']) => until(() => expect(task()).toMatchObject({ status }));

beforeEach(async () => {
  secret = '';
  base = await realpath(await mkdtemp(join(tmpdir(), 'orbit-agents-')));
  [root, data, log] = [join(base, 'project'), join(base, 'data'), join(base, 'log.jsonl')];
  await mkdir(root);
  await mkdir(data);
  git(root, 'init', '--quiet', '--initial-branch=main');
  for (const [name, value] of [['user.name', 'Orcaonmars'], ['user.email', '338427511+orcaonmars@users.noreply.github.com'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(root, 'config', name, value);
  await writeFile(join(root, 'notes.md'), 'notes\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'Start');
  fleet = service();
  await fleet.start();
});
/** Another Pagoda on the same data, as after a restart. */
export async function restart() {
  await fleet.dispose();
  fleet = service();
  await fleet.start();
}
afterEach(async () => {
  setNeverRun(undefined);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fleet.dispose();
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
