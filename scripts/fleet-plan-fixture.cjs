// Drive the real renderer; the picker and clipboard are isolated and no Fleet task may start.
const assert = require('node:assert/strict');
const { dialog, ipcMain } = require('electron');
const { once, EventEmitter } = require('node:events');

// Ignore controls nested inside other panels, including closed details whose buttons can still be clicked from the DOM.
const directPlanButton = label => '(() => { const label = ' + JSON.stringify(label) +
  '; const matches = [...document.querySelectorAll(".fleet-plan > .fleet-row-actions > button:enabled")]' +
  '.filter(b => b.textContent.trim() === label && b.checkVisibility({ visibilityProperty: true }));' +
  'if (matches.length > 1) throw new Error("Duplicate plan action: " + label); return matches[0]; })()';
const pressDirectPlanButton = async (run, label) => assert.equal(await run('(() => { const b = ' + directPlanButton(label) +
  '; if (!b) return false; b.click(); return true; })()'), true, 'Visible plan action: ' + label);

/** Deferred IPC at the real renderer boundary; no model server or task execution. */
async function checkDraftReplies({ run, until, fill, changeFolder, folder }) {
  const gates = new EventEmitter();
  const waitFor = event => once(gates, event, { signal: AbortSignal.timeout(10_000) }).then(([release]) => release);
  const goal = text => fill('#plan-goal', text);
  const draftLabel = 'Draft with a local model';
  const drafting = () => pressDirectPlanButton(run, draftLabel);
  const settled = () => until('!!(' + directPlanButton(draftLabel) + ') || !!document.querySelector(".fleet-plan fieldset")',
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
  await pressDirectPlanButton(run, 'Discard tasks'); // Discard the fixture suggestions before the existing manual-plan flow.
  await changeFolder(folder);
  await goal(firstGoal);
}

module.exports = async ({ win, run, click, until }) => {
  const folder = 'D:\\Projects\\Example';
  let selectedFolder = folder;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedFolder] });
  dialog.showMessageBox = async (...given) => { const { message, buttons } = given.at(-1); assert.equal(message, 'Trust this folder?'); return { response: buttons.indexOf('Trust and continue') }; };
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
  // Freeze only Fleet's regular renderer poll for the wall-clock controls below. Other timers stay real.
  await run(`(() => {
    const interval = window.setInterval, wall = Date.now;
    const clock = window.fleetPreviewFixtureClock = { time: undefined, frozen: false, skipped: 0, restore() {
      window.setInterval = interval; Date.now = wall; delete window.fleetPreviewFixtureClock;
    } };
    Date.now = () => clock.time ?? wall();
    window.setInterval = (callback, delay, ...args) => interval.call(window,
      typeof callback === 'function' && delay === 1500 ? (...values) => {
        if (clock.frozen) clock.skipped++; else callback(...values);
      } : callback, delay, ...args);
  })()`);
  await until("[...document.querySelectorAll('.sidebar-row')].some(n => n.textContent === 'Task fleet')", 'Fleet navigation');
  await run("[...document.querySelectorAll('.sidebar-row')].find(n => n.textContent === 'Task fleet').click()");
  await until("!!document.querySelector('[data-fleet=plan]')", 'local plan tab');
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('#plan-goal')", 'goal');

  // Delay a synthetic open at the renderer boundary; the host's actual disk and review race is tested separately.
  const draftToggle = '.fleet-plan > label input[type=checkbox]';
  const draftOpen = new EventEmitter();
  let optedIn = false;
  ipcMain.removeHandler('orbit:fleetLeadDraft');
  ipcMain.handle('orbit:fleetLeadDraft', (_, action) => {
    if (action === 'enable' || action === 'disable') {
      optedIn = action === 'enable';
      return { ok: true };
    }
    assert.equal(optedIn, true);
    assert.equal(action, 'open');
    return new Promise(resolve => draftOpen.emit('waiting', resolve));
  });
  await click(draftToggle);
  const openButton = "[...document.querySelectorAll('.fleet-plan button')].find(b => b.textContent.trim() === 'Open saved plan draft')";
  await until('!!' + openButton, 'can open a saved plan draft');
  const opening = once(draftOpen, 'waiting', { signal: AbortSignal.timeout(10_000) });
  await run(openButton + '.click()');
  const [completeOpen] = await opening;
  await until("document.querySelector('#plan-goal').disabled && document.querySelector('.fleet-plan .fleet-folder-row button').disabled",
    'opening temporarily blocks goal edits and folder selection');
  completeOpen({ ok: true });
  await until("!document.querySelector('#plan-goal').disabled && !document.querySelector('.fleet-plan .fleet-folder-row button').disabled",
    'the original blank editor is available after opening');
  await click(draftToggle);
  await until("!document.querySelector(" + JSON.stringify(draftToggle) + ").checked", 'draft saving disabled again');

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
  await checkDraftReplies({ run, until, fill, changeFolder, folder });
  await until(ready, 'manual draft ready');
  await click('.fleet-plan .primary');
  await until("document.querySelectorAll('.fleet-plan fieldset').length === 3", 'editable tasks');
  const path = '.fleet-plan fieldset label:nth-child(2) input';
  await fill(path, 'test');
  await until("document.querySelector('.fleet-plan .error')?.textContent.includes('overlap')", 'overlap surfaced');
  assert.equal(await run(ready), false);
  await fill(path, 'src/receipts');
  assert.equal(await run("document.querySelector('.fleet-plan > label input[type=checkbox]').checked"), false,
    'Saving checked drafts is off before the owner opts in');
  await click('.fleet-plan fieldset input[type=checkbox]');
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
  const receiptEvents = new EventEmitter();
  let forgotten = 0;
  let starts = 0;
  let modelLists = 0;
  const beforeRedraft = await run("window.orbit.fleetSnapshot().then(reply => reply.value)");
  let capacity = beforeRedraft.concurrency, checkedPreview, sampleOffset = 0, fixedSample, snapshotReads = 0;
  for (const name of ['probeLocal', 'fleetCheckGoal', 'fleetForgetGoal', 'fleetStartGoal', 'fleetSnapshot']) ipcMain.removeHandler('orbit:' + name);
  ipcMain.handle('orbit:fleetSnapshot', () => {
    snapshotReads++;
    return { ok: true, value: { ...beforeRedraft, concurrency: capacity,
      now: fixedSample ?? (Date.now() + sampleOffset), checkedPlanPreview: checkedPreview } };
  });
  ipcMain.handle('orbit:probeLocal', (_, kind) => { modelLists++; return { ok: kind === 'lmstudio', value: models }; });
  ipcMain.handle('orbit:fleetCheckGoal', (_, checked, model) => {
    const id = 'fixture-' + (checks.length + 1), displayRevision = 'display-' + (checks.length + 1);
    checks.push({ checked, model, id });
    checkedPreview = { displayRevision, taskCount: checked.tasks.length, parallel: checked.parallel, validUntil: Date.now() + 120_000 };
    return { ok: true, value: { id, commit: 'a'.repeat(40), displayRevision } };
  });
  ipcMain.handle('orbit:fleetForgetGoal', () => {
    forgotten++;
    checkedPreview = undefined;
    receiptEvents.emit('forgotten');
    return { ok: true };
  });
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
  const assistant = "document.querySelector('details[data-plan-assistant]')";
  const unavailable = assistant + "?.textContent.includes('Verified plan details unavailable.')";
  const verified = assistant + "?.textContent.includes('3 tasks, up to 3 at once.')";
  assert.equal(await run(assistant + '.open'), false, 'The preview starts closed');
  const beforeAssist = modelLists;
  await click('details[data-plan-assistant] summary');
  assert.equal(await run(assistant + '.open'), true);
  await until(unavailable, 'no checked details before Check');
  assert.equal(checks.length, 0);
  assert.equal(modelLists, beforeAssist);
  assert.equal(starts, 0);

  await check(1);
  await until(verified, 'matching checked plan details');
  const oldPreview = checkedPreview;
  const help = await run(assistant + '.textContent');
  assert.ok(!help.includes(folder) && !help.includes(checks.at(-1).id) && !help.includes(models[0]));
  assert.equal(await run("document.querySelector('.fleet').scrollWidth <= document.querySelector('.fleet').clientWidth + 1"), true);
  await choose(2);
  await until("!document.querySelector('.fleet-plan-local .primary') && (" + unavailable + ")", 'model invalidates receipt and help');
  await check(2);
  await until(verified, 'fresh exact check');
  const freshPreview = checkedPreview;
  checkedPreview = oldPreview;
  await until(unavailable, 'another check revision can never describe this plan');
  checkedPreview = freshPreview;
  await until(verified, 'latest matching check is visible');
  checkedPreview = { ...freshPreview, validUntil: Date.now() - 1 };
  await until(unavailable, 'the matching expired check is unavailable');
  checkedPreview = freshPreview;
  await until(verified, 'latest unexpired check is visible');
  sampleOffset = -30_000;
  await until(unavailable, 'a stale snapshot cannot describe the current check');
  sampleOffset = 0;
  await until(verified, 'fresh snapshot again');
  sampleOffset = 30_000;
  await until(unavailable, 'a future snapshot cannot describe the current check');
  sampleOffset = 0;
  await until(verified, 'matching snapshot before invalid expiry');
  checkedPreview = { ...freshPreview, validUntil: Infinity };
  await until(unavailable, 'non-finite expiry cannot describe the current check');

  const controlsBefore = () => [checks.length, modelLists, forgotten, starts];
  const controls = controlsBefore();
  const clock = (time, frozen) => run(`(() => {
    const clock = window.fleetPreviewFixtureClock;
    clock.time = ${time}; clock.frozen = ${frozen};
  })()`);
  const disclosure = 'details[data-plan-assistant] summary';
  try {
    // First let a valid exact observation show. Then close, let it expire with no refresh, and reopen.
    fixedSample = Date.now();
    checkedPreview = { ...freshPreview, validUntil: fixedSample + 2200 };
    await clock(fixedSample, false);
    await until(verified, 'short exact observation before closing');
    await clock(fixedSample, true);
    const beforeReopen = snapshotReads;
    await click(disclosure);
    await until('!' + assistant + '.open && !(' + verified + ')', 'closed preview removes checked facts');
    await clock(fixedSample + 2200, true);
    await click(disclosure);
    await until(assistant + '.open && (' + unavailable + ')', 'reopening expired observations without a poll hides facts');
    assert.equal(await run(verified), false);
    assert.equal(snapshotReads, beforeReopen);

    // Start a second valid observation already open. Test both possible earliest deadlines.
    for (const [lease, limit] of [[2200, 2200], [120_000, 4500]]) {
      fixedSample = Date.now();
      checkedPreview = { ...freshPreview, validUntil: fixedSample + lease };
      await clock(fixedSample, false);
      await until(verified, 'open preview shows a freshly observed exact check');
      const skipped = await run('window.fleetPreviewFixtureClock.skipped');
      await clock(fixedSample, true);
      const beforeExpiry = snapshotReads;
      await until('window.fleetPreviewFixtureClock.skipped > ' + skipped, 'the ordinary Fleet timer skips a poll');
      await clock(fixedSample + limit, true);
      await until(assistant + '.open && (' + unavailable + ')', 'open preview expires while the periodic refresh is frozen');
      assert.equal(await run(verified), false);
      assert.equal(snapshotReads, beforeExpiry);
    }
    assert.deepEqual(controlsBefore(), controls, 'opening or expiring the preview cannot affect model, Check, forget or Start calls');
  } finally {
    fixedSample = undefined;
    checkedPreview = { ...freshPreview, validUntil: Date.now() + 120_000 };
    await clock(undefined, false);
    await run('window.fleetPreviewFixtureClock.restore()');
  }
  await until(verified, 'fresh snapshot again');
  assert.equal(starts, 0);
  await click('.fleet-plan-local .secondary');
  await until("!document.querySelector('.fleet-plan-local .primary') && document.querySelector('.fleet-plan-local select:enabled')?.value === ''", 'refresh resets choice');
  assert.equal(forgotten, 2);
  assert.equal(starts, 0);
  await pressDirectPlanButton(run, 'Edit plan');
  await until("!!document.querySelector('.fleet-plan fieldset') && !document.querySelector('.fleet-plan h3')", 'preview dismissed');
  await fill('#plan-goal', 'Export receipts in order');
  assert.equal(await run("document.querySelector(" + JSON.stringify(path) + ").value"), 'src/receipts');
  await fill(path, 'test');
  await until("document.querySelector('.fleet-plan .primary')?.disabled", 'earlier preview no longer valid');
  assert.equal(await run("window.orbit.fleetSnapshot().then(reply => reply.value.tasks.length)"), 0);
  const planButton = label => "[...document.querySelectorAll('.fleet-plan button:enabled')].find(b => b.textContent.trim() === " +
    JSON.stringify(label) + ")";
  const pressPlan = async label => assert.equal(await run('(() => { const b = ' + planButton(label) +
    '; if (!b) return false; b.click(); return true; })()'), true, label);
  const outline = () => run("[...document.querySelectorAll('.fleet-plan fieldset input, .fleet-plan-limits input')].map(n => n.type === 'checkbox' ? n.checked : n.value)");
  const noStart = () => run("!!document.querySelector('.fleet-plan-local .primary')").then(visible => assert.equal(visible, false));
  const oldGoal = await run("document.querySelector('#plan-goal').value");
  await fill(path, 'src/receipts');
  await fill('.fleet-plan-limits label:nth-child(2) input', '9');
  await fill('.fleet-plan-limits label:nth-child(3) input', '16');
  const original = await outline();
  await pressPlan('Preview plan');
  await pressPlan('List local models');
  await until("!!document.querySelector('.fleet-plan-local select:enabled')", 'models for the original plan');
  await check(1);
  const oldReceipt = checks.at(-1).id;
  const retired = once(receiptEvents, 'forgotten', { signal: AbortSignal.timeout(10_000) });
  await pressPlan('Edit plan');
  await retired;

  const drafts = new EventEmitter();
  const proposedGoals = [];
  ipcMain.removeHandler('orbit:fleetDraftGoal');
  ipcMain.handle('orbit:fleetDraftGoal', (_, goal, project, model) => {
    assert.equal(project, folder);
    assert.ok(model);
    proposedGoals.push(goal);
    return new Promise(release => drafts.emit('draft', release));
  });
  const openAgain = () => pressPlan('Draft a new outline');
  const begin = async (goal, alreadyOpen = false) => {
    if (!alreadyOpen) await openAgain();
    await fill('#plan-goal', goal);
    const pending = once(drafts, 'draft', { signal: AbortSignal.timeout(10_000) });
    await until('!!(' + planButton('Draft with a local model') + ')', 'redraft button ready');
    await pressPlan('Draft with a local model');
    return (await pending)[0];
  };
  const revised = goal => ({ ok: true, value: { goal, folder, parallel: 1, turns: 8, minutes: 15, tasks: [
    { name: 'Check revised receipts', scope: 'src/revised', after: [] }, { name: 'Update the guide', scope: 'docs', after: [] },
  ] } });
  const listsBefore = modelLists;
  await openAgain();
  assert.equal(await run("document.querySelector('#plan-goal').value"), oldGoal);
  assert.equal(modelLists, listsBefore);
  assert.deepEqual(proposedGoals, []);
  const stale = await begin('Obsolete full goal', true);
  await pressPlan('Cancel');
  assert.deepEqual(proposedGoals, ['Obsolete full goal']);
  assert.deepEqual(await outline(), original);
  const fail = await begin('Full goal that cannot be drafted');
  stale(revised('Obsolete full goal'));
  await run("window.orbit.fleetSnapshot().then(() => new Promise(done => requestAnimationFrame(() => done(true))))");
  assert.equal(await run("document.querySelector('#plan-goal').value"), 'Full goal that cannot be drafted');
  assert.equal(await run('!!(' + planButton('Draft with a local model') + ')'), false, 'An obsolete reply cannot clear the active draft');
  fail({ ok: false, error: 'The revised goal could not be drafted.' });
  await until("document.querySelector('.fleet-plan [role=alert]')?.textContent === 'The revised goal could not be drafted.'", 'current redraft failure');
  await pressPlan('Cancel');
  assert.deepEqual(await outline(), original, 'Failure and obsolete replies leave the prior outline and limits');
  assert.equal(await run("document.querySelector('#plan-goal').value"), oldGoal);
  await noStart();

  const capacityGoal = 'Revised goal while capacity changes', invalidGoal = 'Revised goal with an invalid outline';
  for (const rejectedGoal of [capacityGoal, invalidGoal]) {
    const pending = await begin(rejectedGoal);
    const reply = revised(rejectedGoal);
    if (rejectedGoal === capacityGoal) {
      capacity = 0;
      await until("[...document.querySelectorAll('.fleet-plan [role=status]')].some(p => p.textContent === 'Waiting for Fleet capacity…')",
        'reduced capacity displayed while the draft waits');
    } else {
      reply.value.tasks[1].scope = reply.value.tasks[0].scope;
    }
    pending(reply);
    await until("document.querySelector('.fleet-plan [role=alert]')?.textContent === " +
      JSON.stringify('The new outline doesn’t fit this plan. Edit the goal or keep the current outline.'), 'unusable redraft left uncommitted');
    await noStart();
    await pressPlan('Cancel');
    assert.deepEqual(await outline(), original, 'Even a successful but unusable reply keeps the outline and limits');
    capacity = beforeRedraft.concurrency;
  }

  const latestGoal = '整理本月收据并更新说明';
  const success = await begin(latestGoal);
  success(revised(latestGoal));
  await until("document.querySelector('.fleet-plan fieldset input')?.value === 'Check revised receipts'", 'latest redraft');
  assert.deepEqual(proposedGoals, ['Obsolete full goal', 'Full goal that cannot be drafted', capacityGoal, invalidGoal, latestGoal]);
  assert.deepEqual((await outline()).slice(-3), ['2', ...original.slice(-2)], 'A new outline preserves chosen limits, with no more workers than tasks');
  await noStart();
  await pressPlan('Preview plan');
  await noStart();
  await pressPlan('Check project');
  await until("!!document.querySelector('.fleet-plan-local .primary:enabled')", 'fresh check for the revised plan');
  const newCheck = checks.at(-1);
  assert.notEqual(newCheck.id, oldReceipt);
  assert.equal(newCheck.checked.goal, latestGoal);
  assert.equal(newCheck.checked.tasks[0].scope, 'src/revised');
  assert.equal(newCheck.checked.turns, 9);
  assert.equal(newCheck.checked.minutes, 16);
  assert.equal(await run(assistant + '.open'), false, 'A replacement preview starts closed again');
  await click('details[data-plan-assistant] summary');
  await until(assistant + "?.textContent.includes('2 tasks, up to 2 at once.')", 'the fresh recheck describes only the replacement');
  assert.equal(starts, 0);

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

  // No real Start handler, providers, project operations, or task effects run in this handoff scenario.
  const startGate = new EventEmitter();
  const startReceipts = [], effects = [];
  const handoff = "document.querySelector('[data-plan-assistant-handoff]')";
  const hint = text => handoff + '?.textContent.trim() === ' + JSON.stringify(text);
  const unavailableHint = 'This plan’s current status is unavailable.';
  const runId = '00000000-0000-4000-8000-00000000000a';
  const otherId = '00000000-0000-4000-8000-00000000000b';
  const active = { id: runId, state: 'running', goal: latestGoal, total: 2, completed: 0 };
  const oldSameName = { ...active, id: otherId, state: 'complete', completed: 2 };
  let handoffRun, handoffTasks = [], heldSample;
  for (const name of ['fleetSnapshot', 'fleetStartGoal', 'fleetDecide', 'fleetAnswer', 'fleetStopGoal', 'fleetCombineGoal']) {
    ipcMain.removeHandler('orbit:' + name);
  }
  ipcMain.handle('orbit:fleetSnapshot', () => ({ ok: true, value: {
    ...beforeRedraft, now: heldSample ?? Date.now(), goalRun: handoffRun, tasks: handoffTasks, checkedPlanPreview: checkedPreview,
  } }));
  ipcMain.handle('orbit:fleetStartGoal', (_, receipt) => {
    startReceipts.push(receipt);
    checkedPreview = undefined;
    return new Promise(finish => startGate.emit('start', finish));
  });
  for (const name of ['fleetDecide', 'fleetAnswer', 'fleetStopGoal', 'fleetCombineGoal']) {
    ipcMain.handle('orbit:' + name, () => { effects.push(name); return { ok: false, error: 'Fixture only.' }; });
  }
  const checked = async (optIn = true) => {
    const before = startReceipts.length;
    await until('!!(' + planButton('Check project') + ')', 'fresh Check after the old receipt');
    await pressPlan('Check project');
    await until("!!document.querySelector('.fleet-plan-local .primary:enabled')", 'explicit Start after the fresh Check');
    if (await run(assistant + '.open') !== optIn) await click('details[data-plan-assistant] summary');
    if (optIn) await until(assistant + "?.textContent.includes('2 tasks, up to 2 at once.')", 'opted into this exact Check');
    else assert.equal(await run(assistant + '.open'), false, 'the ordinary Start does not opt into the preview');
    assert.equal(startReceipts.length, before, 'Check and opening the preview never start anything');
    return checks.at(-1).id;
  };
  const clickStart = async () => {
    const entered = once(startGate, 'start', { signal: AbortSignal.timeout(10_000) });
    await pressPlan('Start plan');
    return (await entered)[0];
  };
  const openDraftPreview = async () => {
    await until('!!document.querySelector("#plan-heading") && !!(' + planButton('Preview plan') + ')', 'editable plan can be previewed');
    await pressPlan('Preview plan');
    await until("!!document.querySelector('.fleet-plan-local')", 'fresh plan preview before the project check');
  };
  await click('[data-fleet=plan]');
  // Switching Fleet tabs preserves the selected preview, not its unmounted local Check.
  await until('!!document.querySelector(".fleet-plan-local") && !!(' + planButton('Edit plan') + ')', 'retained redraft preview');
  await pressPlan('Edit plan');
  await openDraftPreview();
  const refusedCheck = await checked();
  const refuse = await clickStart();
  assert.equal(await run('!!' + handoff), false, 'a pending reply cannot claim a handoff');
  refuse({ ok: false, error: 'Start was not accepted.' });
  await until("document.querySelector('.fleet-plan-local [role=alert]')?.textContent === 'Start was not accepted.'", 'existing Start failure');
  assert.equal(await run('!!' + handoff), false);
  assert.equal(await run("!!document.querySelector('[data-plan-handoff-unavailable]')"), false,
    'a rejected Start remains an error, not a successful Start without details');

  const unmatched = async () => {
    await until("document.querySelector('[data-plan-handoff-unavailable]')?.textContent === " +
      JSON.stringify('This PC reported a successful start, but the matching run isn’t available here. Check Tasks.'), 'successful Start without a safe handoff');
    assert.equal(await run("document.querySelector('[data-fleet=plan]').getAttribute('aria-selected')"), 'true');
    assert.equal(await run('!!' + handoff), false);
    assert.equal(await run("!!document.querySelector('.fleet-plan-local [role=alert]')"), false);
    await noStart();
  };
  const malformedCheck = await checked();
  const malformed = await clickStart();
  malformed({ ok: true, value: 'not-a-run-id' });
  await unmatched();
  assert.deepEqual(startReceipts, [refusedCheck, malformedCheck]);

  const expiredCheck = await checked();
  const expiry = checkedPreview.validUntil;
  const expired = await clickStart();
  await run(`(() => {
    const wall = Date.now;
    window.restoreFleetStartWall = () => { Date.now = wall; delete window.restoreFleetStartWall; };
    Date.now = () => ${expiry};
  })()`);
  try {
    expired({ ok: true, value: runId });
    await unmatched();
  } finally { await run('window.restoreFleetStartWall()'); }
  assert.deepEqual(startReceipts, [refusedCheck, malformedCheck, expiredCheck]);

  const obsoleteCheck = await checked();
  const obsolete = await clickStart();
  await click('[data-fleet=schedules]');
  // A fabricated successful reply from the previous view must not navigate or create a handoff.
  obsolete({ ok: true, value: otherId });
  await run("window.orbit.fleetSnapshot().then(() => new Promise(done => requestAnimationFrame(() => done(true))))");
  assert.equal(await run("document.querySelector('[data-fleet=schedules]').getAttribute('aria-selected')"), 'true');
  assert.equal(await run('!!' + handoff), false, 'leaving the plan invalidates an outstanding view reply');
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('.fleet-plan-local')", 'current plan preview after changing tabs');
  assert.equal(await run("document.querySelector('.fleet-plan-local [role=alert]')?.textContent ?? ''"), '');
  const exactCheck = await checked();
  assert.notEqual(exactCheck, refusedCheck);
  assert.notEqual(exactCheck, obsoleteCheck);
  const accept = await clickStart();
  assert.deepEqual(startReceipts, [refusedCheck, malformedCheck, expiredCheck, obsoleteCheck, exactCheck],
    'one explicit Start for each independently checked receipt');
  heldSample = Date.now() - 200;
  handoffRun = oldSameName;
  accept({ ok: true, value: runId });
  await until(hint('Waiting for this plan to appear in Tasks.'), 'a successful Start does not use the older same-name run');
  heldSample = Date.now() - 30_000;
  handoffRun = { ...active, state: 'complete', completed: 2 };
  await until(hint(unavailableHint), 'an exact run in a stale snapshot is unavailable');
  heldSample = undefined;
  handoffRun = active;
  await until(hint('This PC accepted the plan. Watch Tasks for progress.'), 'only the fresh matching host run is described');
  handoffTasks = [{ ...example, status: 'needs-attention', question: 'Review this sample?', questionRevision: 'question-1',
    group: { ...example.group, id: runId } }];
  await until(hint('This plan needs your input. See the review queue in Tasks.'), 'a real same-plan question points to the existing queue');
  assert.equal(await run("document.querySelector('details[data-plan-reviews]')?.open"), false, 'the handoff does not open or focus the review queue');
  handoffTasks = [];
  handoffRun = { ...active, state: 'complete', completed: 2 };
  await until(hint('This plan finished. Check Tasks for available reports.'), 'completed host status gives review next steps, not a merge claim');
  handoffRun = oldSameName;
  await until(hint(unavailableHint), 'a fresh same-name replacement retires the handoff');
  handoffRun = { ...active, state: 'stopped' };
  await until("document.querySelector('.fleet-plan > p[role=status]')?.textContent === 'Plan stopped. Existing copies have been kept.'",
    'the ordinary view observed the delayed old run');
  assert.equal(await run(hint(unavailableHint)), true, 'the delayed old run cannot revive the retired handoff');
  await click('[data-fleet=plan]');
  await click('[data-fleet=tasks]');
  assert.equal(await run('!!' + handoff), false, 'manual navigation cannot restore the previous checked preview');
  assert.deepEqual(startReceipts, [refusedCheck, malformedCheck, expiredCheck, obsoleteCheck, exactCheck]);

  await click('[data-fleet=plan]');
  await openDraftPreview();
  const ordinaryCheck = await checked(false);
  const ordinary = await clickStart();
  ordinary({ ok: true, value: otherId });
  await until("document.querySelector('[data-fleet=tasks]').getAttribute('aria-selected') === 'true'", 'unopened manual Start still navigates to Tasks');
  assert.equal(await run('!!' + handoff), false, 'the ordinary success has no assistant handoff');
  assert.deepEqual(startReceipts, [refusedCheck, malformedCheck, expiredCheck, obsoleteCheck, exactCheck, ordinaryCheck]);
  assert.equal(new Set(startReceipts).size, startReceipts.length, 'consumed receipts were never retried');
  assert.deepEqual(effects, [], 'the assistant never calls answer, approval, Stop, or Combine');
  assert.deepEqual(requests, ['first', 'first', 'first'], 'the assistant never opens an edit preview');
  win.webContents.setZoomFactor(1);
  return win.close();
};
