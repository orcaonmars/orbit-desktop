// Provider failures in a real chat: each needs a plain message and a way out. The provider is replaced inside this process.
const assert = require('node:assert/strict');

const failures = {
  key: () => new Response(JSON.stringify({ error: { message: 'Incorrect API key provided.' } }), { status: 401 }),
  expired: () => new Response(JSON.stringify({ error: { message: 'API key expired. Please renew the API key.' } }), { status: 400 }),
  limit: () => new Response(JSON.stringify({ error: { message: 'Rate limit reached for requests' } }), { status: 429 }),
  offline: () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) }); },
  local: () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1234'), { code: 'ECONNREFUSED' }) }); },
};

module.exports = async ({ run, contents, click, until, win }) => {
  const seen = [];
  let healthy = false;
  globalThis.fetch = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    const asked = body.messages.findLast(m => m.role === 'user').content;
    const name = String(asked).replace('Scenario ', '');
    seen.push(name);
    if (!healthy && failures[name]) return failures[name]();
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
      start(controller) {
        if (name === 'length') {
          // #247: the provider stops at its output limit, mid-sentence.
          controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: 'The next step is' }, finish_reason: 'length' }] }) + '\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: 'A clear night.' } }] }) + '\n\n'));
        if (name === 'cancel') return; // Stay open until the person stops it.
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const ask = async name => {
    await run(`document.querySelector('textarea[aria-label="Message Pagoda"]').focus()`);
    await contents.insertText('Scenario ' + name);
    await until(`!!document.querySelector('button[aria-label="Send message"]:enabled')`, 'send ' + name);
    await click('button[aria-label="Send message"]');
  };
  const last = "[...document.querySelectorAll('.answer')].at(-1)";
  const expected = {
    key: ['turned down the API key', ['Try again', 'Open Settings']],
    expired: ['turned down the API key', ['Try again', 'Open Settings']],
    limit: ["you’ve hit a limit. Wait a minute", ['Try again']],
    offline: ['Check your connection', ['Try again', 'Open Settings']],
    local: ['If it runs on this PC, start it', ['Try again']],
  };
  for (const [name, [words, buttons]] of Object.entries(expected)) {
    await ask(name);
    await until(`!!${last}?.querySelector('.reply-error')`, 'error for ' + name, 30_000);
    const text = await run(`${last}.innerText`);
    assert.ok(text.includes(words), name + ' reads: ' + text);
    assert.ok(!/\b(?:40\d|429|ENOTFOUND|ECONNREFUSED|fetch failed)\b/.test(text), name + ' shows no raw error: ' + text);
    assert.deepEqual(await run(`[...${last}.querySelectorAll('.reply-error button')].map(b => b.textContent)`), buttons);
  }
  // A way out: the limit clears and the same question gets an answer.
  healthy = true;
  await run(`[...document.querySelectorAll('.answer')].find(a => a.innerText.includes("hit a limit")).querySelector('.reply-error button').click()`);
  await until(`[...document.querySelectorAll('.answer')].some(a => a.innerText.includes('A clear night.'))`, 'answer after the limit', 30_000);
  // The key problem opens Settings at the key field, with focus there and a mark for a moment.
  await run(`[...document.querySelectorAll('.reply-error button')].find(b => b.textContent === 'Open Settings').click()`);
  await until(`document.activeElement?.id === 'connection-key'`, 'key field focused');
  await until(`!document.querySelector('[data-flash]')`, 'mark gone', 5_000);
  await run(`document.querySelector('[aria-label="Close settings"]')?.click()`);
  await until(`!!document.querySelector('textarea[aria-label="Message Pagoda"]')`, 'back to chat');
  // A cancelled reply keeps its text and can be tried again.
  await ask('cancel');
  await until(`${last}?.innerText.includes('A clear')`, 'streaming reply');
  const stop = `document.querySelector('button[aria-label="Stop"], button[aria-label="Stop reply"], button[aria-label="Stop generating"]')`;
  await until('!!' + stop, 'stop button');
  await run(stop + '.click()');
  await until(`!!document.querySelector('button[aria-label="Send message"]')`, 'stopped');
  const stopped = await run(`${last}.innerText`);
  assert.ok(stopped.includes('Stopped') && stopped.includes('A clear night.'), stopped);
  assert.ok(await run(`[...${last}.querySelectorAll('button')].some(b => b.textContent === 'Try again' || b.getAttribute('aria-label') === 'Try again')`));
  assert.ok(await run(`[...${last}.querySelectorAll('button')].some(b => b.textContent === 'Continue')`), 'Continue is offered');
  // A reply cut off by the output limit keeps its words and says why it ends early, with no automatic retry.
  await ask('length');
  await until(`${last}?.querySelector('[data-watch]')?.dataset.watch === 'Needs you'`, 'output limit status', 30_000);
  const cut = await run(`${last}.innerText`);
  assert.ok(cut.includes('The next step is') && cut.includes('output limit'), cut);
  await new Promise(done => setTimeout(done, 1500));
  assert.equal(seen.filter(name => name === 'length').length, 1, 'An output-limited reply is not retried on its own');
  console.log('Five provider failures explained with a way out, a cleared limit answered, a stopped reply kept and an output limit shown.');
  return win.close();
};
