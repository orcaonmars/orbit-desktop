// Runs the production renderer and preload with a disposable profile and no provider.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { basename, dirname, resolve } = require('node:path');

const profile = app.commandLine.getSwitchValue('user-data-dir');
assert.equal(dirname(profile), resolve('.cache'));
assert.match(basename(profile), /^(continuity|motion)-test-/);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const chat = { id: 'work', title: 'Sample chat', mode: 'chat', updated: 2, connectionId: 'local',
  messages: [{ id: 'before', role: 'user', text: 'Earlier note', status: 'done' }] };
const later = { id: 'other', title: 'Another chat', mode: 'chat', updated: 1, connectionId: 'local',
  messages: [{ id: 'other-note', role: 'user', text: 'Another note', status: 'done' }] };
const history = { ...later, id: 'long', title: 'Long chat', messages: Array.from({ length: 2000 }, (_, i) => ({
  id: 'past-' + i, role: i % 2 ? 'assistant' : 'user', status: 'done',
  text: i % 2 ? 'Earlier **answer ' + i + '**\n\n- Read the first entry\n- Measure another line\n- Finish the note\n- Keep a copy' : 'Question ' + i,
})) };
const answer = 'The lamp is on.\n\n~~~text lamps.txt\n1 lamp\n~~~';
const ok = value => ({ ok: true, value });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let releaseInitial;
const ready = new Promise(resolve => { releaseInitial = resolve; });
for (const [name, value] of Object.entries({
  initial: {
    firstRun: false, theme: 'dark', activeConnection: 'local', threads: [chat, later, history], prompts: [], personas: [],
    connections: [{ id: 'local', name: 'Demo', model: 'Local model', kind: 'custom', url: 'http://127.0.0.1:1/v1' }],
    whatsNew: { available: false, show: false }, sidebarCollapsed: false,
  },
  sidebarCollapsed: true, dictationProbe: { available: false }, commands: [], skillProblem: undefined,
  updateReady: false, phoneStatus: { devices: [], listening: false }, chatDraft: undefined,
})) ipcMain.handle('orbit:' + name, async () => {
  if (name === 'initial') await ready;
  return ok(value);
});

let copied;
ipcMain.handle('orbit:copy', (_event, text) => { copied = text; return ok(); });

let count = 0;
let finishStream;
ipcMain.handle('orbit:send', async (event, id, text) => {
  assert.equal(id, chat.id);
  const trip = ++count;
  if (text === 'Fail locally') return { ok: false, error: 'Offline fixture' };
  if (text === 'Slow reply' || text === 'Hidden reply') {
    const stream = delta => event.sender.send('orbit:stream', { threadId: id, delta });
    await new Promise(resolve => {
      finishStream = reveal => { if (reveal) stream('The lamp '); resolve(); };
      if (text === 'Slow reply') stream('The lamp ');
    });
    stream('is on.');
    await pause(60);
  }
  if (text === 'Hidden reply') chat.title = 'Hidden reply saved';
  chat.messages.push({ id: 'question-' + trip, role: 'user', text, status: 'done' },
    { id: 'answer-' + trip, role: 'assistant', text: answer, status: 'done' });
  return ok(chat);
});

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1440, height: 1040, webPreferences: {
    offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true,
    preload: resolve('dist/preload/index.cjs'),
  } });
  const contents = win.webContents;
  contents.on('paint', () => {});
  contents.setFrameRate(50);
  const run = js => contents.executeJavaScript(js).catch(error => {
    throw Error('Renderer fixture: ' + js.slice(0, 180), { cause: error });
  });
  const wait = async (expression, label) => {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (typeof expression === 'function' ? expression() : await run('Boolean(' + expression + ')')) return;
      await pause(25);
    }
    throw Error('Missing ' + label);
  };
  const click = async selector => {
    const query = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(`(() => { const target = ${query}; if (!target) return false; target.click(); return true; })()`, selector);
  };
  // Hold the actual production chunk: the first streamed and saved reply must remain usable.
  let releaseFormatter;
  contents.session.webRequest.onBeforeRequest(({ url }, done) => {
    if (/\/reply-markdown-[\w-]+\.js$/.test(url)) releaseFormatter = () => done({});
    else done({});
  });
  await contents.loadFile(resolve('dist/ui/index.html'));
  contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1040, deviceScaleFactor: 1, mobile: false,
  });
  const preference = (reduce = false, forced = false) => contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' },
      { name: 'forced-colors', value: forced ? 'active' : 'none' }],
  });
  await preference();
  const zoom = Number(app.commandLine.getSwitchValue('motion-zoom')) || 1;
  contents.setZoomFactor(zoom);
  await wait(`innerWidth === ${1440 / zoom}`, 'fixture viewport');
  // Stabilize the resize/media-query effect before the first clickable screen.
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  releaseInitial();
  await wait("document.querySelector('.model-chip')?.textContent.includes('Local model')", 'demo connection');
  const narrow = 1440 / zoom <= 900;
  await wait(`Boolean(document.querySelector('.sidebar')) === ${!narrow}`, 'initial sidebar layout');
  await run(`
    window.motionEvents = [];
    window.pausePanel = false;
    document.addEventListener('animationstart', event => {
      const target = event.target;
      if (event.animationName === 'message-in') {
        window.motionEvents.push(target.closest('.user-row') ? 'send' : 'answer');
      } else if (event.animationName === 'panel-in') {
        window.motionEvents.push('panel');
        if (window.pausePanel) target.getAnimations().find(item => item.animationName === 'panel-in').pause();
      }
    });
  `);
  const events = () => run('window.motionEvents.splice(0)');
  const messages = async () => (await events()).filter(event => event !== 'panel');
  const motionDone = () => wait("!document.querySelector('[data-arriving], [data-panel-entering]')", 'motion to finish');
  const showSidebar = async () => {
    if (!await run("!!document.querySelector('.sidebar')")) await click('[aria-label="Show sidebar"]');
    await wait("document.querySelector('.sidebar')", 'sidebar opens');
  };
  const selectChat = async title => {
    await showSidebar();
    await click('.chat-history-title[title="' + title + '"]');
    await motionDone();
    assert.deepEqual(await messages(), []);
  };
  const send = async text => {
    const id = count + 1;
    await run(`(() => {
      const entry = document.getElementById('message-box');
      entry.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(entry, ${JSON.stringify(text)});
      entry.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click('[aria-label="Send message"]:enabled');
    return id;
  };
  const verify = async (id, expected) => {
    await wait(`document.querySelector('[data-message-id="answer-${id}"]')`, 'saved reply');
    await motionDone();
    assert.deepEqual((await messages()).sort(), expected.slice().sort());
    assert.equal(await run('document.activeElement.id'), 'message-box');
  };

  await selectChat('Sample chat');
  assert.equal(releaseFormatter, undefined, 'No Markdown request on an empty or user-only chat');
  const first = await send('Slow reply');
  await wait("document.querySelector('.assistant-row[aria-busy] .plain-reply')?.textContent === 'The lamp'", 'readable streamed text');
  finishStream(false);
  await wait("document.querySelector('.last-reply .plain-reply')", 'readable saved text');
  await verify(first, ['send', 'answer']);
  await click('.last-reply [aria-label="Copy reply"]');
  await wait("document.querySelector('.last-reply [aria-label=\"Copy reply\"]')?.title === 'Copied'", 'copy before formatting');
  assert.equal(copied, answer);
  // Open a long transcript while the first import is outstanding. A reader can already
  // move through history and focus a reply before list spacing and code blocks settle.
  await selectChat('Long chat');
  await wait("document.querySelectorAll('.plain-reply').length === 30", 'latest page as text');
  assert.equal(await run("document.querySelectorAll('[data-message-id]').length"), 60);
  const row = "document.querySelector('[data-message-id=past-1971]')";
  const rowTop = () => run(row + '.getBoundingClientRect().top');
  await run("document.fonts.ready.then(() => true)");
  await run("document.querySelector('.thread').addEventListener('scroll', () => { window.readerMoved = true; }, { once: true })");
  await run(row + ".scrollIntoView({block: 'center'}); " + row + ".querySelector('[aria-label=\"Copy reply\"]').focus({preventScroll: true})");
  await wait("window.readerMoved", 'scrolling to an earlier reply');
  const before = await rowTop();
  await wait(() => typeof releaseFormatter === 'function', 'local reply formatter request');
  releaseFormatter();
  await wait("document.querySelector('.last-reply strong')?.textContent === 'answer 1999' && !document.querySelector('.plain-reply')", 'formatted history');
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.ok(Math.abs(await rowTop() - before) < 2, 'Formatting keeps the selected message in place');
  assert.equal(await run("document.activeElement === " + row + ".querySelector('[aria-label=\"Copy reply\"]')"), true);
  assert.deepEqual(await messages(), [], 'Loading formatting must not replay the reply entrance');
  await click('.earlier-messages');
  await wait("document.querySelectorAll('[data-message-id]').length === 120", 'earlier page');
  assert.ok(Math.abs(await rowTop() - before) < 2, 'Earlier replies preserve the reading position');
  await selectChat('Sample chat');
  await wait("document.querySelector('.last-reply .code-block')", 'formatted answer');
  console.log('Motion: instant turns at ' + await run('innerWidth') + ' CSS pixels');
  for (let index = 0; index < 3; index++) {
    await verify(await send('Same prompt'), ['send', 'answer']);
  }
  await send('Fail locally');
  await wait("document.getElementById('message-box')?.value === 'Fail locally'", 'failed draft restored');
  await motionDone();
  assert.ok((await messages()).every(event => event === 'send'));

  console.log('Motion: live and hidden reply');
  const slow = await send('Slow reply');
  await wait("window.motionEvents.filter(e => e === 'answer').length === 1", 'first answer entrance');
  finishStream(false);
  await verify(slow, ['send', 'answer']);
  const hidden = await send('Hidden reply');
  await wait("window.motionEvents.includes('send')", 'send paints while thread is visible');
  assert.deepEqual(await messages(), ['send']);
  await selectChat('Another chat');
  finishStream(true);
  await selectChat('Hidden reply saved');
  await wait(`document.querySelector('[data-message-id="answer-${hidden}"]')`, 'hidden answer saved');
  assert.deepEqual(await messages(), []);

  console.log('Motion: panel opening and focus');
  await click('button[aria-label="Canvas"]');
  await wait("document.querySelector('.canvas-panel')", 'Canvas panel');
  await motionDone();
  assert.deepEqual(await events(), ['panel']);
  // Hold the deferred focus work from closing Canvas until Help has taken focus.
  // This reproduces a rapid transition without depending on a particular frame rate.
  await run(`
    (() => {
      const request = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const queued = new Map();
      let next = 0;
      window.requestAnimationFrame = callback => { queued.set(--next, callback); return next; };
      window.cancelAnimationFrame = id => { if (id < 0) queued.delete(id); else cancel(id); };
      window.releaseFrames = () => {
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        for (const callback of queued.values()) callback(performance.now());
      };
    })();
  `);
  await click('[aria-label="Close canvas"]');
  await wait("!document.querySelector('.canvas-panel')", 'Canvas closes');
  await send('/help');
  await wait("document.querySelector('.side-panel')", 'help panel');
  await wait("document.activeElement.getAttribute('aria-label') === 'Close preview'", 'Help takes focus');
  await run('window.releaseFrames()');
  await motionDone();
  assert.deepEqual(await events(), ['panel']);
  assert.equal(await run("document.activeElement.getAttribute('aria-label')"), 'Close preview');
  await click('[aria-label="Close preview"]');
  await wait("document.activeElement.id === 'message-box'", 'focus returns when the last panel closes');

  console.log('Motion: preference changes');
  for (const [reduce, forced] of [[true, false], [false, true]]) {
    await showSidebar();
    await motionDone();
    await events();
    await preference(reduce, forced);
    if (narrow) await click('[aria-label="Collapse sidebar"]');
    await verify(await send('Motion disabled'), []);
    if (await run("!!document.querySelector('.sidebar')")) await click('[aria-label="Collapse sidebar"]');
    await wait("!document.querySelector('.sidebar')", 'sidebar clears before reopening');
    await showSidebar();
    assert.equal(await run("getComputedStyle(document.querySelector('.sidebar')).animationName"), 'none');
    await preference();
    await pause(250);
    assert.deepEqual(await events(), []);
    await click('[aria-label="Collapse sidebar"]');
    await wait("!document.querySelector('.sidebar')", 'sidebar closes');
    await run('window.pausePanel = true');
    await showSidebar();
    await wait("window.motionEvents.includes('panel')", 'sidebar entrance');
    await preference(reduce, forced);
    await motionDone();
    await preference();
    await pause(250);
    assert.deepEqual(await events(), ['panel']);
    await run('window.pausePanel = false');
  }
  const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    const event = { key, code: key, windowsVirtualKeyCode, modifiers };
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    if (key === 'Enter') await contents.debugger.sendCommand('Input.dispatchKeyEvent', { ...event, type: 'char', text: '\r' });
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  };
  if (narrow) {
    const viewport = (width, height) => contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: false });
    await click('[aria-label="Collapse sidebar"]');
    await viewport(800, 600);
    contents.focus();
    await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await preference(true, true);
    await run("document.querySelector('[aria-label=\"Show sidebar\"]').focus()");
    await key('Enter', 13);
    await wait("document.activeElement.getAttribute('aria-label') === 'Collapse sidebar'", 'sidebar receives focus');
    assert.equal(await run("document.querySelector('main').inert"), true);
    await key('Tab', 9, 8);
    await wait("document.activeElement.closest('.sidebar') && document.activeElement.getAttribute('aria-label') !== 'Collapse sidebar'", 'reverse wrap');
    await key('Tab', 9);
    await wait("document.activeElement.getAttribute('aria-label') === 'Collapse sidebar'", 'forward wrap');
    await key('Escape', 27);
    await wait("document.activeElement.getAttribute('aria-label') === 'Show sidebar' && !document.querySelector('main').inert", 'Escape returns focus');
    await key('Enter', 13);
    await wait("document.querySelector('.sidebar[aria-modal=true]')", 'reopen navigation');
    await viewport(2000, 1040);
    await wait("!document.querySelector('.sidebar[aria-modal=true]') && !document.querySelector('main').inert", 'wide workspace remains nonmodal');
  }
  // Exercise the real selector, renderer and CSS at 200% with a 400 CSS-pixel viewport.
  // The disposable profile contains only the synthetic history above.
  if (zoom === 2) {
    if (!await run("!!document.querySelector('[aria-label=\"Settings\"]')")) await click('[aria-label="Show sidebar"]');
    await click('[aria-label="Settings"]');
    await wait("!!document.getElementById('interface-language')", 'language choice');
    await run("const select = document.getElementById('interface-language'); select.value = 'zh-CN'; select.dispatchEvent(new Event('change', {bubbles:true}));");
    await wait("document.documentElement.lang === 'zh-CN' && document.getElementById('settings-heading')?.textContent === '设置'", 'Chinese Settings');
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {width:800, height:600, deviceScaleFactor:1, mobile:false});
    await wait("innerWidth === 400", 'narrow Chinese Settings');
    await run("document.getElementById('interface-language').scrollIntoView({block:'center'})");
    await wait(`(() => { const field = document.getElementById('interface-language');
      const label = field.labels[0]; const rect = field.getBoundingClientRect();
      return field.value === 'zh-CN' && label.textContent === '语言' && rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth + 1 && label.scrollWidth <= label.clientWidth + 1;
    })()`, 'language picker fits at double size');
    contents.focus();
    await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await wait("document.getElementById('thread-sidebar-toggle')?.getAttribute('aria-label') === '显示侧边栏'", 'Chinese sidebar toggle');
    await run("document.getElementById('thread-sidebar-toggle').focus()");
    await key('Enter', 13);
    await wait("document.activeElement.closest('.sidebar[aria-modal=true]') && document.querySelector('main').inert", 'Chinese sidebar receives focus');
    await key('Escape', 27);
    await wait("document.activeElement.id === 'thread-sidebar-toggle' && !document.querySelector('main').inert", 'Chinese sidebar returns focus at 200%');
    await run("document.getElementById('interface-language').value = 'en'; document.getElementById('interface-language').dispatchEvent(new Event('change', {bubbles:true}));");
    await wait("document.documentElement.lang === 'en' && document.getElementById('settings-heading')?.textContent === 'Settings'", 'switch back without restarting');
  }
  console.log('Renderer motion: instant and streamed replies, history, three panels, focus and accessibility passed.');
  app.exit(0);
}).catch(error => { console.error(error.stack); app.exit(1); });
