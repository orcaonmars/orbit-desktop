import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverRules, projectNotes, ruleText } from '../src/main/commands';
import { hookFile, parseHooks, runHooks } from '../src/main/hooks';
import { Workspace } from '../src/main/workspace';
import { reasoning } from '../src/main/provider';
import { forkChat, modelKey, optionsFor, permissionFor, selectedModel } from '../src/preferences';
import type { Connection, Thread } from '../src/shared';

let dir: string;
let scope: Workspace;
const agent: Thread = { id: 'a', title: 'Demo', updated: 0, mode: 'plan', messages: [] };
const model: Connection = { kind: 'openai', id: 'site', name: 'Demo', model: 'gpt-5', url: '' };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-prefs-'));
  await mkdir(join(dir, '.git'));
  await mkdir(join(dir, 'project', '.orbit'), { recursive: true });
  scope = await Workspace.open(join(dir, 'project'));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });

it('uses parent notes down to the checked folder, filters globs and honors toggles', async () => {
  await writeFile(join(dir, 'AGENTS.md'), 'Top level');
  await writeFile(join(scope.directory, 'ORBIT.md'), '---\npaths:\n  - "src/**/*.ts"\n  - test/*.ts\n---\nType rules');
  const data = join(dir, 'settings');
  const rules = await discoverRules(data, scope);
  expect(rules.map(rule => rule.name)).toEqual(['../AGENTS.md', 'ORBIT.md']);
  expect(await projectNotes(data, scope)).not.toContain('Type rules');
  expect(await projectNotes(data, scope, [rules[0].id], ['src/main/test.ts'])).toBe('Project notes from ORBIT.md:\nType rules');
  expect(ruleText('---\npaths: [docs/**, *.md]\n---\nHello').paths).toEqual(['docs/**', '*.md']);
});

it('requires explicit trust, sends JSON, blocks a tool and continues at Stop', async () => {
  const command = process.execPath;
  const file = join(scope.directory, '.orbit', 'hooks.json');
  const args = ['-e', 'const data=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify({block:data.tool==="write_file",continue:data.event==="Stop",message:"Check results"}))'];
  await writeFile(file, JSON.stringify({ PreToolUse: [{ command, args }], Stop: [{ command, args }] }));
  const { digest } = await hookFile(scope);
  expect(digest).toHaveLength(64);
  const call = { tool: 'write_file' };
  expect(await runHooks(scope, undefined, 'PreToolUse', call)).toBeUndefined();
  await expect(runHooks(scope, digest, 'PreToolUse', call)).rejects.toThrow('blocked');
  expect(await runHooks(scope, digest, 'Stop', {})).toBe('Check results');
  await writeFile(file, '{}');
  await expect(runHooks(scope, digest, 'PreToolUse', call)).rejects.toThrow('changed');
});

it('stops the remaining hooks when trust is revoked while they run', async () => {
  const marker = join(scope.directory, 'second-ran.txt');
  const first = ['-e', 'console.log("{}")'];
  const second = ['-e', `require("fs").writeFileSync(${JSON.stringify(marker)}, "x"); console.log("{}")`];
  await writeFile(join(scope.directory, '.orbit', 'hooks.json'), JSON.stringify({
    PreToolUse: [{ command: process.execPath, args: first }, { command: process.execPath, args: second }],
  }));
  const { digest } = await hookFile(scope);
  let trust: string | undefined = digest;
  let calls = 0;
  const live = () => { calls++; if (calls > 2) trust = undefined; return trust; };
  await expect(runHooks(scope, live, 'PreToolUse', { tool: 'read_file' })).rejects.toThrow('no longer trusted');
  expect(calls).toBe(3);
  expect(existsSync(marker)).toBe(false);
});

it('invalidates trust if a referenced workspace script changes without a config edit', async () => {
  const file = join(scope.directory, '.orbit', 'check.cjs');
  await writeFile(file, 'process.exit(0)');
  await writeFile(join(scope.directory, '.orbit', 'hooks.json'), JSON.stringify({
    Stop: [{ command: process.execPath, args: ['.orbit/check.cjs'] }],
  }));
  const { digest } = await hookFile(scope);
  await writeFile(file, 'process.exit(1)');
  await expect(runHooks(scope, digest, 'Stop', {})).rejects.toThrow('changed');
});

it('stops slow hooks and rejects invalid timeout values', async () => {
  expect(() => parseHooks('{"Stop":[{"command":"test","timeout":0}]}')).toThrow();
  await writeFile(join(scope.directory, '.orbit', 'hooks.json'), JSON.stringify({
    Stop: [{ command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], timeout: 120 }],
  }));
  await expect(runHooks(scope, (await hookFile(scope)).digest, 'Stop', {})).rejects.toThrow('timeout');
});

it('keeps model choices and effort local to the conversation and provider', () => {
  const options = optionsFor({ plan: 'gpt-5-mini', effort: { [modelKey('site', 'gpt-5-mini')]: 'high' } });
  const plan = selectedModel({ ...agent, options }, model);
  expect(plan.model).toBe('gpt-5-mini');
  expect(reasoning(plan)).toEqual({ reasoning_effort: 'high' });
  expect(reasoning({ ...plan, kind: 'openrouter' })).toEqual({ reasoning: { effort: 'high' } });
  expect(reasoning({ ...plan, kind: 'anthropic' })).toEqual({});
  expect(selectedModel({ ...agent, mode: 'act', options }, model).effort).toBeUndefined();
  expect(selectedModel({ ...agent, options }, { ...model, id: 'other' }).effort).toBeUndefined();
});

it('defaults external tools to review, and per-tool decisions override automatic reads', () => {
  expect(permissionFor(undefined, 'mcp__desk__update', true)).toBe('ask');
  const policy = optionsFor({ policy: { read_file: 'deny', list_files: 'ask', edit_file: 'allow', write_file: 'invalid' } });
  expect(permissionFor(policy, 'read_file', true)).toBe('deny');
  expect(permissionFor(policy, 'list_files', true)).toBe('ask');
  expect(permissionFor(policy, 'edit_file')).toBe('allow');
  expect(permissionFor(policy, 'write_file')).toBe('ask');
  for (const delegate of ['ask', 'allow', 'deny']) {
    expect(permissionFor(optionsFor({ policy: { delegate } }), 'delegate')).toBe(delegate);
  }
});

it('forks an independent chat without saving a temporary session', () => {
  const chat: Thread = { ...agent, mode: 'chat', messages: [{ id: 'm', role: 'user', text: 'First' }] };
  const copy = forkChat(chat, 'b', 10);
  copy.messages[0].text = 'Second';
  expect(chat.messages[0].text).toBe('First');
  expect(copy.id).toBe('b');
  expect(() => forkChat({ ...chat, temporary: true }, 'b', 1)).toThrow();
});
