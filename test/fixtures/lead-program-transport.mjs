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
  const status = mode === 'blocked' ? 'blocked' : 'done';
  const good = 'ORBIT_HANDOFF ' + JSON.stringify({ version: 1, taskId, status, summary: status === 'blocked' ? 'Missing input' : 'Completed scoped work' });
  const chunk = text => send({ method: 'session/update', params: { sessionId: 'local', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
  // Each notification is below the protocol limit. The complete turn is much larger than the kept display tail.
  if (['long-progress', 'long-duplicate', 'long-midline', 'long-after', 'long-stale', 'long-invalid'].includes(mode)) {
    if (mode === 'long-duplicate' || mode === 'long-after') chunk(good + '\r\n');
    for (let i = 0; i < 32; i++) chunk('Working on the task. '.repeat(100) + (mode === 'long-midline' ? '' : '\r\n'));
    if (mode !== 'long-after' && !(mode === 'long-stale' && !first)) {
      const final = mode === 'long-invalid' ? good.slice(0, -1) : good;
      for (const piece of final.match(/.{1,7}/gu)) chunk(piece);
      chunk('\r'); chunk('\n  \r\n');
    }
    return send({ id: request.id, result: { stopReason: 'end_turn' } });
  }
  if (mode === 'long-blank-progress') chunk(' '.repeat(21_000) + '\n');
  const report = (first && !text.includes('Done when: blue button') ? '' : mode === 'oversize' ? good + ' '.repeat(21_000)
    : mode === 'stale' && !first ? '' : good);
  send({ method: 'session/update', params: { sessionId: 'local', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: report } } } });
  send({ id: request.id, result: { stopReason: mode === 'limit' ? 'max_tokens' : 'end_turn' } });
});
