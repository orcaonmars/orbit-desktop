// Electron-only test driver. Load the production main bundle without replacing its timers, storage or IPC.
const { app } = require('electron');
const { resolve, dirname, basename, join } = require('node:path');
const { readFile, writeFile, mkdir } = require('node:fs/promises');
const assert = require('node:assert/strict');
const root = resolve('.cache');
const profile = app.commandLine.getSwitchValue('user-data-dir');
const requestedStage = app.commandLine.getSwitchValue('stage');
// The negative uses the exact otherwise-valid proof stage but launches regular shipped code.
const deniedLeadProof = requestedStage === 'fleet-lead-candidate' && app.commandLine.hasSwitch('orbit-use-normal-proof-negative');
const stage = deniedLeadProof ? 'fleet-lead-normal-denied' : requestedStage;
const leadProof = ['fleet-lead-pass', 'fleet-lead-held', 'fleet-lead-crash', 'fleet-lead-reopen', 'fleet-lead-candidate', 'fleet-lead-invalid-stage'].includes(stage);
let proofMetadata = 0;
if (leadProof) globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'http://127.0.0.1:1234/v1/models', 'Proof blocks every real model/HTTP call');
  assert.equal(init?.method, 'GET');
  assert.equal(new Headers(init?.headers).get('authorization'), null);
  proofMetadata++;
  return Response.json({ data: [{ id: 'orbit-lead-proof-local' }] });
};
const drafts = stage.startsWith('drafts-') && require('./drafts-fixture.cjs')();
const photoBatches = stage.startsWith('photo-batch') && require('./photo-batch-fixture.cjs')();
const providerRelay = stage === 'provider-relay' && require('./relay-fixture.cjs')();
assert.ok(dirname(profile) === root && basename(profile).startsWith('continuity-test-'));
if (process.env.ORBIT_HEADLESS === '1') {
  // A local run on a desktop someone is using: nothing may appear, take focus or notify.
  // Fixtures that need a file replace the dialog again after this.
  const { BrowserWindow, Notification, dialog, shell } = require('electron');
  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'flashFrame']) BrowserWindow.prototype[name] = () => undefined;
  Notification.prototype.show = () => undefined;
  const refused = name => async () => { console.log('Headless run refused', name); return { canceled: true, filePaths: [], response: 0 }; };
  for (const name of ['showOpenDialog', 'showSaveDialog', 'showMessageBox']) dialog[name] = refused(name);
  dialog.showErrorBox = (title, content) => console.log('Headless error box', title, content);
  for (const name of ['openExternal', 'openPath', 'showItemInFolder']) shell[name] = refused(name);
}
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.setFocusable(false);
  win.setSkipTaskbar(true);
  win.setOpacity(0);
  win.webContents.once('did-finish-load', () => check(win).catch(error => {
    // The stack names the failing check; the message alone ("false !== true") does not.
    console.error(stage, error.stack || error.message);
    app.exit(1);
  }));
});
require(leadProof ? '../.cache/fleet-lead-native-proof/main/index.cjs' : '../dist/main/index.cjs');

async function check(win) {
  const contents = win.webContents;
  const run = js => contents.executeJavaScript(js);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async (condition, label, duration = 15_000) => {
    const end = Date.now() + duration;
    while (Date.now() < end) {
      if (await condition()) return;
      await delay(100);
    }
    const current = await saved();
    console.log('Checkpoint lengths', current.threads.map(t => t.messages.map(m => m.text.length)));
    console.log('Paint', await run("[document.visibilityState, document.querySelectorAll('.answer').length, document.querySelector('textarea')?.value.length]"));
    throw new Error('Missing ' + label + '. Last status was ' + await run("[...document.querySelectorAll('[data-watch]')].at(-1)?.dataset.watch"));
  };
  const until = (js, label, duration) => wait(() => run(js), label, duration);
  const status = async name => {
    await until("[...document.querySelectorAll('[data-watch]')].at(-1)?.dataset.watch === " + JSON.stringify(name), name, 72_000);
    console.log(stage + ' / ' + name);
    if (process.env.ORBIT_TEST_CAPTURE === '1') {
      const folder = join(root, 'qa-screenshots');
      await mkdir(folder, { recursive: true });
      const frame = await Promise.race([contents.capturePage(), delay(3500)]);
      if (!frame || frame.isEmpty()) throw new Error('The status frame did not paint.');
      await writeFile(join(folder, 'watch-' + stage + '-' + name.toLowerCase().replace(' ', '-') + '-midnight.png'), frame.toPNG());
    }
  };
  const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const send = async name => {
    await run(`document.querySelector('textarea[aria-label="Message Orbit"]').focus()`);
    await contents.insertText('Scenario ' + name);
    await until(`!!document.querySelector('button[aria-label="Send message"]:enabled')`, 'Send');
    // A click can land while the composer is still settling. Click again only while the text is still unsent.
    for (let attempt = 0; attempt < 5; attempt++) {
      await click('button[aria-label="Send message"]');
      await delay(700);
      if (!(await run(`document.querySelector('textarea[aria-label="Message Orbit"]')?.value.includes(${JSON.stringify('Scenario ' + name)})`))) break;
    }
    // While streaming, the preview holds back an unfinished last word, so "A clear night" shows as "A clear".
    await until(`[...document.querySelectorAll('.answer')].at(-1)?.textContent.includes('A clear')`, 'first delta');
  };
  const saved = async () => JSON.parse(await readFile(join(profile, 'orbit-v1.json'), 'utf8'));
  // ORBIT_SHOWCASE=<folder>: also save a 1280 by 800 picture at twice the pixels for the README and site.
  const showcase = async name => {
    if (!process.env.ORBIT_SHOWCASE) return;
    // The test project lives in this PC's profile folder. Show a sample path, and never save a picture that
    // still names the account or its home folder anywhere on the page.
    const sample = (folders, names) => {
      const swap = text => folders.reduce((value, folder, index) =>
        value.split(folder).join(names[index]).split(folder.replaceAll('\\', '/')).join(names[index]), text);
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) node.nodeValue = swap(node.nodeValue);
      // Tooltips and labels carry the same paths.
      for (const element of document.body.querySelectorAll('*')) {
        for (const attribute of [...element.attributes]) if (attribute.name !== 'class') attribute.value = swap(attribute.value);
      }
    };
    await run('(' + sample + ')(' + JSON.stringify([join(profile, 'goal-project'), profile]) + ','
      + JSON.stringify(['D:\\Projects\\field-notes', 'D:\\Projects']) + ')');
    const os = require('node:os');
    const page = (await run('document.documentElement.outerHTML')).toLowerCase();
    for (const secret of [os.homedir(), os.homedir().replaceAll('\\', '/'), os.userInfo().username]) {
      if (secret && page.includes(secret.toLowerCase())) {
        const where = await run(`[...document.querySelectorAll('body *')].filter(node => !node.children.length &&
          (node.textContent + ' ' + [...node.attributes].map(a => a.value).join(' ')).toLowerCase().includes(${JSON.stringify(secret.toLowerCase())}))
          .map(node => node.tagName + '.' + node.className).slice(0, 5)`);
        throw new Error('The showcase page shows this PC\'s account in ' + where.join(', ') + '. Nothing was saved.');
      }
    }
    const protocol = contents.debugger;
    protocol.attach();
    try {
      await protocol.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
      await run('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))');
      await delay(500);
      const { data } = await protocol.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await writeFile(join(process.env.ORBIT_SHOWCASE, name + '.png'), Buffer.from(data, 'base64'));
    } finally {
      await protocol.sendCommand('Emulation.clearDeviceMetricsOverride');
      protocol.detach();
    }
  };
  if (providerRelay) return providerRelay({ win, run, contents, click, until, wait, saved });
  if (stage === 'setup-connect' || stage === 'setup-skip') {
    await until("document.querySelectorAll('.provider-choice').length === 3", 'three routes');
    if (stage === 'setup-skip') {
      await click('.setup-later');
    } else {
      await click('[data-route="key"]');
      await until("!!document.querySelector('select[data-provider]')", 'provider');
      await run("(() => { const select = document.querySelector('select[data-provider]'); select.value = 'custom'; select.dispatchEvent(new Event('change', { bubbles: true })); })()");
      await until("!!document.querySelector('input[type=url]')?.value.includes('127.0.0.1')", 'isolated endpoint');
      await click('[data-test]');
      await until("!!document.querySelector('#onboard-error')", 'failed setup test');
      assert.equal(await run("document.querySelector('[data-start]') === null"), true);
      assert.equal((await saved()).firstRun, true);
      await click('[data-test]:enabled');
      await until("document.querySelector('.onboard-reply')?.textContent.includes('Hello there.')", 'successful retry');
      await click('[data-start]:enabled');
    }
    await until("!!document.getElementById('message-box')", 'opening chat');
    const data = await saved();
    assert.equal(data.firstRun, false);
    assert.equal(data.threads.length, stage === 'setup-skip' ? 0 : 1);
    if (stage === 'setup-connect') {
      assert.equal(data.threads[0].mode, 'chat');
      assert.equal(data.threads[0].messages.length, 0);
      assert.equal(data.activeConnection, 'local');
      await until("document.getElementById('message-box').value.startsWith('Help me plan a small project.')", 'editable example');
      assert.equal(await run("!!document.querySelector('button[aria-label=\"Send message\"]:enabled')"), true);
    }
    return win.close();
  }
  await until(`!!document.querySelector('textarea[aria-label="Message Orbit"]')`, 'composer');
  if (drafts) return drafts({ win, run, contents, click, until, wait, saved, stage });
  if (stage === 'fleet-plan') return require('./fleet-plan-fixture.cjs')({ win, run, click, until });
  if (stage === 'goal-combine') return require('./goal-combine-fixture.cjs')({ win, run, click, until, profile, showcase });
  if (leadProof || stage === 'fleet-lead-normal-denied') return require('./fleet-lead-native-fixture.cjs')({
    win, run, click, until, profile, stage, metadataCalls: () => proofMetadata,
  });
  if (stage === 'error-paths') return require('./error-paths-fixture.cjs')({ win, run, contents, click, until });
  if (stage.startsWith('history-')) return require('./history-import-fixture.cjs')({ win, run, click, until, saved, profile, stage });
  const dropReceipts = (first, count) => run(`(() => {
    const dataTransfer = new DataTransfer();
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 160;
    const ink = canvas.getContext('2d');
    for (let n = ${first}; n < ${first + count}; n++) {
      ink.fillStyle = ['#F5C291', '#96D8CF', '#FFDDBF'][n % 3]; ink.fillRect(0, 0, 120, 160);
      ink.fillStyle = '#18191B'; ink.font = '16px sans-serif'; ink.fillText('Receipt', 12, 27);
      ink.font = 'bold 30px sans-serif'; ink.fillText(String(n), 12, 68);
      if (${!!photoBatches}) { ink.font = '15px sans-serif'; ink.fillText(['Books', 'Transit', 'Food'][n % 3], 12, 88); }
      for (let y = 98; y < 136; y += 9) ink.fillRect(12, y, 92, 2);
      const blob = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), ch => ch.charCodeAt(0));
      dataTransfer.items.add(new File([blob], 'receipt-' + n + '.png', { type: 'image/png' }));
    }
    window.dispatchEvent(new DragEvent('drop', { dataTransfer }));
  })()`);
  if (photoBatches) return photoBatches({ win, run, contents, click, until, wait, saved, dropReceipts, stage });
  if (stage === 'photo-results') {
    // Screenshots to a receipts table: preset, one request, review against photo numbers, then an approved CSV.
    const target = join(profile, 'receipts.csv');
    require('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    await dropReceipts(1, 3);
    await until("!!document.querySelector('.upload-review input')", 'ready to review');
    await click('.upload-review input');
    const preset = "[...document.querySelectorAll('.screenshot-presets button')].find(b => b.textContent === 'Receipts')";
    await until('!!' + preset, 'receipts preset');
    await run(preset + '.click()');
    await until(`document.querySelector('textarea[aria-label="Message Orbit"]').value.startsWith('List each receipt once.')`, 'editable preset');
    await until("!!document.querySelector('[aria-label=\"Send message\"]:enabled')", 'ready to share');
    await click('[aria-label="Send message"]');
    await until("document.querySelectorAll('.screenshot-review tbody tr').length === 3", 'three reviewed rows', 30_000);
    // Start the picture at the question, so the photos it asked about are in view.
    if (process.env.ORBIT_SHOWCASE) await run("document.querySelector('[data-message-id]')?.scrollIntoView({ block: 'start' })");
    await showcase('screenshot-results');
    assert.deepEqual(await run("Array.from(document.querySelectorAll('.screenshot-review tbody tr:nth-child(2) td'), c => c.textContent)"),
      ['2', 'Inferred: Metro', 'Not visible', '2.10', 'EUR']);
    await run("document.querySelector('.screenshot-review-head button').focus()");
    await click('.screenshot-review-head button');
    await until(`!!document.querySelector('[aria-label="Approve file export"] .primary')`, 'export approval');
    assert.equal(await run(`document.querySelector('[aria-label="Approve file export"] .path-text').textContent`), target);
    await click('[aria-label="Approve file export"] .primary');
    await wait(() => readFile(target, 'utf8').then(() => true, () => false), 'saved CSV');
    assert.equal(await readFile(target, 'utf8'), '\ufeff"Photo","Merchant","Date","Total","Currency"\r\n'
      + '"1","Corner Books","2026-12-01","12.40","EUR"\r\n"2","Inferred: Metro","Not visible","2.10","EUR"\r\n'
      + '"3","Market Hall","2026-12-03","8.75","EUR"\r\n');
    return win.close();
  }
  if (stage === 'photo-answer') {
    for (let batch = 1; batch <= 4; batch++) {
      await dropReceipts(10 * (batch - 1) + 1, 10);
      await until("!!document.querySelector('.upload-review input')", 'ready to review');
      assert.equal(await run("document.querySelector('.upload-review input').checked"), false);
      await click('.upload-review input');
      await until("!!document.querySelector('[aria-label=\"Send message\"]:enabled')", 'ready to share');
      await click('[aria-label="Send message"]');
      await until(`document.querySelectorAll('.sent-uploads').length === ${batch}
        && !!document.querySelector('[aria-label="Send message"]') && !document.querySelector('.upload-review')`, 'batch completed');
    }
    await until("!!document.querySelector('.photo-reference')", 'photo reference');
    assert.equal(await run("[...document.querySelectorAll('.photo-summary strong')].at(-1).textContent"), 'Photos 31 to 40');
    assert.deepEqual(await run("Array.from(document.querySelectorAll('.photo-reference'), e => e.textContent)"), ['photo 37']);
    await run("document.querySelector('.photo-reference').focus()");
    await click('.photo-reference');
    await until("document.querySelector('.image-viewer img')?.naturalWidth === 120", 'cited image');
    assert.equal(await run("document.querySelector('.image-viewer img').alt"), 'receipt-37.png');
    await until("document.activeElement?.getAttribute('aria-label') === 'Close image'", 'preview focus');
    await click('[aria-label="Close image"]');
    await until("document.activeElement?.classList.contains('photo-reference')", 'restored citation focus');
    return win.close();
  }
  if (stage === 'photo-stack') {
    await dropReceipts(1, 214);
    await until("!!document.querySelector('.photo-trim') && !!document.querySelector('.upload-review')", '214 local photos', 60_000);
    assert.match(await run("document.querySelector('.upload-review').textContent"), /214 files on this PC/);
    assert.equal(await run("!!document.querySelector('.upload-review input')"), false);
    // Thumbnails and the send state settle after the review appears; on a loaded runner that can take a frame or two.
    await until("document.querySelector('.send-button').disabled === true", 'send waits for the review');
    await until("document.querySelectorAll('.photo-stack img').length === 3", 'three stacked thumbnails');
    win.setContentSize(800, 600);
    contents.setZoomFactor(2);
    await until("innerWidth <= 405 && innerHeight <= 305 && matchMedia('(forced-colors:active)').matches", 'small high contrast viewport');
    const assertDisclosureVisible = async () => {
      const layout = await run(`(() => {
        const caption = document.querySelector('.composer-caption');
        const review = document.querySelector('.upload-review');
        const send = document.querySelector('.send-button');
        const visible = node => node.getBoundingClientRect().bottom <= innerHeight
          && node.getBoundingClientRect().top >= 0 && node.scrollHeight <= node.clientHeight + 1;
        return { caption: visible(caption), review: visible(review), send: visible(send), text: caption.textContent };
      })()`);
      assert.match(layout.text, /Sent to Demo Connection\./);
      assert.deepEqual({ caption: layout.caption, review: layout.review, send: layout.send },
        { caption: true, review: true, send: true });
    };
    await assertDisclosureVisible();
    await click('.photo-toggle');
    await until("!!document.querySelector('.photo-pages select')", 'paged review');
    await assertDisclosureVisible();
    await run(`(() => { const s = document.querySelector('.photo-pages select'); s.value = '3';
      s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until("document.querySelector('.photo-thumb')?.title === 'receipt-37.png'", 'correct page');
    assert.equal(await run("document.querySelectorAll('.photo-grid img').length"), 12);
    await run("document.querySelector('.photo-grid li:last-child .photo-thumb').focus()");
    await until(`(() => {
      const photo = document.querySelector('.photo-grid li:last-child .photo-thumb');
      const list = document.querySelector('.composer .upload-list').getBoundingClientRect();
      const target = photo.getBoundingClientRect();
      return document.activeElement === photo && target.bottom <= list.bottom && target.top >= list.top;
    })()`, 'photo reached by keyboard focus');
    await assertDisclosureVisible();
    await click('.photo-thumb');
    await until("document.querySelector('.image-viewer img')?.naturalWidth === 120", 'full local preview');
    assert.equal(await run("document.querySelector('.image-viewer img').alt"), 'receipt-37.png');
    await click('[aria-label="Close image"]');
    await click('.photo-remove');
    await until("document.querySelector('.photo-thumb')?.title === 'receipt-38.png'", 'selected photo removed');
    await click('.photo-trim');
    await until("!!document.querySelector('.upload-review input')", 'fresh confirmation');
    assert.equal(await run("document.querySelector('.upload-review input').checked"), false);
    assert.match(await run("document.querySelector('.upload-review').textContent"),
      /Share 10 files with Local model at photos\.invalid for up to six turns/);
    await until("(document.querySelector('.upload-review input').focus(), document.activeElement.matches('.upload-review input'))", 'review checkbox focus');
    await assertDisclosureVisible();
    await click('[aria-label="Remove all 10 photos"]');
    await until("!document.querySelector('.upload-list')", 'selection cleared');
    contents.setZoomFactor(1);
    return win.close();
  }
  if (stage === 'setup-reopen') {
    assert.equal((await saved()).firstRun, false);
    assert.equal(await run("document.querySelector('.onboarding') === null"), true);
    assert.equal(await run("document.getElementById('message-box').value"), '');
    // Exercise the real preload and renderer even on runners without a system backdrop.
    for (const mica of [true, false]) {
      contents.send('orbit:mica', mica);
      await until("document.documentElement.hasAttribute('data-mica') === " + mica, 'window material');
      const shell = await run(`(() => {
        const style = selector => getComputedStyle(document.querySelector(selector));
        return { allowed: matchMedia('(forced-colors:none) and (prefers-reduced-transparency:no-preference)').matches,
          clear: style('html').backgroundColor === 'rgba(0, 0, 0, 0)',
          covered: style('#orbit-main').backgroundImage.includes('40px'),
          caption: style('.thread-bar').webkitAppRegion, button: style('.thread-bar button').webkitAppRegion };
      })()`);
      assert.equal(shell.clear, mica && shell.allowed);
      assert.equal(shell.covered, shell.clear);
      assert.equal(shell.caption, 'drag');
      assert.equal(shell.button, 'no-drag');
    }
    return win.close();
  }
  if (stage === 'sessions') {
    const original = '.chat-history-title[title="Example edits"]';
    const source = join(profile, 'sample', 'notes.txt');
    const command = async text => {
      await until("document.querySelector('#message-box')?.value === ''", 'empty composer');
      await run("document.querySelector('#message-box').focus()");
      await contents.insertText(text);
      await until("!!document.querySelector('.send-button:enabled')", 'send command');
      await click('button[aria-label="Send message"]');
    };
    await until("!!document.querySelector('.chat-history-title')", 'saved task');
    await click(original);
    await until("!!document.querySelector('.scope-bar')", 'task folder');
    await command('/undo');
    const choices = '[aria-label="Changes to include"] input';
    await until('document.querySelectorAll(' + JSON.stringify(choices) + ').length === 2', 'two changes');
    await click('.review-card details.tool-output > summary');
    await run('document.querySelectorAll(' + JSON.stringify(choices) + ')[1].click()');
    await until("document.querySelector('.approval-actions .primary span')?.textContent === 'Apply 1 of 2'", 'partial decision');
    await click('.diff-button');
    await until("document.querySelector('.diff-panel')?.textContent.includes('First')", 'selected preview');
    assert.equal(await run("document.querySelector('.diff-panel')?.textContent.includes('Last')"), false);
    await click(choices);
    await until("document.querySelector('.approval-actions .primary')?.disabled", 'empty selection disabled');
    await click(choices);
    await until("!!document.querySelector('.approval-actions .primary:enabled')", 'explicit approval');
    assert.equal(await readFile(source, 'utf8'), 'Updated\r\nKeep\r\nChanged\r\n');
    // The card ignores a press without a pointer in its first half second.
    await delay(600);
    await click('.approval-actions .primary');
    await wait(async () => (await saved()).threads[0].steps[1]?.checkpoint, 'first review receipt');
    assert.equal(await readFile(source, 'utf8'), 'First\r\nKeep\r\nChanged\r\n');
    await until("!!document.querySelector('.send-button:not([aria-label=Stop])') && !document.querySelector('.approval-actions')", 'ready to undo');
    await command('/undo');
    await until("!!document.querySelector('.approval-actions .primary:enabled')", 'restore review');
    assert.equal(await readFile(source, 'utf8'), 'First\r\nKeep\r\nChanged\r\n');
    await delay(600);
    await click('.approval-actions .primary');
    await wait(async () => (await saved()).threads[0].steps[2]?.checkpoint, 'restore receipt');
    await until("!!document.querySelector('.send-button:not([aria-label=Stop])') && !document.querySelector('.approval-actions')", 'ready to branch');
    await command('/branch Alternate route');
    await until("document.querySelector('.chat-history-title[aria-current=page]')?.textContent === 'Alternate route'", 'independent session');
    const copy = (await saved()).threads.find(item => item.title === 'Alternate route');
    assert.equal(copy.mode, 'plan');
    assert.ok(!copy.steps && !copy.queued && !copy.resume);
    await command('/resume Example edits');
    await until("document.querySelector('.palette-list [role=option]')?.textContent === 'Example edits'", 'saved session picker');
    await click('.palette-list [role=option]');
    await until("document.querySelector('.chat-history-title[aria-current=page]')?.textContent === 'Example edits'", 'return to original');

    // Don't send an earlier preview if the command file changed before submission.
    const commands = join(profile, 'sample', '.orbit', 'commands');
    await mkdir(commands, { recursive: true });
    const digest = join(commands, 'digest.md');
    await writeFile(digest, 'Summarize the notes.');
    await run("document.querySelector('#message-box').focus()");
    await contents.insertText('/digest');
    await until("document.querySelector('#composer-menu')?.textContent.includes('Summarize the notes.')", 'project command preview');
    await writeFile(digest, 'List the headings.');
    await click('button[aria-label="Send message"]');
    await until("document.querySelector('.composer-wrap [role=alert]')?.textContent.includes('command changed')", 'changed command warning');
    assert.equal(await run("document.getElementById('message-box').value"), '/digest');
    console.log('Changed project command kept the original draft.');
    return win.close();
  }
  if (stage === 'stall') {
    // Verify each marked row before paint, even if the window is occluded.
    const motion = await run(`
      window.arrivals = [];
      new MutationObserver(changes => {
        for (const { target } of changes) {
          if (!target.hasAttribute('data-arriving')) continue;
          window.arrivals.push([target.closest('[role=article]')?.className, getComputedStyle(target).animationName]);
        }
      }).observe(document.body, { subtree: true, attributeFilter: ['data-arriving'] });
      matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)').matches
    `);
    await send('stall');
    await status('Watching');
    await status('Restarted');
    await status('Done');
    assert.deepEqual(await run('window.arrivals'), motion ? [['user-row', 'message-in'], ['assistant-row', 'message-in']] : [],
      'Only the send and first reply enter; not a continuation, token or saved row.');
    await send('stop');
    await status('Watching');
    await click('button[aria-label="Stop"]');
    await status('Stopped early');
  } else if (stage === 'off') {
    await send('off');
    await status('Off');
    await click('button[aria-label="Stop"]');
    await status('Stopped early');
  } else if (stage === 'budget') {
    await until(`!!document.querySelector('.chat-history-title[title="One minute"]')`, 'the budget chat');
    await click('.chat-history-title[title="One minute"]');
    await delay(250);
    await send('budget');
    await status('Watching');
    await status('Needs you');
    await run("[...document.querySelectorAll('.reply-error button')].find(b => b.textContent === 'Resume').click()");
    await status('Done');
  } else if (stage === 'queued') {
    await send('queued');
    await status('Watching');
    await run(`document.querySelector('textarea[aria-label="Message Orbit"]').focus()`);
    await contents.insertText('Scenario follow');
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    await until("document.querySelector('.queue-text')?.textContent === 'Scenario follow'", 'the queued note');
    await wait(async () => (await saved()).threads.some(thread => thread.resume && thread.queued?.[0] === 'Scenario follow'
      && thread.messages.at(-1)?.text === 'A clear night'), 'saved queue and checkpoint');
    return app.exit(0);
  } else if (stage === 'queued-verify') {
    await wait(async () => (await saved()).threads.some(thread => !thread.resume && !thread.queued
      && thread.messages.at(-1)?.text === 'Noted.' && thread.messages.at(-1)?.status === 'done'), 'resumed reply and sent follow-up', 72_000);
  } else if (stage === 'changed' || stage === 'disabled') {
    // The saved reply must not resume: its endpoint changed, or auto-continue is off. No request may reach the provider.
    await until(`!!document.querySelector('.chat-history-title[title="Scenario close"]')`, 'the close chat');
    await click('.chat-history-title[title="Scenario close"]');
    await delay(250);
    await status('Needs you');
  } else {
    if (stage === 'crash' || stage === 'verify') {
      await status('Done');
      await until("document.body.innerText.includes('A clear night is ideal for stargazing.')", 'one recovered answer');
      // The text can show before the final save. Wait for the file to record the finished reply before closing.
      await wait(async () => (await saved()).threads.every(thread => !thread.resume && thread.messages.at(-1)?.status !== 'streaming'), 'settled save');
    }
    if (stage !== 'verify') {
      await send(stage);
      await status('Watching');
      await wait(async () => (await saved()).threads.some(thread => thread.resume &&
        thread.messages.at(-1)?.text === 'A clear night'), 'atomic checkpoint');
      if (stage === 'crash') return app.exit(0);
    }
  }
  win.close();
}
