// Drive the real renderer; the picker and clipboard are isolated and no Fleet task may start.
const assert = require('node:assert/strict');
const { dialog, ipcMain } = require('electron');
const { once, EventEmitter } = require('node:events');

/** Deferred IPC at the real renderer boundary; no model server or task execution. */
async function checkDraftReplies({ run, click, until, fill, changeFolder, folder }) {
  const gates = new EventEmitter();
  const waitFor = event => once(gates, event, { signal: AbortSignal.timeout(10_000) }).then(([release]) => release);
  const goal = text => fill('#plan-goal', text);
  const draftButton = '.fleet-plan .fleet-row-actions > button.secondary';
  const drafting = () => click(draftButton);
  const settled = () => until(
    '!!document.querySelector(' + JSON.stringify(draftButton + ':enabled') + ') || !!document.querySelector(".fleet-plan fieldset")',
    'draft request settled');
  const readGoal = () => run('document.querySelector("#plan-goal").value');
  const tasks = () => run('document.querySelectorAll(".fleet-plan fieldset").length');
  const suggestions = (goal, folder) => ({ ok: true, value: {
    goal, folder, parallel: 1, turns: 8, minutes: 15,
    tasks: [{ name: 'Check the list', scope: 'src', after: [] }, { name: 'Update the guide', scope: 'docs', after: [] }],
  } });
  const model = 'Example model';
  const firstGoal = await readGoal();
  let probes = 0;
  const drafts = [];
  ipcMain.removeHandler('orbit:probeLocal');
  ipcMain.handle('orbit:probeLocal', (_, kind) => {
    assert.equal(kind, 'lmstudio');
    if (++probes === 1) return new Promise(release => gates.emit('probe', release));
    return { ok: true, value: [model] };
  });
  ipcMain.removeHandler('orbit:fleetDraftGoal');
  ipcMain.handle('orbit:fleetDraftGoal', (_, requestedGoal, requestedFolder, requestedModel) => {
    drafts.push([requestedGoal, requestedFolder, requestedModel]);
    // Let an incorrect obsolete draft finish so the baseline fails on its actual behavior.
    if (requestedGoal === firstGoal) return suggestions(requestedGoal, requestedFolder);
    return new Promise(release => gates.emit('draft', release));
  });

  const probe = waitFor('probe');
  await drafting();
  const finishProbe = await probe;
  const secondGoal = 'Export receipts and notes';
  await goal(secondGoal);
  finishProbe({ ok: true, value: [model] });
  await settled();
  assert.deepEqual(drafts, [], 'An old model lookup must not request a draft for superseded inputs');
  assert.equal(await readGoal(), secondGoal);

  let pending = waitFor('draft');
  await drafting();
  let finish = await pending;
  assert.equal(probes, 2, 'The obsolete lookup must not populate the model picker');
  assert.deepEqual(drafts.at(-1), [secondGoal, folder, model]);
  const latestGoal = '整理最新收据';
  await goal(latestGoal);
  finish(suggestions(secondGoal, folder));
  await settled();
  assert.equal(await readGoal(), latestGoal, 'A late suggestion must not replace the new goal');
  assert.equal(await tasks(), 0);

  pending = waitFor('draft');
  await drafting();
  finish = await pending;
  assert.deepEqual(drafts.at(-1), [latestGoal, folder, model]);
  const latestFolder = folder + '-new';
  await changeFolder(latestFolder);
  finish({ ok: false, error: 'The old project could not be drafted.' });
  await settled();
  assert.equal(await run('document.querySelector(".fleet-plan [role=alert]")?.textContent ?? ""'), '',
    'An obsolete error must not be announced for the new folder');
  assert.equal(await readGoal(), latestGoal);
  assert.equal(await tasks(), 0);

  pending = waitFor('draft');
  await drafting();
  finish = await pending;
  assert.deepEqual(drafts, [[secondGoal, folder, model], [latestGoal, folder, model], [latestGoal, latestFolder, model]]);
  finish(suggestions(latestGoal, latestFolder));
  await until('document.querySelectorAll(".fleet-plan fieldset").length === 2', 'current suggestions');
  assert.equal(await readGoal(), latestGoal);
  assert.equal(await run('document.querySelector(".fleet-plan fieldset input").value'), 'Check the list');
  await click(draftButton); // Discard the fixture suggestions before the existing manual-plan flow.
  await changeFolder(folder);
  await goal(firstGoal);
}

module.exports = async ({ win, run, click, until }) => {
  const folder = 'D:\\Projects\\Example';
  let selectedFolder = folder;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedFolder] });
  let copy;
  ipcMain.removeHandler('orbit:copy');
  ipcMain.handle('orbit:copy', (_, text) => { copy = text; return { ok: true }; });
  const fill = async (selector, text) => {
    await run(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, ${JSON.stringify(text)});
      node.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };
  await until("[...document.querySelectorAll('.sidebar-row')].some(n => n.textContent === 'Task fleet')", 'Fleet navigation');
  await run("[...document.querySelectorAll('.sidebar-row')].find(n => n.textContent === 'Task fleet').click()");
  await until("!!document.querySelector('[data-fleet=plan]')", 'local plan tab');
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('#plan-goal')", 'goal');
  await fill('#plan-goal', 'Export selected receipts');
  assert.equal(await run("document.querySelector('.fleet-plan .primary').disabled"), true);
  await click('.fleet-plan .fleet-folder-row button');
  const ready = "!!document.querySelector('.fleet-plan .primary:enabled')";
  await until(ready, 'project chosen');
  const changeFolder = async path => {
    selectedFolder = path;
    await click('.fleet-plan .fleet-folder-row button');
    await until('document.querySelector(".fleet-plan .fleet-folder-path").textContent === ' + JSON.stringify(path), 'project changed');
  };
  await checkDraftReplies({ run, click, until, fill, changeFolder, folder });
  await until(ready, 'manual draft ready');
  await click('.fleet-plan .primary');
  await until("document.querySelectorAll('.fleet-plan fieldset').length === 3", 'editable tasks');
  const path = '.fleet-plan fieldset label:nth-child(2) input';
  await fill(path, 'test');
  await until("document.querySelector('.fleet-plan .error')?.textContent.includes('overlap')", 'overlap surfaced');
  assert.equal(await run(ready), false);
  await fill(path, 'src/receipts');
  await click('.fleet-plan input[type=checkbox]');
  await click('[data-fleet=tasks]');
  await click('[data-fleet=plan]');
  await until(ready, 'draft preserved');
  await click('.fleet-plan .primary');
  await until("document.querySelectorAll('.fleet-plan h3').length === 3", 'three ordered steps');
  await until("document.activeElement.id === 'plan-heading'", 'preview focus');
  win.setContentSize(800, 600);
  win.webContents.setZoomFactor(2);
  await until("innerWidth <= 405 && matchMedia('(forced-colors:active)').matches", 'compact high contrast');
  assert.equal(await run("document.querySelector('.fleet').scrollWidth <= document.querySelector('.fleet').clientWidth + 1"), true);
  await click('.fleet-plan .primary');
  await until("document.querySelector('.fleet-plan [role=status]')?.textContent.includes('Copied')", 'local copy');
  assert.match(copy, /src\/receipts/);
  assert.ok(!copy.includes(folder));
  // Local discovery and the review are mocked. Nothing can start, even if the renderer regresses.
  const models = ['local/' + 'a'.repeat(120), 'local/second'];
  const checks = [];
  let forgotten = 0;
  let starts = 0;
  for (const name of ['probeLocal', 'fleetCheckGoal', 'fleetForgetGoal', 'fleetStartGoal']) ipcMain.removeHandler('orbit:' + name);
  ipcMain.handle('orbit:probeLocal', (_, kind) => ({ ok: kind === 'lmstudio', value: models }));
  ipcMain.handle('orbit:fleetCheckGoal', (_, checked, model) => {
    checks.push({ checked, model });
    return { ok: true, value: { id: 'fixture', commit: 'a'.repeat(40) } };
  });
  ipcMain.handle('orbit:fleetForgetGoal', () => { forgotten++; return { ok: true }; });
  ipcMain.handle('orbit:fleetStartGoal', () => { starts++; return { ok: false, error: 'Fixture only.' }; });
  const choose = index => run('(() => { const select = document.querySelector(".fleet-plan-local select"); select.selectedIndex = ' +
    index + '; select.dispatchEvent(new Event("change", { bubbles: true })); })()');
  await click('.fleet-plan-local .secondary');
  await until("!!document.querySelector('.fleet-plan-local select:enabled')", 'mock models');
  assert.equal(await run("document.querySelector('.fleet-plan-local select').value"), '');
  const check = async index => {
    await choose(index);
    await until("!!document.querySelector('.fleet-plan-local .secondary:last-child:enabled')", 'project check');
    await click('.fleet-plan-local .secondary:last-child:enabled');
    await until("!!document.querySelector('.fleet-plan-local .primary:enabled')", 'explicit start available');
    assert.equal(checks.at(-1).checked.tasks[0].scope, 'src/receipts');
    assert.equal(checks.at(-1).model, models[index - 1]);
  };
  await check(1);
  assert.equal(await run("document.querySelector('.fleet').scrollWidth <= document.querySelector('.fleet').clientWidth + 1"), true);
  await choose(2);
  await until("!document.querySelector('.fleet-plan-local .primary')", 'model invalidates receipt');
  await check(2);
  await click('.fleet-plan-local .secondary');
  await until("!document.querySelector('.fleet-plan-local .primary') && document.querySelector('.fleet-plan-local select:enabled')?.value === ''", 'refresh resets choice');
  assert.equal(forgotten, 2);
  assert.equal(starts, 0);
  await click('.fleet-plan .secondary');
  await until("!!document.querySelector('.fleet-plan fieldset') && !document.querySelector('.fleet-plan h3')", 'preview dismissed');
  await fill('#plan-goal', 'Export receipts in order');
  assert.equal(await run("document.querySelector(" + JSON.stringify(path) + ").value"), 'src/receipts');
  await fill(path, 'test');
  await until("document.querySelector('.fleet-plan .primary')?.disabled", 'earlier preview no longer valid');
  assert.equal(await run("window.orbit.fleetSnapshot().then(reply => reply.value.tasks.length)"), 0);
  // Synthetic plan results only. No real files, providers or task execution.
  const current = await run("window.orbit.fleetSnapshot().then(reply => reply.value)");
  const file = { id: 'first', taskId: 'one', path: 'docs/' + 'long'.repeat(22) + '.md', created: false, preview: true };
  current.goalRun = { id: 'report', state: 'complete', total: 2, edits: [file, { ...file, id: 'big', preview: false }] };
  const example = {
    id: 'one', group: { id: 'report', number: 1, total: 2, scope: 'docs' }, title: 'Explain exports', goal: 'Example',
    status: 'done', health: 'finished', provider: 'lmstudio', model: 'Example', lastActivity: Date.now(), maxTurns: 5,
    turns: [{ index: 1, status: 'done', at: Date.now(), text: 'Read <a href="#">this</a>.\nSTATUS: DONE', tokens: 10 }],
  };
  current.tasks = [
    { ...example, id: 'ordinary', group: undefined, title: 'Ordinary task' },
    { ...example, id: 'previous', group: { ...example.group, id: 'old' }, title: 'Earlier plan' },
    { ...example, id: 'two', group: { ...example.group, number: 2 }, title: 'Second task' },
    example,
  ];
  const requests = [];
  let release;
  for (const name of ['fleetSnapshot', 'fleetGoalEdit']) ipcMain.removeHandler('orbit:' + name);
  ipcMain.handle('orbit:fleetSnapshot', () => ({ ok: true, value: current }));
  ipcMain.handle('orbit:fleetGoalEdit', (_, id) => {
    requests.push(id);
    if (requests.length === 1) return { ok: false, error: 'Unavailable' };
    if (requests.length === 3) return new Promise(resolve => {
      release = () => resolve({ ok: true, value: { path: file.path, before: 'Earlier', after: 'Late' } });
    });
    return { ok: true, value: { path: file.path, before: 'Before', after: 'After <img>' } };
  });
  await click('[data-fleet=tasks]');
  await until("document.querySelectorAll('.fleet-results summary').length === 2", 'current plan only');
  assert.match(await run("document.querySelector('.fleet-results summary').textContent"), /^1\. Explain exports/);
  await click('.fleet-results summary');
  const open = '.fleet-results .fleet-result-edit button';
  await until("!!document.querySelector('.fleet-results .fleet-result-edit button')", 'approved copy change');
  assert.equal(await run("document.querySelectorAll('.fleet-results button').length"), 1);
  assert.equal(await run("document.querySelector('.fleet-results details').textContent.includes('<a href=')"), true);
  assert.equal(requests.length, 0);
  await run("document.querySelector('.fleet-results button').focus()");
  await click(open);
  await until("document.querySelector('.fleet-results [role=status]')?.textContent.includes('Check the copy')", 'expired preview');
  await click(open);
  await until("document.querySelector('.fleet-results button')?.getAttribute('aria-expanded') === 'true'", 'edit snapshot');
  assert.equal(await run("document.activeElement.matches('.fleet-results button')"), true);
  assert.equal(await run("document.querySelector('.fleet').scrollWidth <= document.querySelector('.fleet').clientWidth + 1"), true);
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.fleet-results pre'), e => e.textContent)"), ['Before', 'After <img>']);
  assert.equal(await run("!!document.querySelector('.fleet-results img, .fleet-results a')"), false);
  await click('.fleet-results summary');
  await until("!document.querySelector('.fleet-results pre')", 'preview removed on collapse');
  // A delayed response must never repopulate a row the user closed and reopened.
  await click('.fleet-results summary');
  await until("!!document.querySelector('.fleet-results button')", 'first report reopened');
  await click(open);
  await until("document.querySelector('.fleet-results button')?.getAttribute('aria-disabled') === 'true'", 'pending review');
  await click('.fleet-results summary');
  await until("!document.querySelector('.fleet-results button')", 'pending preview removed');
  await click('.fleet-results summary');
  await until("!!document.querySelector('.fleet-results button')", 'report reopened');
  release();
  await run("window.orbit.fleetSnapshot().then(() => new Promise(done => requestAnimationFrame(() => done(true))))");
  assert.equal(await run("document.querySelector('.fleet-results button').getAttribute('aria-expanded')"), 'false');
  assert.equal(await run("!!document.querySelector('.fleet-results pre')"), false);
  assert.deepEqual(requests, ['first', 'first', 'first']);
  assert.equal(starts, 0);
  win.webContents.setZoomFactor(1);
  return win.close();
};
