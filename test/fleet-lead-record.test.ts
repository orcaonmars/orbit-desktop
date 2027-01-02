import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { afterEach, expect, it, vi } from 'vitest';
import { leadLimits, type LeadRunView } from '../src/fleet-lead';
import { hideSecrets, shareText } from '../src/private-text';
import { runRecord } from '../src/ui/lead-record';
import { chooseLanguage } from '../src/ui/locale';

const base: LeadRunView = {
  id: 'run', phase: 'ready', goal: 'Add a receipt column', folder: 'C:\\Users\\Jane Doe\\Secret Client', commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini',
  models: [{ provider: 'openai', model: 'gpt-5-mini' }, { provider: 'ollama', model: 'qwen3:8b' }], preset: 'balanced', capMicros: 2_000_000, spentMicros: 152_500, unknownMicros: 100_000,
  parallel: 2, turns: 20, minutes: 30, full: false, createdAt: Date.UTC(2026, 0, 2, 3, 4, 5), branch: 'orbit/lead-12345678', candidate: 'b'.repeat(40), approval: { by: 'phone', at: Date.UTC(2026, 0, 2, 3, 5) },
  tasks: [{ number: 1, name: 'Add the column', scope: 'src', after: [], state: 'done', attempt: 1, role: 'build', model: 0 }],
  costs: [{ kind: 'plan', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 2_500, unknown: 0, unknownMicros: 0, served: ['gpt-5-mini-2025-08-07', ''] },
    { kind: 'review', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 0, unknown: 1, unknownMicros: 100_000 },
    { kind: 'work', provider: 'ollama', model: 'qwen3:8b', count: 1, micros: 0, unknown: 0, unknownMicros: 0 }],
  log: [{ seq: 1, at: Date.UTC(2026, 0, 2, 3, 4, 5), by: 'owner', kind: 'goal-set' }, { seq: 2, at: Date.UTC(2026, 0, 2, 3, 5), by: 'phone', kind: 'plan-approved' },
    { seq: 3, at: Date.UTC(2026, 0, 2, 3, 6), by: 'lead', kind: 'model-raised', task: 1, detail: 'qwen3:8b → gpt-5-mini', leaves: true }],
};
const line = (text: string, start: string) => text.split('\n').find(item => item.startsWith(start));
afterEach(async () => { vi.unstubAllGlobals(); });

it('names who started, approved and pays, and which model answered', () => {
  const text = runRecord(base);
  expect(line(text, '- **Started by')).toBe('- **Started by:** Owner, on the PC, 2026-01-02 03:04:05 UTC');
  expect(line(text, '- **Plan approved by')).toContain('Owner, from a paired phone, 2026-01-02 03:05:00 UTC');
  expect(line(text, '- **Applied by')).toContain('Nobody yet');
  expect(line(text, '| Planning')).toBe('| Planning | OpenAI · gpt-5-mini | gpt-5-mini-2025-08-07, Not reported | 1 | US$0.0025 | – | Account of the OpenAI key on the owner’s PC |');
  expect(line(text, '| Workers')).toContain('| Not reported | 1 | Free on this PC | – | – |');
  expect(text).toContain('- 2026-01-02 03:06:00 **Lead model** moved to a stronger model · Task 1: qwen3:8b → gpt-5-mini (This task no longer stays on this PC.)');
  expect(text).toContain('None were run on the combined result.');
});

it('never shows an unknown cost as zero, or missing history as complete', () => {
  const text = runRecord(base);
  expect(line(text, '| Reviews')).toContain('| Not reported | 1 | Not reported | 1, counted as US$0.10 |');
  expect(text).not.toMatch(/US\$0\.00(?!\d)/);
  expect(text).toContain('US$0.10 for them toward the cap');
  const { costs: _costs, approval: _approval, ...old } = base;
  const cut = runRecord({ ...old, phase: 'applied', log: [{ seq: 41, at: 1, by: 'orbit', kind: 'worker-failed' }] });
  expect(cut).toContain('its costs aren’t split by model');
  expect(cut).toContain('Earlier entries are missing');
  expect(line(cut, '- **Plan approved by')).toContain('Not recorded');
  expect(line(cut, '- **Applied by')).toContain('Not recorded');
  // A new plan waits, so the approval of the one before it says nothing.
  expect(line(runRecord({ ...old, phase: 'plan-review' }), '- **Plan approved by')).toContain('Nobody yet');
});

it('names who undid applied work, and the commit that did', () => {
  const at = Date.UTC(2026, 0, 2, 3, 9);
  const applied = { ...base, phase: 'applied' as const, log: [...base.log, { seq: 9000, at: at - 60_000, by: 'phone' as const, kind: 'applied' as const }] };
  expect(runRecord(applied)).not.toContain('Undone by');
  const text = runRecord({ ...applied, undone: 'd'.repeat(40), log: [...applied.log, { seq: 9001, at, by: 'owner', kind: 'undone', detail: 'main dddddddddddd' }] });
  expect(line(text, '- **Applied by')).toContain('Owner, from a paired phone, 2026-01-02 03:08:00 UTC');
  expect(line(text, '- **Undone by')).toContain('Owner, on the PC, 2026-01-02 03:09:00 UTC `' + 'd'.repeat(40) + '`');
  expect(line(text, '- **State when saved')).toContain('Undone.');
});

it('lists each command with its result, without its output', () => {
  const text = runRecord({ ...base, check: { state: 'failed', at: 0, branch: 'main', commit: 'c'.repeat(40), steps: [
    { command: 'npm test -- `a`', state: 'failed', exitCode: 1, output: 'private output' }, { command: 'npm run build', state: 'waiting' }] } });
  expect(text).toContain('- `` npm test -- `a` ``: Failed (exit code 1)\n- `npm run build`: Not run');
  expect(text).not.toContain('private output');
});

it('lists how each worker ended, and says when older ones may be gone', () => {
  const one = { worker: 'w', attempt: 1, model: 1, at: Date.UTC(2026, 0, 2, 3, 6), base: 'a'.repeat(40), outcome: 'rejected', reason: 'No test • see C:\\Users\\Jane Doe\\a.ts' } as const;
  const task = { ...base.tasks[0], attempts: [one, { ...one, attempt: 2, fix: 1, model: 0, outcome: 'accepted' as const, commit: 'b'.repeat(40), reason: undefined }] };
  const text = runRecord({ ...base, tasks: [task] });
  expect(line(text, '- 2026-01-02 03:06:00 Task 1, attempt 1')).toMatch(/: \*\*Rejected in review\*\* · Ollama · qwen3:8b · `a{12}`: No test • see /);
  expect(line(text, '- 2026-01-02 03:06:00 Task 1, attempt 2')).toBe('- 2026-01-02 03:06:00 Task 1, attempt 2, fix 1: **Accepted** · OpenAI · gpt-5-mini · `aaaaaaaaaaaa` → `bbbbbbbbbbbb`');
  expect(text).not.toMatch(/Jane|earlier ones can be missing/);
  expect(runRecord({ ...base, tasks: [{ ...task, attempts: Array.from({ length: leadLimits.attempts }, () => one) }] })).toContain('Task 1: Pagoda keeps the last 20 workers, so earlier ones can be missing.');
  expect(runRecord(base)).toContain('None are recorded.');
});

it('keeps the project’s place, secrets and markup from models out of the file', () => {
  const nasty = 'x](http://a.example) <img src=x> | cell\n# Heading\n![i](http://b.example/c.png) \u202eC:\\Users\\Jane Doe\\Secret Client\\a.ts';
  const text = runRecord({ ...base, goal: nasty, problem: nasty, tasks: [{ ...base.tasks[0], name: nasty, attempts: [{ worker: 'w', attempt: 1, model: 0, at: 1, base: 'a'.repeat(40), outcome: 'failed', reason: nasty }] }], log: [{ seq: 1, at: 1, by: 'lead', kind: 'result-rejected', detail: nasty }],
    costs: [{ ...base.costs![0], served: [nasty] }], check: { state: 'failed', at: 0, branch: 'main', commit: 'c'.repeat(40), steps: [{ command: 'type "C:\\Users\\Jane Doe\\a.txt"', state: 'failed' }], problem: nasty } });
  expect(text).not.toMatch(/Jane|Secret Client|\u202e/);
  expect(text).not.toMatch(/(?<!\\)<img|(?<!\\)\]\(|^# Heading/m);
  expect(line(text, '| 1 |')!.match(/(?<!\\)\|/g)).toHaveLength(6);
});

it.each([
  'C:\\Users\\Jane Doe\\My Project\\a.ts', 'c:/Users/Jane Doe/a.ts', '"C:\\Users\\Jane Doe\\a.ts"', "'C:\\Users\\O'Jane\\a.ts'", 'file:///C:/Users/Jane%20Doe/a.ts', '\\\\server\\Jane\\share', '//server/Jane/a',
  '/home/Jane/a', '/Users/Jane Doe/a', '~/Jane/a', '/mnt/c/Users/Jane/a', '/c/Users/Jane/a', 'at run (/home/Jane/a.js:1:2)', 'C%3A%5CUsers%5CJane', 'cwd=C:\\Users\\Jane',
  'jane@Jane.example', 'https://user:Jane@host.example/x', 'https://host.example/x?api_key=Jane&b=1',
  'Authorization: Basic Jane', 'Cookie: a=b; c=Jane', 'DB_PASSWORD=Jane', 'secret_token: "Jane"', 'AWS_SECRET_ACCESS_KEY=Jane', 'tool --token Jane', 'password Jane'.replace(' ', '='),
  '-----BEGIN RSA PRIVATE KEY-----\nJane\n-----END RSA PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\nJane',
  'sk-Jane1234567890abcdef', 'sk-\u200bJane1234567890abcdef', 'ghp_Jane1234567890abcdef', 'hf_Jane1234567890', 'eyJhbGciOiJI.eyJzdWIiJane.c2ln', 'aB3' + 'Jane'.repeat(9),
  'password: "correct Jane battery"', "password = 'a, Jane'", 'password: correct horse Jane', '{\\"password\\": \\"a Jane\\"}', 'DB_PASSWORD=abc,Jane;x', 'Server=x;Password=a Jane;User=y', 'DB_PASS=Jane', 'password \u201ca Jane\u201d',
  'password\uff1aJane12345', '\u5bc6\u7801\uff1aa Jane', '\u5bc6\u94a5=Jane', '\u5bc6\u7801\u662fJane12345', 'The password is Jane12345', 'tool --signing-key "a Jane"',
  'SIGNING_KEY=Jane0123456789', 'ENCRYPTION_KEY_V2="a Jane"', 'encryptionKey: Jane', 'signing_key=Jane', 'key: jane0123456789',
  'sk-\u2062Jane1234567890abcdef', 'sk-Jane12\ufe0f34567890abcdef', 'sk-\u0000Jane1234567890abcdef', 'sk-Jane12\u{e0061}34567890abcdef',
  'gcc -I/home/Jane/include a.c', 'cl /IC:\\Users\\Jane\\include', '\\Users\\Jane\\a.ts', '/run/media/Jane/a', '/d/clients/Jane/a',
])('hides %j', value => {
  expect(shareText('Before ' + value)).toMatch(/^Before /);
  expect(shareText('Before ' + value)).not.toMatch(/Jane/i);
});

it('leaves ordinary text, web addresses, project files and commits alone', () => {
  for (const text of ['Fix src/ui/a.ts:12 and/or test', 'See https://example.com/docs/users/a', 'a'.repeat(40), 'orbit/lead-0f8fad5b-d9cb-469f-a165-70867728950e', 'Cost: US$1.20, 3/4 done', 'npm run test:ui-flows -- --grep "a b"', '记录：已完成',
    'Rejected: the token refresh in src/auth/token.ts has no test. Add one.', 'The password is required, and the key is unique', 'Handles password resets, API keys and secrets', 'Tokens: 1,200 in, 300 out', 'Use primary_key: id and sort by key: name',
    'fix(settings): hide the API key box', 'gpt-5-mini-2025-08-07', 'google/gemma-3-12b', 'qwen3:8b', 'anthropic/claude-sonnet-4.5', 'lib/monkey.ts, docs/home/a.md, src\\users\\a.ts, .env.example', 'npm run build -- --max-tokens 500', 'regex:\\d+ and 3 pass, 0 fail',
    'ftp://host.example/a', '修复密码重置，并添加测试。', '0f8fad5b'.repeat(8)]) expect(shareText(text, 'C:\\work\\app')).toBe(text);
  expect(shareText('DB_PASSWORD=a npm test && npm run build')).toBe('DB_PASSWORD=[hidden] npm test && npm run build');
  expect(shareText('Password: a, b c. Then run the tests.')).toBe('Password: [hidden] Then run the tests.');
  expect(shareText('{"password": "a b", "name": "Reader"}')).toBe('{"password": [hidden], "name": "Reader"}');
});

it.each([['/work/secret-client', '/work/secret-client/.git/index'], ['/Work/Secret-Client', '/work/secret-client'], ['D:\\secret-client', 'd:/Secret-Client/a'], ['D:\\secret-client', '/mnt/d/secret-client/a'], ['K:\\a\\secret-client', '/k/a/secret-client/b']])('never holds the project folder %s, named as %s', (folder, named) => {
  const text = runRecord({ ...base, folder, phase: 'failed', problem: `EACCES: permission denied, open '${named}'`, check: { state: 'failed', at: 0, branch: 'main', commit: 'c'.repeat(40), steps: [{ command: 'ls ' + named, state: 'failed' }] } });
  expect(text).not.toMatch(/secret-client/i);
  expect(text).toContain('EACCES: permission denied, open ');
});

it('shows a web address from a model as text, never as a link', () => {
  const detail = 'See https://a.example/x_y|HTTP://b.example/`c`, www.c.example or ftp://d.example.';
  const text = runRecord({ ...base, tasks: [{ ...base.tasks[0], name: detail }], problem: detail, log: [{ seq: 1, at: 1, by: 'lead', kind: 'result-rejected', detail }], costs: [{ ...base.costs![0], served: [detail] }] });
  const html = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, text));
  expect(html).not.toContain('<a ');
  expect(html).toContain('<code>https://a.example/x_y</code>|<code>HTTP://b.example/</code>');
  expect(line(text, '| 1 |')!.match(/(?<!\\)\|/g)).toHaveLength(6);
});

it('keeps the phone’s own rule as it was, because the phone refuses text it changes', () => {
  for (const text of ['SIGNING_KEY=abc', '密码：abc', '/home/a/b', 'const encryptionKey: string', 'https://a.example']) expect(hideSecrets(text)).toBe(text);
});

it('stays quick on long hostile text', () => {
  const start = performance.now();
  for (const part of ['a', 'aA1-', '/', '\\', '-----BEGIN PRIVATE KEY-----', '://', 'token', '?a', 'a@a.', 'eyJ', 'secret_', '" ', '~/', 'password: ', 'password=\'', '_KEY=', 'key: ', '密码：', '--key ', '-I/', ';a=']) shareText(part.repeat(4096 / part.length), '/work/app');
  expect(performance.now() - start).toBeLessThan(1500);
});

it('writes the record in the chosen language', async () => {
  vi.stubGlobal('localStorage', { getItem: () => 'zh-CN', setItem: () => {} });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  await chooseLanguage('zh-CN');
  const text = runRecord(base);
  await chooseLanguage('en');
  expect(text).toContain('# Orbit Fleet 运行记录');
  expect(text).toContain('此任务不再只在这台电脑上进行。');
  expect(text).not.toMatch(/Nobody|Not reported|Approved/);
});
