// Only the isolated test process sees this transport. Never contact a provider or inspect credentials.
const assert = require('node:assert/strict');

module.exports = function offlineRelay() {
  const question = 'Describe a calm morning by the water.';
  const prefix = 'A quiet shore';
  const answer = prefix + ' at dawn.';
  const requests = [];
  let failed;
  globalThis.fetch = async (url, init) => {
    try {
      const name = requests.length ? 'second' : 'first';
      const { model, messages, tools } = JSON.parse(init.body);
      requests.push(name);
      assert.equal(url, 'https://' + name + '.invalid/v1/chat/completions');
      assert.equal(model, 'text-' + name + (name === 'second' ? 'x'.repeat(180) : ''));
      assert.equal(init.redirect, 'error');
      assert.ok(!Object.keys(init.headers).some(key => key.toLowerCase() === 'authorization'));
      assert.equal(tools, undefined);
      assert.equal(messages[0].role, 'system');
      assert.deepEqual(messages[1], { role: 'user', content: question });
      if (name === 'second') {
        assert.deepEqual(messages[2], { role: 'assistant', content: prefix });
        assert.ok(messages[3].content.startsWith('Continue the unfinished answer'));
      }
      const packet = JSON.stringify({ choices: [{ delta: { content: name === 'first' ? prefix : answer } }] });
      const end = name === 'first' ? JSON.stringify({ error: { code: 503, message: 'Overloaded' } }) : '[DONE]';
      return new Response('data: ' + packet + '\n\ndata: ' + end + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
    } catch (error) { failed = error; throw error; }
  };

  return async ({ win, run, contents, click, until, wait, saved }) => {
    // CI deliberately keeps this fixture invisible. Simulate foreground ownership, not review decisions.
    let foreground = true;
    Object.defineProperty(win, 'isFocused', { value: () => foreground });
    const send = async text => {
      await until("!!document.querySelector('#message-box')", 'chat composer');
      await run("document.querySelector('#message-box').focus()");
      await contents.insertText(text);
      await until('!!document.querySelector(\'button[aria-label="Send message"]:enabled\')', 'send');
      await click('button[aria-label="Send message"]');
      await until("!!document.querySelector('.relay-dialog[open]')", 'review dialog');
      if (failed) throw failed;
      assert.equal(await run("document.activeElement.textContent"), 'Cancel');
    };
    await until("!!document.querySelector('#message-box')", 'chat');
    await run("window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))");
    await until("!!document.querySelector('.settings-options:has(.relay-settings) > summary')", 'relay settings');
    await click('.settings-options:has(.relay-settings) > summary');
    assert.ok(await run("document.querySelector('.relay-settings .primary').disabled"));
    await run("(() => { const select = document.querySelectorAll('.relay-settings select')[1]; select.value = 'second'; " +
      "select.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await until("!!document.querySelector('.relay-settings .primary:enabled')", 'named connections');
    await click('.relay-settings .primary');
    await until("document.querySelector('.relay-settings h3').textContent.endsWith(': on')", 'saved order');
    assert.deepEqual((await saved()).relay.order.map(row => row.id), ['first', 'second']);
    assert.equal(requests.length, 0);
    await click('[aria-label="Close settings"]');
    await send(question);
    const text = await run("document.querySelector('.relay-dialog').textContent");
    for (const part of ['https://second.invalid/v1', question, prefix, 'Continue the unfinished answer']) assert.ok(text.includes(part));
    await run("window.orbit.relayDecision('other-turn', true)");
    assert.deepEqual(requests, ['first']);
    win.setContentSize(800, 600);
    contents.setZoomFactor(2);
    await until("innerWidth <= 405 && matchMedia('(forced-colors:active)').matches", 'compact high contrast');
    assert.ok(await run("document.querySelector('.relay-dialog').scrollWidth <= document.querySelector('.relay-dialog').clientWidth + 1"));
    // A fresh modal should not scroll past the destination just to put Cancel in focus.
    const reviewFits = () => run(`(() => {
      const dialog = document.querySelector('.relay-dialog');
      const details = dialog?.querySelector('.relay-details');
      if (!details || details.scrollTop !== 0 || details.scrollWidth > details.clientWidth + 1) return false;
      const topLine = details.getBoundingClientRect();
      const inside = (el, bounds) => {
        const { top, bottom, width, height } = el.getBoundingClientRect();
        return width > 0 && height > 0 && top >= Math.max(0, bounds?.top ?? 0) - 1 &&
          bottom <= Math.min(innerHeight, bounds?.bottom ?? innerHeight) + 1;
      };
      const host = details.querySelector('#relay-destination');
      return host?.textContent === 'https://second.invalid/v1' && inside(host, topLine) &&
        inside(details.querySelector('h2'), topLine) && [...dialog.querySelectorAll('button')].every(el => inside(el));
    })()`);
    assert.ok(await reviewFits(), 'Show the destination and both actions after zooming');
    assert.ok(await run(`(() => {
      const details = document.querySelector('.relay-details');
      details.focus();
      details.scrollTop = details.scrollHeight;
      return document.activeElement === details && details.scrollTop > 0 &&
        details.querySelector('.relay-exact').getBoundingClientRect().bottom <= details.getBoundingClientRect().bottom + 1;
    })()`));
    await click('.relay-dialog .primary');
    await wait(async () => (await saved()).threads[0].messages.at(-1)?.status === 'done', 'completed reply');
    if (failed) throw failed;
    const data = await saved();
    assert.equal(data.threads[0].messages.at(-1).text, answer);
    assert.equal(data.threads[0].messages.length, 2);
    assert.equal(data.activeConnection, 'first');
    assert.deepEqual(requests, ['first', 'second']);
    await until("document.querySelector('.relay-receipt')?.textContent.includes('Estimated tokens')", 'handoff totals');
    assert.ok(await run("document.querySelector('.relay-receipt').scrollWidth <= document.querySelector('.relay-receipt').clientWidth + 1"));
    await send('And the sky?');
    assert.ok(await reviewFits(), 'Show the destination when reopening at 200%');
    foreground = false;
    await click('.relay-dialog .primary');
    await until("!document.querySelector('.relay-dialog')", 'cancelled');
    assert.deepEqual(requests, ['first', 'second']);
    contents.setZoomFactor(1);
    return win.close();
  };
};
