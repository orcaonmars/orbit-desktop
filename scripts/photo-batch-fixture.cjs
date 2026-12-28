// Test-only transport for a synthetic desktop profile. Never forward requests outside this process.
const assert = require('node:assert/strict');

module.exports = function offlinePhotos() {
  let calls = 0, failure;
  const paused = new Map();
  const question = 'Sort these 200 receipts by category. Which ones tie for first?';
  const photos = new Set();
  globalThis.fetch = async (url, init) => {
    // How much context a server on this PC loaded. The question holds nothing from the chat.
    if (/^http:\/\/127\.0\.0\.1:(?:11434\/api\/(?:ps|show)|1234\/api\/v1\/models)$/.test(url)) {
      assert.ok(!init.body || Object.keys(JSON.parse(init.body)).join() === 'model');
      return new Response('{}', { status: 404 });
    }
    try {
      const n = ++calls;
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.equal(init.redirect, 'error');
      assert.equal('Authorization' in init.headers, false);
      const { messages, model, response_format, tools } = JSON.parse(init.body);
      assert.equal(model, 'gpt-5-mini');
      assert.equal(tools, undefined);
      assert.deepEqual(messages.map(m => m.role), ['system', 'user']);
      const parts = messages[1].content;
      let answer;
      if (n === 21) {
        assert.equal(typeof parts, 'string');
        assert.equal(parts.includes('base64'), false);
        assert.ok(parts.startsWith(question) && parts.includes('photo 200: Receipt 200'));
        assert.equal(photos.size, 200);
        const counts = ['Transit', 'Food', 'Books'].map(name => parts.match(new RegExp(': Receipt \\d+ · ' + name, 'g')).length);
        assert.deepEqual(counts, [67, 67, 66]);
        assert.ok(parts.includes('photo 37: Receipt 37 · Transit'));
        answer = '**Transit and food tie for first**, with 67 receipts each.\n\n'
          + '- Transit: 67, including **photo 37**\n- Food: 67\n- Books: 66';
      } else {
        const first = n <= 20 ? (n - 1) * 10 + 1 : (n - 22) * 10 + 1;
        const count = n === 23 ? 2 : 10;
        const labels = Array.from({ length: count }, (_, i) => 'photo ' + (first + i));
        assert.deepEqual(response_format.json_schema.schema.required, labels);
        assert.equal(parts.length, count + 1);
        assert.ok(parts[0].text.startsWith(n <= 20 ? question : 'Check the next twelve.'));
        assert.ok(parts.slice(1).every(part => part.image_url.url.startsWith('data:image/png;base64,')));
        for (const part of parts.slice(1)) photos.add(part.image_url.url);
        answer = JSON.stringify(Object.fromEntries(labels.map((label, i) =>
          [label, 'Receipt ' + (first + i) + ' · ' + ['Books', 'Transit', 'Food'][(first + i) % 3]])));
      }
      if ([9, 21, 23].includes(n)) await new Promise((resolve, reject) => {
        paused.set(n, resolve);
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 } })
        + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    } catch (error) {
      if (!init?.signal?.aborted) failure = error;
      throw error;
    }
  };

  return async ({ win, run, contents, click, until, wait, saved, dropReceipts, stage }) => {
    const check = n => {
      if (failure) throw failure;
      assert.equal(calls, n);
    };
    const open = async () => {
      await until("!!document.querySelector('.photo-batch-control button:enabled')", 'review batches', 60_000);
      await click('.photo-batch-control button');
      await until("!!document.querySelector('.photo-review-dialog[open]')", 'one-use review');
    };
    // A whole reply keeps its tokens in its own details. A stopped one has none, so the chat's total still shows the first 210.
    const resultVisible = async (cost, tokens) => {
      await until(`(() => {
        const pane = document.querySelector('.thread').getBoundingClientRect();
        const text = document.querySelector('.last-reply .markdown')?.getBoundingClientRect();
        return innerWidth <= 405 && innerHeight <= 305 && text && text.top >= pane.top && text.top + 30 <= pane.bottom;
      })()`, 'latest answer or receipt starts in view at 200%');
      await until("!!document.querySelector('.last-reply .reply-cost button')", 'cost line');
      assert.match(await run("document.querySelector('.last-reply .reply-cost button').textContent"), cost);
      assert.match(await run("document.querySelector('" + tokens + "').textContent"), /210 tokens/);
    };
    const type = async text => {
      await run("document.querySelector('#message-box').focus()");
      await contents.insertText(text);
    };
    const presets = async () => {
      await until("!!document.querySelector('.screenshot-presets button')", 'screenshot presets');
      assert.deepEqual(await run("[...document.querySelectorAll('.screenshot-presets button')].map(b => b.textContent)"),
        ['Receipts', 'Chat timeline', 'Notes']);
    };
    if (stage === 'photo-batch-unsupported') {
      await dropReceipts(1, 11);
      await until("document.querySelector('.upload-review')?.textContent.includes('11 files on this PC')", 'ordinary file limit');
      assert.equal(await run("!!document.querySelector('.photo-batch-control, .screenshot-presets')"), false);
      assert.equal(await run("document.querySelector('.send-button').disabled"), true);
      check(0);
      return win.close();
    }
    if (stage === 'photo-batch-local') {
      await dropReceipts(1, 10);
      await presets();
      await dropReceipts(11, 1);
      await until("!!document.querySelector('.photo-batch-control button:disabled')", 'batch awaiting a question');
      await presets();
      await click('.screenshot-presets button');
      await open();
      const review = await run("document.querySelector('.photo-review-dialog').textContent");
      assert.ok(review.includes((await saved()).connections[0].model));
      assert.match(review, /List each receipt once/);
      assert.match(review, /Photos 1 to 10/);
      assert.match(review, /Photo 11/);
      assert.match(review, /Send all 3 requests/);
      assert.equal(await run("document.querySelector('.send-button').disabled"), true);
      await click('.photo-review-dialog .secondary');
      await until("!!document.activeElement?.closest('.photo-batch-control')", 'cancel returns focus');
      await click('.screenshot-presets button');
      await until("document.querySelector('#message-box').value === ''", 'restore the empty draft');
      check(0);
      return win.close();
    }
    if (stage === 'photo-batch-reopen') {
      if (await run(`!!document.querySelector('[aria-label="Show sidebar"]')`)) await click('[aria-label="Show sidebar"]');
      await until("!!document.querySelector('.chat-history-title')", 'saved chat');
      await click('.chat-history-title');
      await until("document.body.innerText.includes('Confirmed notes for 10 of 12')", 'saved partial receipt');
      await until("!!document.querySelector('.photo-reference')", 'saved reference');
      await click('.photo-reference');
      await until("document.querySelector('.image-viewer img')?.alt === 'receipt-37.png'", 'saved photo 37');
      check(0);
      return win.close();
    }
    await type(question);
    await dropReceipts(1, 200);
    await open();
    await presets();
    const review = await run("document.querySelector('.photo-review-dialog').textContent");
    assert.match(review, /200 photos/);
    assert.match(review, /api\.openai\.com/);
    assert.match(review, /gpt-5-mini/);
    assert.match(review, /Offline photos/);
    assert.match(review, /Send all 21 requests/);
    assert.match(review, /Photos 191 to 200/);
    assert.match(review, /may be billed/);
    assert.equal(await run("document.querySelector('.send-button').disabled"), true);
    await click('.photo-review-dialog .secondary');
    await until("document.activeElement?.closest('.photo-batch-control') !== null", 'cancel returns focus');
    check(0);

    await open();
    await click('.photo-review-dialog .primary');
    await wait(() => { if (failure) throw failure; return paused.has(9); }, 'ninth read', 45_000);
    await until("document.querySelector('.photo-read')?.textContent.includes('Reading 81 to 90 of 200')", 'acknowledged progress');
    assert.equal(await run("document.querySelector('.photo-read svg').getAttribute('aria-valuenow')"), '80');
    assert.match((await saved()).threads[0].messages.at(-1).text, /Confirmed notes for 80 of 200/);
    check(9);
    win.setContentSize(800, 600);
    contents.setZoomFactor(2);
    await until(`(() => {
      if (innerWidth > 405 || innerHeight > 305) return false;
      const pane = document.querySelector('.thread').getBoundingClientRect();
      const ring = document.querySelector('.photo-read').getBoundingClientRect();
      const stop = document.querySelector('[aria-label="Stop"]').getBoundingClientRect();
      return ring.top >= pane.top && ring.bottom <= pane.bottom && stop.top >= pane.bottom && stop.bottom <= innerHeight;
    })()`, 'full progress ring and Stop at 200%');
    paused.get(9)();
    await wait(() => { if (failure) throw failure; return paused.has(21); }, 'text synthesis', 45_000);
    await until("document.querySelector('.photo-read')?.textContent.includes('Combining notes from 200')", 'combining notes');
    await run("document.querySelector('#message-box').focus()");
    paused.get(21)();
    await until("!!document.querySelector('.photo-reference')", 'combined answer');
    await resultVisible(/^\$0\.\d+ · /, '.last-reply .reply-cost-details');
    assert.equal(await run("!!document.querySelector('.chat-usage')"), false);
    assert.equal(await run('document.activeElement.id'), 'message-box');
    await click('.photo-reference');
    await until("document.querySelector('.image-viewer img')?.alt === 'receipt-37.png'", 'batch reference');
    await click('[aria-label="Close image"]');
    await until("!document.querySelector('.image-viewer')", 'close batch reference');
    check(21);

    await type('Check the next twelve.');
    await dropReceipts(201, 12);
    await open();
    await click('.photo-review-dialog .primary');
    await wait(() => { if (failure) throw failure; return paused.has(23); }, 'second read');
    await click('[aria-label="Stop"]');
    await until("document.body.innerText.includes('Confirmed notes for 10 of 12')", 'partial receipt');
    await resultVisible(/^Cost unknown$/, '.chat-usage');
    contents.setZoomFactor(1);
    check(23);
    const thread = (await saved()).threads[0];
    assert.equal(thread.resume, undefined);
    assert.equal(thread.messages.length, 4);
    assert.ok(thread.messages.every(message => message.displayOnly && message.photoBatch));
    const retry = await run('window.orbit.retryMessage(' + JSON.stringify(thread.id) + ',' + JSON.stringify(thread.messages[1].id) + ')');
    assert.equal(retry.ok, false);
    check(23);
    win.close();
  };
};
