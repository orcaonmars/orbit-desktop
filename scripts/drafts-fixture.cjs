// Three real application launches on one disposable profile. Capture the registered
// shortcut locally so this check never takes over a shortcut on the host desktop.
const assert = require('node:assert/strict');
const { BrowserWindow, globalShortcut } = require('electron');

module.exports = () => {
  let openQuick;
  globalShortcut.register = (key, show) => {
    if (key === 'Alt+Shift+Space') openQuick = show;
    return true;
  };
  return async ({ win, run, contents, click, until, wait, saved, stage }) => {
    const orchard = '.chat-history-title[title="Orchard"]';
    const meadow = '.chat-history-title[title="Meadow"]';
    const box = "document.querySelector('#message-box')";
    const select = async selector => {
      await click(selector);
      await until(`document.querySelector('${selector}')?.ariaCurrent === 'page'`, 'selected chat');
    };
    const type = async text => {
      await run(box + '.focus()');
      await contents.insertText(text);
      assert.equal(await run(box + '.value'), text);
    };
    const standalone = '  新草稿 🌱\nSecond line  ';
    const question = 'Quick question';
    const sent = 'Send this draft.';
    const removed = 'Do not send this note.';
    if (stage === 'drafts-write') {
      await type(standalone);
      await click('button[aria-label="Temporary chat"]');
      await until("!!document.querySelector('.temporary-banner')", 'temporary chat');
      await type('Temporary text only.');
      await select(orchard);
      await type(sent);
      await select(meadow);
      await type(removed);
    } else if (stage === 'drafts-read') {
      assert.equal(await run(box + '.value'), standalone);
      await run(box + '.select()');
      await contents.insertText('');
      await until(box + ".value === ''", 'erased standalone draft');
      await select(meadow);
      assert.equal(await run(box + '.value'), removed);
      await click('.chat-history-row.active summary');
      await until("!!document.querySelector('.thread-actions[open] .danger-text')", 'delete action');
      await click('.thread-actions[open] .danger-text');
      await until(`!document.querySelector('${meadow}')`, 'deleted chat');
      await until("!!document.querySelector('.toast button')", 'undo');
      await click('.toast button');
      await until(`!!document.querySelector('${meadow}')`, 'chat back after undo');
      await select(meadow);
      assert.equal(await run(box + '.value'), removed);
      // Deleted again. The app closes before the time for Undo is over, and the chat must still be gone after the restart.
      await click('.chat-history-row.active summary');
      await until("!!document.querySelector('.thread-actions[open] .danger-text')", 'delete action again');
      await click('.thread-actions[open] .danger-text');
      await until(`!document.querySelector('${meadow}')`, 'chat deleted again');
      await select(orchard);
      assert.equal(await run(box + '.value'), sent);
      await click('button[aria-label="Send message"]');
      await until("document.body.innerText.includes('Draft received.')", 'deliberate send');
    } else {
      assert.equal(await run(box + '.value'), '');
      assert.ok(!(await saved()).threads.some(thread => thread.id === 'Meadow'));
      await select('.chat-history-title[title="Send this draft."]');
      assert.equal(await run(box + '.value'), '');
    }

    openQuick();
    const panel = () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('quick-ask=1'));
    await wait(() => Boolean(panel()), 'Quick Ask window');
    const quick = panel().webContents;
    const read = js => quick.executeJavaScript(js);
    await wait(() => read("document.querySelector('.quick-model')?.textContent === 'Local model'"), 'Quick Ask ready');
    const input = "document.querySelector('.quick-compose textarea')";
    if (stage === 'drafts-write') {
      await read(input + '.focus()');
      await quick.insertText(question);
      assert.equal(await read(input + '.value'), question);
      // Close without waiting out the debounce.
    } else if (stage === 'drafts-read') {
      assert.equal(await read(input + '.value'), question);
      await read("document.querySelector('.quick-compose .send-button').click()");
      await wait(() => read("document.body.innerText.includes('Draft received.')"), 'deliberate Quick Ask send');
    } else assert.equal(await read(input + '.value'), '');
    win.close();
  };
};
