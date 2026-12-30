// A local, synthetic ACP peer. The only changes it makes are to the test receipt and its transcript.
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const [log, mode] = process.argv.slice(2);
const record = value => appendFileSync(log, JSON.stringify(value) + '\n');
const send = packet => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n');
const reply = (id, result) => send({ id, result });
record({ event: 'spawn', cwd: process.cwd(), pid: process.pid });
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') return reply(id, { protocolVersion: 1, agentCapabilities: {} });
  if (method === 'session/new') return reply(id, { sessionId: 'local-test' });
  if (method === 'session/cancel') return record({ event: 'cancel' });
  if (method !== 'session/prompt') return;
  const prompt = params.prompt.map(part => part.text).join('\n');
  record({ event: 'prompt', prompt });
  writeFileSync('receipt.md', 'receipt from the program\n');
  if (mode === 'stall') return;
  // Echo the assignment's ID from the actual prompt, not from test internals or a saved run.
  const taskId = prompt.match(/"taskId"\s*:\s*"([^"]+)"/)?.[1];
  const handoff = { version: 1, taskId, status: 'done', summary: 'Wrote the receipt.' };
  const text = mode === 'invalid' ? 'Work finished but no handoff.' : 'ORBIT_HANDOFF ' + JSON.stringify(handoff);
  send({ method: 'session/update', params: { sessionId: 'local-test', update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
  } } });
  reply(id, { stopReason: 'end_turn' });
});
