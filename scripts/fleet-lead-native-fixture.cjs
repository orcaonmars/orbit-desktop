// Real PC renderer, standard main-frame/sender IPC, real disposable Git pin, in-process fake workers only.
const assert = require('node:assert/strict');
const { app, dialog } = require('electron');
const { execFileSync } = require('node:child_process');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = async ({ win, run, click, until, profile, stage, metadataCalls }) => {
  if (stage === 'fleet-lead-normal-denied') {
    assert.equal(await run("typeof window.orbitLeadNativeProof"), 'undefined', 'Ordinary app exposes no proof channel');
    console.log('Normal app offers no Lead proof surface.');
    return win.close();
  }
  let focused = true;
  win.isFocused = () => focused;
  const invoke = (method, args = []) =>
    run('window.orbitLeadNativeProof.' + method + '(...' + JSON.stringify(args) + ')');
  const value = async (method, args) => {
    const reply = await invoke(method, args);
    assert.equal(reply.ok, true, reply.error);
    return reply.value;
  };
  const refused = async (method, args) => assert.equal((await invoke(method, args)).ok, false);
  const checkpoint = join(profile, 'fleet-lead-native-proof.json');

  if (stage === 'fleet-lead-reopen') {
    const before = await readFile(checkpoint, 'utf8');
    const saved = JSON.parse(before);
    const state = await value('status');
    assert.equal(state.job, saved.job);
    assert.equal(state.state, 'interrupted');
    assert.ok(state.reservations.length >= 1);
    assert.equal(state.fakeCalls, 0, 'Restart did not replay any reserved worker');
    await refused('start', [saved.job]);
    assert.equal(await readFile(checkpoint, 'utf8'), before);
    assert.equal(metadataCalls(), 0);
    console.log('Lead proof restart shows unknown outcomes and held reservations without replay.');
    return win.close();
  }

  const folder = join(profile, 'fleet-lead-proof-project');
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=Orbit Fixture',
    '-c', 'user.email=fixture@orbit.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  // The suite reuses only its synthetic profile between children.
  await mkdir(folder, { recursive: true });
  const folders = ['guide', 'examples'];
  for (const scope of folders) {
    await mkdir(join(folder, scope), { recursive: true });
    await writeFile(join(folder, scope, 'note.txt'), 'Synthetic proof. No worker may change this.\n');
  }
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('add', '.');
  if (git('status', '--porcelain')) git('commit', '--quiet', '--no-gpg-sign', '-m', 'Fixture only');
  const before = git('rev-parse', 'HEAD');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  await until("[...document.querySelectorAll('.sidebar-row')].some(n => n.textContent === 'Task fleet')", 'Fleet navigation');
  await run("[...document.querySelectorAll('.sidebar-row')].find(n => n.textContent === 'Task fleet').click()");
  await until("!!document.querySelector('[data-fleet=plan]')", 'PC Plan tab');
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('.fleet-plan .fleet-folder-row button')", 'existing PC picker');
  await click('.fleet-plan .fleet-folder-row button');
  const plan = { goal: 'Review synthetic notes', folder, parallel: 2, turns: 1, minutes: 6,
    tasks: folders.map(scope => ({ name: 'Review ' + scope, scope, after: [] })) };
  await until('document.querySelector(".fleet-plan .fleet-folder-path")?.textContent === ' + JSON.stringify(folder),
    'the PC chose the exact disposable project');
  const model = 'orbit-lead-proof-local';
  const policy = { jobMicros: stage === 'fleet-lead-held' ? 2 : 9, taskMicros: [6, 5], totalMinutes: 12 };
  const manual = await run('window.orbit.fleetCheckGoal(...' + JSON.stringify([plan, model]) + ')');
  assert.equal(manual.ok, true, manual.error);
  await refused('start', [manual.value.id]);
  const snapshot = await run('window.orbit.fleetSnapshot()');
  assert.equal(snapshot.value.checkedPlanPreview.displayRevision, manual.value.displayRevision,
    'Lead cannot consume a manual PC receipt');

  await refused('check', [{ ...plan, folder: join(profile, 'other-project') }, model, policy]);
  const checked = await value('check', [plan, model, policy]);
  assert.equal(checked.commit, before);
  assert.deepEqual(checked.policy, policy);
  const wrongMode = await run('window.orbit.fleetStartGoal(' + JSON.stringify(checked.id) + ')');
  assert.equal(wrongMode.ok, false, 'Manual Start cannot consume a Lead receipt');
  assert.equal((await value('status')).state, 'empty');
  focused = false;
  await refused('start', [checked.id]);
  focused = true;

  // Fixture-only control, outside the shipped renderer. Its click crosses the actual focus,
  // sender and one-use Lead receipt boundary, displaying the exact requested fixture policy.
  await run('(() => { const panel = document.createElement("section"); const terms = document.createElement("pre");' +
    'terms.textContent = ' + JSON.stringify(JSON.stringify({ goal: plan.goal, tasks: plan.tasks, ...policy })) +
    '; const start = document.createElement("button"); start.id = "native-lead-proof-start"; start.textContent = "Start Lead proof";' +
    'start.onclick = () => { window.nativeLeadProofResult = window.orbitLeadNativeProof.start(' + JSON.stringify(checked.id) +
    '); }; panel.append(terms, start); document.querySelector(".fleet-plan").append(panel); })()');
  await click('#native-lead-proof-start');
  const accepted = await run('window.nativeLeadProofResult');
  assert.equal(accepted.ok, true, accepted.error);
  await refused('start', [checked.id]);

  const expected = stage === 'fleet-lead-pass' ? 'pc-review' : 'held';
  if (stage === 'fleet-lead-crash') {
    await until('window.orbitLeadNativeProof.status().then(reply => reply.ok && reply.value.fakeCalls === 2)', 'two attested fake launches');
    const stored = JSON.parse(await readFile(checkpoint, 'utf8'));
    assert.equal(stored.job, accepted.value);
    assert.equal(stored.phase, 'running');
    assert.equal(stored.bookings.length, 2);
    assert.ok(stored.bookings.every(item => item.state === 'reserved'));
    assert.equal(git('rev-parse', 'HEAD'), before);
    assert.equal(git('status', '--porcelain'), '');
    console.log('Lead proof exits with durable exact intents and no worker outcomes.');
    return app.exit(0);
  }

  await until('window.orbitLeadNativeProof.status().then(reply => reply.ok && reply.value.state === ' +
    JSON.stringify(expected) + ')', expected);
  const result = await value('status');
  assert.equal(result.job, accepted.value);
  if (stage === 'fleet-lead-held') {
    assert.equal(result.fakeCalls, 0);
    assert.ok(result.events.some(item => item.kind === 'held' && item.reason === 'job-cap'));
  } else {
    assert.equal(result.fakeCalls, 3);
    const order = result.events.map(item => item.kind + ':' + (item.task ?? '') + ':' + (item.attempt ?? ''));
    for (const task of [1, 2]) assert.ok(order.indexOf('intent:' + task + ':1') < order.indexOf('fake-start:' + task + ':1'));
    assert.ok(order.indexOf('fake-start:2:1') < order.indexOf('fake-failed:1:1'));
    assert.ok(order.indexOf('fake-reviewed:2:1') < order.indexOf('retry:1:2'));
    assert.ok(order.indexOf('retry:1:2') < order.indexOf('intent:1:2'));
    assert.ok(order.indexOf('fake-reviewed:1:2') < order.indexOf('pc-review::'));
    const combined = await run('window.orbit.fleetCombineGoal(' + JSON.stringify(result.job) + ')');
    assert.equal(combined.ok, false, 'The proof job has no combine or final authority');
  }
  assert.equal(git('rev-parse', 'HEAD'), before);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
  assert.ok(metadataCalls() > 0, 'Only synthetic model catalog checks are used');
  console.log(stage === 'fleet-lead-pass' ? 'Lead proof reserved and reviewed fake attempts, retried once, and stopped for final PC review.' :
    'Lead proof held before any fake worker launch when its exact job cap could not admit the quote.');
  return win.close();
};
