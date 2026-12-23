// A stand-in for an agent that speaks the Agent Client Protocol over standard input and output. It contacts nothing.
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [mode = 'plain', log] = process.argv.slice(2);
const record = value => { if (log) appendFileSync(log, JSON.stringify(value) + '\n'); };
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const session = 's-1';
const update = value => send({ method: 'session/update', params: { sessionId: session, update: value } });
const say = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const options = [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'once', name: 'Once', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }];
let next = 100;
const waiting = new Map();
const ask = (method, params) => new Promise(done => { const id = 'a' + next++; waiting.set(id, done); send({ id, method, params }); });
const permission = (toolCall, extra = {}) => ask('session/request_permission', { sessionId: session, options, toolCall: { toolCallId: 't' + next, ...toolCall }, ...extra });
const command = (text, more = {}) => permission({ title: text, kind: 'execute', rawInput: { command: text }, ...more });
const file = name => join(process.cwd(), name);
const edit = (name, text, more = {}) => permission({ title: 'Edit ' + name, kind: 'edit', locations: [{ path: file(name) }], content: [{ type: 'diff', path: file(name), oldText: null, newText: text }], ...more });
const outcome = reply => { record({ outcome: reply.result?.outcome ?? reply.error }); return reply.result?.outcome?.optionId; };
const helper = () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  record({ helper: child.pid });
};

async function work(id, text) {
  record({ prompt: text });
  const finish = (stopReason = 'end_turn') => send({ id, result: { stopReason } });
  if (mode === 'plain') {
    say('Looking at ');
    update({ sessionUpdate: 'tool_call', toolCallId: 'read', title: 'Read notes.md', kind: 'read', status: 'pending' });
    update({ sessionUpdate: 'something_new', value: 1 });
    say('the notes. I changed 99 files.');
    writeFileSync(file('made.md'), 'made\n');
    return finish();
  }
  if (mode === 'command') { if (outcome(await command('npm test')) === 'once') writeFileSync(file('ran.md'), 'ran\n'); return finish(); }
  if (mode === 'edit') { if (outcome(await edit('made.md', 'made\n')) === 'once') writeFileSync(file('made.md'), 'made\n'); return finish(); }
  if (mode === 'refused') {
    const tries = [
      command('git push --force origin main'), command('npm test', { title: 'shutdown /s /t 0' }), permission({ title: 'rm -rf / ', kind: 'execute' }),
      edit('../outside.md', 'x'), edit('.env', 'KEY=1'), permission({ title: 'Switch mode', kind: 'switch_mode' }), permission({ title: 'New', kind: 'teleport' }),
      permission({ kind: 'execute', rawInput: { command: 'npm test' } }),
    ];
    for (const reply of tries) outcome(await reply);
    outcome(await permission({ title: 'npm test', kind: 'execute', rawInput: { command: 'npm test' } }, { options: options.slice(0, 1) }));
    outcome(await permission({ title: 'npm test', kind: 'execute', rawInput: { command: 'npm test' } }, { sessionId: 'other' }));
    outcome(await command('npm test\u202e'));
    record({ method: (await ask('fs/read_text_file', { sessionId: session, path: file('notes.md') })).error });
    record({ method: (await ask('terminal/create', { sessionId: session, command: 'npm' })).error });
    return finish();
  }
  if (mode === 'crash') { writeFileSync(file('half.md'), 'half\n'); helper(); setTimeout(() => process.exit(3), 100); return; }
  if (mode === 'hang') { helper(); say('Waiting'); return; }
  if (mode === 'huge') { process.stdout.write('{"jsonrpc":"2.0","x":"' + 'x'.repeat(3_000_000)); return; }
  if (mode === 'broken') { process.stdout.write('{"jsonrpc": nope}\n'); return; }
  if (mode === 'flood') { const line = JSON.stringify({ jsonrpc: '2.0', method: 'x' }) + '\n'; process.stdout.write(line.repeat(20_000)); return; }
  if (mode === 'late') { finish(); const reply = await command('npm test'); outcome(reply); return; }
  if (mode === 'withdraw') {
    const asked = command('npm test');
    setTimeout(() => send({ method: '$/cancel_request', params: { requestId: 'a' + (next - 1) } }), 300);
    outcome(await asked);
    return finish();
  }
  if (mode === 'many') { for (const reply of await Promise.all(Array.from({ length: 12 }, () => command('npm test')))) outcome(reply); return finish(); }
  if (mode === 'twice') { say(text.includes('owner added guidance') ? 'Second.' : 'First.'); setTimeout(finish, text.includes('owner added guidance') ? 0 : 1500); return; }
  finish(mode === 'limit' ? 'max_tokens' : 'end_turn');
}

record({ start: process.pid, cwd: process.cwd(), env: Object.keys(process.env) });
if (mode === 'crash-start') process.exit(1);
if (mode === 'noise') process.stdout.write('Welcome\n');
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === undefined) { waiting.get(message.id)?.(message); waiting.delete(message.id); return; }
  if (message.method === 'initialize') { record({ hello: message.params }); send({ id: message.id, result: { protocolVersion: mode === 'version' ? 2 : 1, agentCapabilities: {} } }); }
  else if (message.method === 'session/new') {
    record({ open: message.params });
    if (mode === 'signed-out') send({ id: message.id, error: { code: -32000, message: 'secret-account@example.com must sign in' } });
    else send({ id: message.id, result: { sessionId: session } });
  } else if (message.method === 'session/prompt') void work(message.id, message.params.prompt[0].text);
  else if (message.method === 'session/cancel') record({ cancel: true });
});
