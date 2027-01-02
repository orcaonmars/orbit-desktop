// Only the native file dialog is substituted. The real worker, review, IPC and profile write run.
const assert = require('node:assert/strict');
const { dialog } = require('electron');
const { join } = require('node:path');
const { writeFile } = require('node:fs/promises');

module.exports = async ({ win, run, click, until, saved, profile, stage }) => {
  const file = join(profile, 'conversations.json');
  const reply = '<button>Example</button>\n\n```html\n<section>Example</section>\n```';
  const turn = (parent, role, text) => ({ parent, message: { author: { role }, content: { content_type: 'text', parts: [text] } } });
  const sample = { id: 'transit', title: 'Travel notes', current_node: 'b', update_time: 1_700_000_000,
    mapping: { a: turn(null, 'user', 'Which train?'), b: turn('a', 'assistant', reply), c: turn('a', 'assistant', 'Unselected') } };
  const other = { id: 'other', title: 'Second chat', mapping: { a: turn(null, 'user', 'Is it direct?') } };
  const reopen = stage === 'history-reopen';
  if (reopen) win.setContentSize(1280, 800);
  await writeFile(file, JSON.stringify(reopen ? [other, sample] : [sample, other, sample, { mapping: {} }]));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  await until("[...document.querySelectorAll('.sidebar-row')].some(n => n.textContent === 'Library')", 'Library');
  await run("[...document.querySelectorAll('.sidebar-row')].find(n => n.textContent === 'Library').click()");
  await until("!!document.querySelector('.library-tabs')", 'Library sections');
  await run("[...document.querySelectorAll('.library-tabs button')].find(n => n.textContent === 'Chat backups').click()");
  await until("!!document.querySelector('.history-picker')", 'history card');
  await click('.history-picker summary');
  if (!reopen) {
    win.setContentSize(800, 600);
    win.webContents.setZoomFactor(2);
    await until("innerWidth <= 405 && matchMedia('(forced-colors:active)').matches", 'high contrast at 200%');
  }
  await click('.history-picker .secondary');
  await until("!!document.querySelector('#history-counts')", 'local preview');
  if (reopen) {
    assert.match(await run("document.querySelector('#history-counts').textContent"), /0 new chats.*2 duplicates/);
    assert.equal(await run("!!document.querySelector('.history-picker .primary')"), false);
    assert.equal(await run("document.querySelector('.sidebar')?.textContent.includes('Undated')"), true);
    assert.deepEqual((await saved()).threads.map(chat => chat.title), ['Edited title', 'Second chat']);
    return win.close();
  }
  assert.match(await run("document.querySelector('#history-counts').textContent"), /2 new chats.*3 messages.*1 duplicate.*1 skipped.*Latest/);
  assert.equal((await saved()).threads.length, 0);
  await until("document.activeElement.textContent === 'Cancel'", 'Cancel by default');
  assert.equal(await run("document.querySelector('.library-page').scrollWidth <= document.querySelector('.library-page').clientWidth + 1"), true);
  await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true,cancelable:true}))");
  await until("document.activeElement.textContent === 'Choose export'", 'focus restored');
  assert.equal((await saved()).threads.length, 0);
  await click('.history-picker .secondary');
  await until("!!document.querySelector('#history-counts')", 'new preview');
  await click('.history-picker .primary');
  await until("document.querySelector('.history-picker .primary')?.textContent === 'Open latest chat'", 'saved');
  const [latest] = (await saved()).threads;
  assert.deepEqual(latest.messages.map(message => message.text), ['Which train?', reply]);
  await click('.history-picker .primary');
  await until("!!document.querySelector('[aria-label=\"Imported reply\"]')", 'open latest');
  assert.equal(await run("document.querySelector('.answer .plain-reply').textContent"), reply);
  assert.equal(await run("document.querySelector('.history-reference[role=note]').textContent"), 'Imported messages stay out of model requests.');
  assert.equal(await run("!!document.querySelector('.answer button, .answer section, .answer a, .answer img, [aria-label=Edit]')"), false);
  assert.equal(await run("window.orbit.retryMessage(" + JSON.stringify(latest.id) + "," + JSON.stringify(latest.messages[1].id) + ").then(r=>r.ok)"), false);
  assert.equal(await run("window.orbit.rename(" + JSON.stringify(latest.id) + ",'Edited title').then(r=>r.ok)"), true);
  win.webContents.setZoomFactor(1);
  return win.close();
};
