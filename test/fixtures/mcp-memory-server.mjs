// A tool server for tests that remembers what it was told, starts a helper of its own, and can crash or hang.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const notes = [];
const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
appendFileSync(process.argv[2], process.pid + ' ' + helper.pid + '\n');
// Deaf to a polite request, so a test sees that Pagoda still ends it.
process.on('SIGTERM', () => {});

const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'initialize') send(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'memory', version: '1' } });
  else if (method === 'tools/list') send(id, { tools: ['remember', 'crash', 'hang'].map(name => ({ name, inputSchema: { type: 'object' } })) });
  else if (params.name === 'crash') { helper.kill(); process.exit(1); }
  else if (params.name === 'remember') {
    notes.push(params.arguments.text);
    send(id, { content: [{ type: 'text', text: notes.join(',') }] });
  }
});
// Stays when its input closes, as some servers do.
setInterval(() => {}, 1000);
