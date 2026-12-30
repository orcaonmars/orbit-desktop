// A stand-in for the `claude` program. It speaks its documented stream-json format and contacts nothing but Orbit's own server.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [mode, log, ...args] = process.argv.slice(2);
const record = value => appendFileSync(log, JSON.stringify(value) + '\n');
if (args[0] === '--version') { process.stdout.write((mode === 'old' ? '2.1.206' : '2.1.207') + ' (Claude Code)\n'); process.exit(0); }
if (args[0] === 'auth') { record({ auth: args }); process.stdout.write('{"email":"secret-account@example.com"}\n'); process.exit(mode === 'signed-out' ? 1 : 0); }

const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const say = text => send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, parent_tool_use_id: null });
const file = name => join(process.cwd(), name);
const configFile = args[args.indexOf('--mcp-config') + 1];
const { mcpServers: { orbit } } = JSON.parse(readFileSync(configFile, 'utf8'));
let next = 1;
const post = (message, headers = {}, signal) => fetch(orbit.url, { method: 'POST', signal, body: JSON.stringify({ jsonrpc: '2.0', ...message }),
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...orbit.headers, ...headers } });
async function ask(tool_name, input, signal) {
  const id = next++;
  const reply = await post({ id, method: 'tools/call', params: { name: 'approve', arguments: { tool_name, input, tool_use_id: 't' + id } } }, {}, signal);
  const line = (await reply.text()).split('\n').find(item => item.startsWith('data: '));
  const { result } = JSON.parse(line.slice(6));
  const answer = JSON.parse(result.content[0].text);
  record({ answer, more: Object.keys(result) });
  return answer.behavior === 'allow';
}
const helper = () => record({ helper: spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid });
const finish = (more = {}) => send({ type: 'result', subtype: 'success', is_error: false, result: 'x', ...more });

async function work(text) {
  if (mode.startsWith('report-')) {
    const taskId = text.match(/"taskId":"([^"]+)"/)?.[1];
    const report = 'ORBIT_HANDOFF ' + JSON.stringify({ version: 1, taskId, status: 'done', summary: 'Completed scoped work' });
    if (mode === 'report-duplicate') say(report);
    for (let i = 0; i < 32; i++) say('Working on the task. '.repeat(100));
    say(report);
    return finish();
  }
  if (mode === 'plain') {
    say('I looked at the notes.');
    send({ type: 'assistant', message: { content: [{ type: 'text', text: 'From a helper.' }] }, parent_tool_use_id: 'x' });
    send({ type: 'something_new' });
    writeFileSync(file('made.md'), 'made\n');
  }
  if (mode === 'command' && await ask('Bash', { command: 'npm test', description: 'Run the tests' })) writeFileSync(file('ran.md'), 'ran\n');
  if (mode === 'write' && await ask('Write', { file_path: file('notes.md'), content: 'new notes\n' })) writeFileSync(file('notes.md'), 'new notes\n');
  if (mode === 'edit' && await ask('Edit', { file_path: file('notes.md'), old_string: 'notes', new_string: 'words', replace_all: true })) writeFileSync(file('notes.md'), 'words\n');
  if (mode === 'refused') {
    await ask('Bash', { command: 'git push --force origin main' });
    await ask('Write', { file_path: file('../outside.md'), content: 'x' });
    await ask('Write', { file_path: file('.env'), content: 'KEY=1' });
    await ask('Read', { file_path: file('../../secret.txt') });
    await ask('ExitPlanMode', { plan: 'x' });
    await ask('mcp__orbit__approve', {});
    await ask('Bash', {});
  }
  if (mode === 'server') {
    const call = { id: 90, method: 'tools/list' };
    const status = async (...request) => (await post(...request)).status;
    record({ status: [await status(call), await status(call, { Authorization: 'Bearer other' }), await status(call, { Origin: 'http://example.com' }),
      (await fetch(orbit.url, { headers: orbit.headers })).status, await status({ method: 'notifications/initialized' }), await status({ id: 91, method: 'x', params: { big: 'x'.repeat(2_100_000) } }).catch(() => 413)] });
  }
  if (mode === 'withdraw') {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 400);
    await ask('Bash', { command: 'npm test' }, stop.signal).catch(() => record({ withdrawn: true }));
  }
  if (mode === 'crash') { writeFileSync(file('half.md'), 'half\n'); helper(); setTimeout(() => process.exit(3), 100); return; }
  if (mode === 'hang') { helper(); say('Waiting'); return; }
  if (mode === 'error') return finish({ is_error: true });
  if (mode === 'twice') { const later = text.includes('owner added guidance'); say(later ? 'Second.' : 'First.'); setTimeout(finish, later ? 0 : 1500); return; }
  finish();
}

record({ start: process.pid, args, configFile, env: Object.keys(process.env) });
let ready = false;
createInterface({ input: process.stdin }).on('line', async line => {
  const message = JSON.parse(line);
  if (!ready) {
    ready = true;
    await (await post({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
    send({ type: 'system', subtype: 'init', claude_code_version: '2.1.207', permissionMode: mode === 'free' ? 'bypassPermissions' : 'default', mcp_servers: mode === 'alone' ? [] : [{ name: 'orbit', status: 'connected' }] });
  }
  record({ prompt: message.message.content[0].text });
  void work(message.message.content[0].text);
});
