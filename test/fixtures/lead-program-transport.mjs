// A deterministic, offline ACP peer. Its reply changes only with this test's mode and prompt.
import { createInterface } from 'node:readline';
const send = obj => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
let turn = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.method === 'initialize') return send({ id: request.id, result: { protocolVersion: 1 } });
  if (request.method === 'session/new') return send({ id: request.id, result: { sessionId: 'local' } });
  if (request.method !== 'session/prompt') return;
  const text = request.params.prompt[0].text, first = ++turn === 1;
  const taskId = text.match(/"taskId":"([^"]+)"/)?.[1], mode = process.argv[2];
  if (mode === 'no-handoff') {
    send({ method: 'session/update', params: { sessionId: 'local', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Still working.' } } } });
    return;
  }
  const status = mode === 'blocked' ? 'blocked' : 'done';
  const good = 'ORBIT_HANDOFF ' + JSON.stringify({ version: 1, taskId, status, summary: status === 'blocked' ? 'Missing input' : mode === 'multiline' ? 'Completed\u2028scoped work' : 'Completed scoped work' });
  const report = (first && !text.includes('Done when: blue button') ? '' : mode === 'oversize' ? ' '.repeat(21_000) + '\n' + good
    : mode === 'stale' && !first ? '' : good);
  send({ method: 'session/update', params: { sessionId: 'local', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: report } } } });
  send({ id: request.id, result: { stopReason: mode === 'limit' ? 'max_tokens' : 'end_turn' } });
});
