// A pretend OpenAI-compatible provider on loopback. The last message of the person decides the reply:
//   "slow"  many words, one at a time      "fail"  an HTTP 500
//   "tool <name> <json>"  asks Orbit to run that tool, then answers with the result
//   else    "Echo:" and the message
import { createServer } from 'node:http';
import { once } from 'node:events';

export const model = 'orbit-test-model';

export async function startProvider() {
  /** Every chat request, in order: the person's last message and the tools Orbit offered. */
  const requests = [];
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: model, object: 'model' }] }));
      return;
    }
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404).end(); return; }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const said = body.messages.findLast(message => message.role === 'user')?.content ?? '';
    const text = typeof said === 'string' ? said : said.filter(part => part.type === 'text').map(part => part.text).join(' ');
    const last = body.messages.at(-1);
    requests.push({ text, tools: (body.tools ?? []).map(tool => tool.function.name), last });
    if (provider.refusing) { res.writeHead(401).end(); return; }
    if (/\bfail\b/.test(text)) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'The test server failed on purpose.' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const event = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ id: '1', model, choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    const tool = text.match(/\btool (\w+) (\{.*\})/s);
    if (tool && last.role !== 'tool') {
      event({ tool_calls: [{ index: 0, id: 'call_' + requests.length, type: 'function', function: { name: tool[1], arguments: tool[2] } }] });
      event({}, 'tool_calls');
    } else if (/\bslow\b/.test(text)) {
      for (let word = 1; word <= 200 && !res.destroyed; word++) {
        event({ content: 'word' + word + ' ' });
        await new Promise(done => setTimeout(done, 50));
      }
      event({ content: 'finished.' });
      event({}, 'stop');
    } else {
      event({ content: last.role === 'tool' ? 'The tool said: ' + String(last.content).slice(0, 200) : 'Echo: ' + text.slice(0, 200) });
      event({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const provider = {
    /** Turns down every chat request, as for a wrong key. */
    refusing: false,
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    requests,
    sent: text => requests.filter(request => request.text === text).length,
    stop: () => { for (const socket of sockets) socket.destroy(); return new Promise(done => server.close(done)); },
  };
  return provider;
}
