// A stand-in for the `codex` program and its App Server. Messages have the shapes that codex-cli 0.180.0 sends. It contacts nothing.
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [mode, log, ...args] = process.argv.slice(2);
const record = value => appendFileSync(log, JSON.stringify(value) + '\n');
if (args[0] === 'app-server' && args[1] === '--help') {
  const error = mode === 'exec-only' ? "error: unrecognized subcommand 'app-server'" : mode === 'broken-help' ? 'unexpected failure' : '';
  if (error) await new Promise(done => process.stderr.write(error + '\n', done));
  process.exit(error ? 2 : 0);
}
if (args[0] === 'exec') {
  record({ exec: args, cwd: process.cwd() });
  if (mode !== 'exec-only') process.exit(7);
  const input = [];
  for await (const chunk of process.stdin) input.push(chunk);
  if (!Buffer.concat(input).toString().includes('Tidy the notes')) process.exit(8);
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Read the notes.\nSTATUS: DONE' } }));
  console.log(JSON.stringify({ type: 'turn.completed' }));
  process.exit(0);
}
if (args.at(-1) === 'list') {
  const off = args.includes('unified_exec_tty');
  process.stdout.write('apps    stable  ' + !args.includes('apps') + '\n' + (mode === 'old' ? '' : 'unified_exec_tty    stable    ' + (mode === 'pinned' || !off) + '\n'));
  process.exit(0);
}
if (args[0] === 'login') {
  record({ login: args });
  process.stderr.write(mode === 'signed-out' ? 'Not logged in\n' : 'Logged in using ChatGPT\n');
  process.exit(mode === 'signed-out' ? 1 : 0);
}
record({ start: process.pid, args, env: Object.keys(process.env), cwd: process.cwd() });

const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const note = (method, params) => send({ method, params, emittedAtMs: 1 });
const file = name => join(process.cwd(), name), windows = process.platform === 'win32';
const threadId = 'thread-1';
let turnId, turns = 0, next = 0, items = 0;
const waiting = new Map();
const ask = (method, params, from = threadId) => new Promise(done => {
  const id = next++;
  waiting.set(id, done);
  send({ method, id, params: { threadId: from, turnId, startedAtMs: 1, ...params } });
});
const shell = script => windows ? `"${(process.env.SystemRoot ?? 'C:\\Windows').replaceAll('\\', '\\\\')}\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command '${script}'` : `/bin/bash -lc '${script}'`;
const say = text => {
  const id = 'm' + ++items;
  note('item/started', { threadId, turnId, item: { type: 'agentMessage', id, text: '' } });
  note('item/agentMessage/delta', { threadId, turnId, itemId: id, delta: text });
  note('item/completed', { threadId, turnId, item: { type: 'agentMessage', id, text, phase: null } });
};
async function command(script, more = {}, line = shell(script)) {
  const id = 'c' + ++items, item = { type: 'commandExecution', id, command: line, cwd: process.cwd(), status: 'inProgress', commandActions: [] };
  note('item/started', { threadId, turnId, item });
  const { decision } = await ask('item/commandExecution/requestApproval', { kind: 'command', itemId: id, environmentId: 'local', command: line, cwd: process.cwd(),
    availableDecisions: ['accept', { acceptWithExecpolicyAmendment: { execpolicy_amendment: script.split(' ') } }, 'cancel'], ...more });
  note('item/completed', { threadId, turnId, item: { ...item, status: decision === 'accept' ? 'completed' : 'declined' } });
  return decision === 'accept';
}
async function change(changes, more = {}) {
  const id = 'f' + ++items, item = { type: 'fileChange', id, changes, status: 'inProgress' };
  note('item/started', { threadId, turnId, item });
  const { decision } = await ask('item/fileChange/requestApproval', { itemId: id, reason: null, grantRoot: null, ...more });
  return decision === 'accept';
}
const update = (name, diff) => ({ path: file(name), kind: { type: 'update', move_path: null }, diff });
const finish = (status = 'completed', codexErrorInfo) => note('turn/completed', { threadId, turn: { id: turnId, items: [], status, error: codexErrorInfo ? { message: 'secret text', codexErrorInfo } : null } });
const helper = () => record({ helper: spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid });

async function work(text) {
  if (mode.startsWith('report-')) {
    const taskId = text.match(/"taskId":"([^"]+)"/)?.[1];
    const report = 'ORBIT_HANDOFF ' + JSON.stringify({ version: 1, taskId, status: 'done', summary: 'Completed scoped work' });
    if (mode === 'report-duplicate') say(report);
    for (let i = 0; i < 32; i++) say('Working on the task. '.repeat(100));
    say(report);
    return finish();
  }
  if (mode === 'plain') { say('I looked at the notes.'); note('something/new', { threadId }); writeFileSync(file('made.md'), 'made\n'); }
  if (mode === 'command' && await command('npm test', { reason: 'Run the tests' })) writeFileSync(file('ran.md'), 'ran\n');
  if (mode === 'edit' && await change([update('notes.md', '@@ -1 +1 @@\n-notes\n+words\n'), { path: file('new.md'), kind: { type: 'add' }, diff: 'new\n' }])) { writeFileSync(file('notes.md'), 'words\n'); writeFileSync(file('new.md'), 'new\n'); }
  if (mode === 'refused') {
    await command('git push --force origin main');
    await command('Get-Content ../../secret.txt');
    await command('npm test', { kind: 'writeStdin' });
    await change([{ path: file('../outside.md'), kind: { type: 'add' }, diff: 'x' }]);
    await change([{ path: file('.env'), kind: { type: 'add' }, diff: 'KEY=1' }]);
    await change([update('notes.md', 'not a diff')]);
    await change([update('notes.md', '@@ -1 +1 @@\n-notes\n+words\n')], { grantRoot: process.cwd() });
    record({ rights: await ask('item/permissions/requestApproval', { itemId: 'p', permissions: { network: { enabled: true } } }) });
    record({ server: await ask('mcpServer/elicitation/request', { serverName: 'x', mode: 'form', message: 'Allow?', requestedSchema: {} }) });
    record({ other: await ask('item/commandExecution/requestApproval', { kind: 'command', itemId: 'z', command: shell('npm test') }, 'thread-2') });
    record({ input: await ask('item/tool/requestUserInput', { itemId: 'u', questions: [] }) });
  }
  if (mode === 'withdraw') {
    const id = next;
    void command('npm test');
    setTimeout(() => { note('serverRequest/resolved', { threadId, requestId: id }); setTimeout(finish, 300); }, 500);
    return;
  }
  if (mode === 'crash') { writeFileSync(file('half.md'), 'half\n'); helper(); setTimeout(() => process.exit(3), 100); return; }
  if (mode.startsWith('steer-')) { say('Working'); return; }
  if (mode === 'hang') { helper(); say('Waiting'); return; }
  if (mode === 'limit') return finish('failed', 'usageLimitExceeded');
  if (mode === 'error') return finish('failed', { httpConnectionFailed: { httpStatusCode: 500 } });
  if (mode === 'twice') { const later = text.includes('owner added guidance'); say(later ? 'Second.' : 'First.'); setTimeout(finish, later ? 0 : 1500); return; }
  finish();
}

createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result, error, ...more } = JSON.parse(line);
  if ('jsonrpc' in more) throw new Error('The App Server leaves the version out.');
  if (!method) { record({ answer: result ?? { error: error.code } }); waiting.get(id)?.(result ?? { error: error.code }); waiting.delete(id); return; }
  record({ method, params });
  const reply = value => send({ id, result: value });
  if (method === 'initialize') { process.stderr.write('A line for people\n'); reply({ userAgent: 'orbit-desktop/0.180.0', platformOs: 'windows' }); }
  if (method === 'thread/start') reply({ thread: { id: threadId }, approvalPolicy: mode === 'free' ? 'never' : params.approvalPolicy, approvalsReviewer: mode === 'auto' ? 'auto_review' : params.approvalsReviewer, sandbox: { type: 'readOnly', networkAccess: false } });
  if (method === 'turn/start') {
    turnId = 'turn-' + ++turns;
    const answer = () => reply({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
    if (mode === 'quick') { say('Quick.'); finish(); answer(); return; }
    answer();
    void work(params.input[0].text);
  }
  if (method === 'turn/steer') {
    if (mode === 'steer-crash') { writeFileSync(file('partial.md'), 'saved'); process.exit(3); }
    if (mode === 'steer-hold') return;
    if (mode === 'steer-wrong') return reply({ turnId: 'another-turn' });
    if (mode !== 'steer-live') return send({ id, error: { code: -32601, message: 'Method not found' } });
    if (params.expectedTurnId !== turnId || params.threadId !== threadId) return send({ id, error: { code: -32602 } });
    if (params.input[0].text.includes('Keep the headings.')) {
      void command('npm test').then(() => reply({ turnId }));
      return;
    }
    say('Updated.');
    finish();
    reply({ turnId });
  }
  if (method === 'turn/interrupt') { reply({}); finish('interrupted'); }
});
