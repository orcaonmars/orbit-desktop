// Real PC renderer, standard main-frame/sender IPC, real disposable Git pin, in-process fake workers only.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { readFileSync, realpathSync } = require('node:fs');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const marker = 'ORBIT_TEST_RESOLUTION_REF_WRITTEN';
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const jobId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function ownerDigest(folder, job) {
  assert.match(job, jobId);
  const hash = createHash('sha256');
  const add = (key, bytes) => hash.update(JSON.stringify([key, bytes?.length ?? -1])).update(bytes ?? '');
  const refs = execFileSync('git', ['--no-optional-locks', '-C', folder, 'for-each-ref',
    '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads/', 'refs/orbit/candidates/' + job]);
  add('refs', refs);
  for (const path of ['.git/HEAD', '.git/index', 'owner-staged.txt', 'owner-dirty.txt']) {
    add(path, readFileSync(join(folder, path)));
  }
  for (const path of ['.git/logs/HEAD', '.git/logs/refs/heads/main', '.git/logs/refs/heads/owner-work',
    '.git/logs/refs/orbit/candidates/' + job]) {
    let bytes;
    try { bytes = readFileSync(join(folder, path)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    add(path, bytes);
  }
  return hash.digest('hex');
}

// Hold only the successful callback for the one create-only resolution ref in the sealed repository.
// Every other invocation, including a failed Git update, completes unchanged.
function holdResolutionReceipt(execFile, folder, job, onPublished) {
  assert.match(job, jobId);
  const fixed = ['--no-lazy-fetch', '--no-replace-objects', '-C', folder,
    '--git-dir=' + join(folder, '.git'), '--work-tree=' + folder,
    '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never',
    '-c', 'submodule.recurse=false', '-c', 'core.sparseCheckout=false', '-c', 'core.longpaths=true',
    'update-ref', '--no-deref', 'refs/orbit/resolutions/' + job];
  let seen = false;
  return function (file, args, options, callback) {
    if (file !== 'git' || !Array.isArray(args) || typeof callback !== 'function' ||
        args.length !== fixed.length + 2 || !fixed.every((item, index) => args[index] === item) ||
        typeof args.at(-2) !== 'string' || !oid.test(args.at(-2)) || args.at(-1) !== '') {
      return execFile.apply(this, arguments);
    }
    assert.equal(seen, false, 'Unexpected repeat resolution publication in the interruption fixture');
    seen = true;
    return execFile.call(this, file, args, options, function (error, ...output) {
      if (error) return callback.call(this, error, ...output);
      onPublished(args.at(-2));
      // The supervising fixture must terminate this process before the host sees the Git receipt.
    });
  };
}

module.exports = async ({ win, run, click, until, profile, stage, metadataCalls }) => {
  const { app, dialog } = require('electron');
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

  const interruptedReopen = app.commandLine.hasSwitch('orbit-proof-resolution-interrupted-reopen');
  if (interruptedReopen || app.commandLine.hasSwitch('orbit-proof-resolution-reopen')) {
    assert.equal(stage, 'fleet-lead-candidate', 'Reopen must use the same candidate-capable process mode');
    const saved = JSON.parse(await readFile(checkpoint, 'utf8'));
    assert.equal(saved.phase, interruptedReopen ? 'resolution-preparing' : 'resolution-ready');
    assert.equal(saved.events.at(-1)?.kind, interruptedReopen ? 'resolution-intent' : 'resolution-ready');
    const history = { job: saved.job, state: interruptedReopen ? 'interrupted' : 'resolution-ready',
      reservations: [], events: saved.events, fakeCalls: 0 };
    assert.deepEqual(await value('status'), history, 'Reopen exposes history, not a candidate, resolution or receipt');
    await refused('start', [saved.job]);
    await refused('approveCandidate', [saved.job]);
    await refused('checkConflict');
    await refused('approveResolution', [saved.job]);
    for (const id of [saved.job, 'refs/orbit/candidates/' + saved.job, 'refs/orbit/resolutions/' + saved.job]) {
      assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(id) + ')')).ok, false,
        'Reopened proof identifiers confer no manual combine authority');
    }
    assert.deepEqual(await value('status'), history);
    assert.equal(metadataCalls(), 0, 'Reopening did not even fetch the model catalog');
    return win.close();
  }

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
  const candidateMode = stage === 'fleet-lead-candidate';
  const dirtyFile = join(folder, 'owner-dirty.txt');
  const stagedFile = join(folder, 'owner-staged.txt');
  let original;
  const snapshotOriginal = async () => ({
    head: git('rev-parse', 'HEAD'), branch: git('branch', '--show-current'),
    status: git('status', '--porcelain=v1'), index: git('ls-files', '--stage'),
    dirty: await readFile(dirtyFile, 'utf8'), staged: await readFile(stagedFile, 'utf8'),
  });
  if (candidateMode) {
    await writeFile(dirtyFile, 'Unstaged original draft.\n');
    await writeFile(stagedFile, 'Staged original draft.\n');
    git('add', 'owner-staged.txt');
    original = await snapshotOriginal();
  }
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  dialog.showMessageBox = async (...given) => { const { message, buttons } = given.at(-1); assert.equal(message, 'Trust this folder?'); return { response: buttons.indexOf('Trust and continue') }; };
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

  const expected = stage === 'fleet-lead-pass' || candidateMode ? 'pc-review' : 'held';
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
  if (candidateMode) {
    const permit = result.candidatePermit;
    const files = [{ path: 'guide/lead-result.txt', text: 'Reviewed guide result.\n' },
      { path: 'examples/lead-result.txt', text: 'Reviewed examples result.\n' }];
    assert.equal(permit.base, before);
    assert.deepEqual(permit.files, files);
    assert.equal(result.fakeCalls, 3);
    assert.deepEqual(result.reservations, []);
    assert.deepEqual(result.events.filter(event => ['fake-rejected', 'fake-reviewed', 'retry'].includes(event.kind)), [
      { kind: 'fake-rejected', task: 1, attempt: 1 },
      { kind: 'fake-reviewed', task: 2, attempt: 1 },
      { kind: 'retry', task: 1, attempt: 2, reason: 'fixture-output-rejected' },
      { kind: 'fake-reviewed', task: 1, attempt: 2 },
    ]);
    const candidateRefs = () => git('for-each-ref', '--format=%(refname)', 'refs/orbit/candidates/').split(/\r?\n/).filter(Boolean);
    await refused('approveCandidate', [manual.value.id]);
    await refused('approveCandidate', [checked.id]);
    await refused('approveCandidate', [result.job]);
    assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(result.job) + ')')).ok, false);
    focused = false;
    await refused('approveCandidate', [permit.id]);
    focused = true;
    assert.deepEqual(candidateRefs(), []);
    assert.equal(git('worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
    assert.deepEqual(await snapshotOriginal(), original);

    git('switch', '--quiet', '-c', 'owner-work');
    const guideOutput = 'guide/lead-result.txt';
    await writeFile(join(folder, guideOutput), 'Current guide note.\n');
    git('add', '--', guideOutput);
    git('commit', '--quiet', '--no-gpg-sign', '--only', '-m', 'Owner added guide note', '--', guideOutput);
    assert.notEqual(git('rev-parse', 'HEAD'), before);
    original = await snapshotOriginal();
    // The displayed permit is new and distinct from the worker-start approval.
    await run('(() => { const panel = document.createElement("section"); const terms = document.createElement("pre");' +
      'terms.textContent = ' + JSON.stringify(JSON.stringify({ base: permit.base, files: permit.files, until: permit.until })) +
      '; const button = document.createElement("button"); button.id = "native-lead-proof-candidate"; button.textContent = "仅创建候选版本";' +
      'button.onclick = () => { const id = ' + JSON.stringify(permit.id) + '; window.nativeCandidateResults = Promise.all([' +
      'window.orbitLeadNativeProof.approveCandidate(id), window.orbitLeadNativeProof.approveCandidate(id)]).then(results => {' +
      'if (results[0].ok) { const output = document.createElement("output"); output.id = "lead-candidate-result";' +
      'output.textContent = "已审阅的提交：" + results[0].value.reviewedCommit + "。应用到当前分支前，需要在电脑上重新批准。";' +
      'panel.append(output); } return results; }); };' +
      'panel.append(terms, button); document.querySelector(".fleet-plan").append(panel); })()');
    await click('#native-lead-proof-candidate');
    const [candidate, duplicate] = await run('window.nativeCandidateResults');
    assert.equal(candidate.ok, true, candidate.error);
    assert.equal(duplicate.ok, false, 'A concurrent duplicate cannot reuse the one-use approval');
    const { ref, commit, reviewedCommit } = candidate.value;
    assert.equal(reviewedCommit, before);
    assert.equal(await run('document.getElementById("lead-candidate-result").textContent'),
      '已审阅的提交：' + before + '。应用到当前分支前，需要在电脑上重新批准。');
    assert.equal(ref, 'refs/orbit/candidates/' + result.job);
    assert.deepEqual(candidateRefs(), [ref]);
    assert.equal(git('rev-parse', ref), commit);
    assert.deepEqual(git('diff', '--name-only', before, ref).split(/\r?\n/), files.map(file => file.path).sort());
    for (const file of files) assert.equal(git('show', ref + ':' + file.path), file.text.trimEnd());
    assert.equal(git('rev-list', '--count', before + '..' + ref), '2');
    assert.deepEqual(await snapshotOriginal(), original);
    assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(result.job) + ')')).ok, false);
    await refused('approveCandidate', [permit.id]);
    const finished = await value('status');
    assert.equal(finished.state, 'candidate-ready');
    assert.deepEqual(finished.candidate, { ref, commit, reviewedCommit });
    assert.ok(!finished.candidatePermit);
    await refused('approveResolution', [permit.id]);
    focused = false;
    await refused('checkConflict');
    focused = true;
    const resolution = await value('checkConflict');
    await refused('checkConflict');
    assert.equal(resolution.candidate.reviewedCommit, before);
    assert.equal(resolution.candidate.commit, commit);
    assert.equal(resolution.targetCommit, original.head);
    assert.deepEqual(resolution.conflict, { path: guideOutput, base: null, candidate: 'Reviewed guide result.\n',
      target: 'Current guide note.\n' });
    await refused('approveResolution', [ref]);
    focused = false;
    await refused('approveResolution', [resolution.id]);
    focused = true;
    assert.deepEqual(await snapshotOriginal(), original);
    assert.equal(git('for-each-ref', 'refs/orbit/resolutions/'), '');

    // New, exact PC review of the content and target snapshot; produces a preview, not an apply.
    const terms = '审阅基准：' + before + '。已审阅的目标快照：' + resolution.targetCommit +
      '。候选提交：' + resolution.candidate.commit + '。冲突文件：' + resolution.conflict.path +
      '。\n分支内容：' + resolution.conflict.target + '候选内容：' + resolution.conflict.candidate +
      '拟保留的改动：\n' + resolution.files.map(file => file.path + '\n' + file.text).join('\n');
    await run('(() => { const panel = document.createElement("section"); const detail = document.createElement("pre");' +
      'detail.id = "lead-conflict-review"; detail.textContent = ' + JSON.stringify(terms) +
      '; const button = document.createElement("button"); button.id = "native-lead-resolution"; button.textContent = "仅创建冲突解决预览";' +
      'button.onclick = () => { const id = ' + JSON.stringify(resolution.id) + '; window.nativeResolutionResults = Promise.all([' +
      'window.orbitLeadNativeProof.approveResolution(id), window.orbitLeadNativeProof.approveResolution(id)]).then(results => {' +
      'if (results[0].ok) { const output = document.createElement("output"); output.id = "lead-resolution-result";' +
      'output.textContent = "已创建预览。审阅基准：" + results[0].value.reviewedCommit + "。原候选提交：" + results[0].value.candidateCommit +' +
      ' "。已审阅的目标快照：" + results[0].value.targetCommit + "（不一定是当前分支）。应用前需在电脑上重新批准。"; panel.append(output); } return results; }); };' +
      'panel.append(detail, button); document.querySelector(".fleet-plan").append(panel); })()');
    assert.equal(await run('document.getElementById("lead-conflict-review").textContent'), terms);
    if (app.commandLine.hasSwitch('orbit-proof-resolution-interrupt')) {
      const childProcess = require('node:child_process');
      const canonicalFolder = realpathSync(folder);
      assert.equal(canonicalFolder, join(realpathSync(profile), 'fleet-lead-proof-project'));
      const originalDigest = ownerDigest(canonicalFolder, result.job);
      const execFile = childProcess.execFile;
      childProcess.execFile = holdResolutionReceipt(execFile, canonicalFolder, result.job, commit => {
        childProcess.execFile = execFile;
        console.log(marker + ' ' + commit + ' ' + originalDigest);
      });
    }
    await click('#native-lead-resolution');
    const [resolved, reused] = await run('window.nativeResolutionResults');
    assert.equal(resolved.ok, true, resolved.error);
    assert.equal(reused.ok, false);
    const next = resolved.value;
    assert.equal(next.ref, 'refs/orbit/resolutions/' + result.job);
    assert.equal(next.targetCommit, original.head);
    assert.equal(next.reviewedCommit, before);
    assert.equal(next.candidateCommit, commit);
    assert.equal(await run('document.getElementById("lead-resolution-result").textContent'),
      '已创建预览。审阅基准：' + before + '。原候选提交：' + commit + '。已审阅的目标快照：' + original.head +
      '（不一定是当前分支）。应用前需在电脑上重新批准。');
    assert.equal(git('rev-parse', next.ref + '^'), original.head);
    assert.equal(git('show', next.ref + ':' + guideOutput), 'Current guide note.\nReviewed guide result.');
    assert.equal(git('show', next.ref + ':examples/lead-result.txt'), 'Reviewed examples result.');
    assert.equal(git('rev-parse', ref), commit);
    assert.deepEqual(await snapshotOriginal(), original);
    assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(next.ref) + ')')).ok, false);
    if (!app.commandLine.hasSwitch('orbit-proof-resolution-interrupt')) {
      // Only the acknowledged, ordinary proof child reaches this block. Both existing reopen paths return early.
      const readGit = (...args) => execFileSync('git', ['--no-optional-locks', '-C', folder, ...args], { encoding: 'utf8' });
      const snapshot = async () => ({
        checkout: ownerDigest(folder, result.job),
        refs: readGit('for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)'),
        objects: readGit('count-objects', '-v'),
        status: readGit('status', '--porcelain=v1'),
        checkpoint: await readFile(checkpoint),
        resolutionLog: await readFile(join(folder, '.git/logs', next.ref)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        }),
        reviewStatus: await value('status'),
        metadata: metadataCalls(),
      });
      const unchanged = await snapshot();
      if (app.commandLine.hasSwitch('orbit-proof-final-review-reload')) {
        // This child has its own disposable repository. Do not record or discard the pending review before reloading.
        const unsubmitted = await value('checkFinalReview');
        assert.match(unsubmitted.id, jobId);
        assert.equal(unsubmitted.targetRef, 'refs/heads/' + original.branch);
        assert.deepEqual(unsubmitted.resolution, next);
        assert.ok(Number.isSafeInteger(unsubmitted.until) && Date.now() < unsubmitted.until);
        const contents = win.webContents;
        const windowIdentity = { pid: process.pid, window: win.id, contents: contents.id, url: contents.getURL() };
        assert.equal(await run('window.top === window && (window.nativeFinalReviewOriginalDocument = true)'), true);
        let observed = false;
        const mainNavigation = details => {
          if (details.isMainFrame && !details.isSameDocument && details.url === windowIdentity.url) observed = true;
        };
        contents.on('did-start-navigation', mainNavigation);
        const loaded = Promise.all([once(contents, 'did-finish-load'), once(contents, 'did-stop-loading')]);
        try {
          contents.reload();
          await loaded;
        } finally { contents.off('did-start-navigation', mainNavigation); }
        assert.ok(observed, 'The same URL must have been loaded in a new main document');
        assert.deepEqual({ pid: process.pid, window: win.id, contents: win.webContents.id,
          url: contents.getURL() }, windowIdentity);
        assert.equal(contents.isLoadingMainFrame(), false);
        assert.equal(await run('window.top === window && typeof window.nativeFinalReviewOriginalDocument === "undefined"'), true);
        assert.deepEqual(await run('[typeof window.orbitLeadNativeProof.checkFinalReview, typeof window.orbitLeadNativeProof.confirmFinalReview]'),
          ['function', 'function'], 'The new top document has the real proof preload');
        assert.deepEqual(await value('status'), unchanged.reviewStatus, 'A focused proof IPC still works after reload');
        const afterReload = await snapshot();
        assert.deepEqual({ ...afterReload, metadata: unchanged.metadata }, unchanged, 'Reload must preserve durable Fleet and Git state');
        assert.ok(Date.now() < unsubmitted.until, 'The unsubmitted review must not have expired by time');
        await refused('confirmFinalReview', [unsubmitted.id]);
        await refused('checkFinalReview');
        assert.ok(Date.now() < unsubmitted.until, 'Time expiry is not the reason for rejection');
        for (const key of [unsubmitted.id, next.ref]) {
          assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(key) + ')')).ok, false);
        }
        assert.deepEqual(await snapshot(), afterReload, 'Rejected review IPC must not rebind the document or change checkout, checkpoint or workers');
        console.log('Lead native reload rejected the pending final review and kept the checkout unchanged.');
        return win.close();
      }
      assert.equal(await run('window.top === window'), true);
      assert.deepEqual(await run('[typeof window.orbit.checkFinalReview, typeof window.orbit.confirmFinalReview]'),
        ['undefined', 'undefined'], 'The ordinary manual bridge has no final-review operations');
      focused = false;
      await refused('checkFinalReview');
      focused = true;
      const blurred = await value('checkFinalReview');
      focused = false;
      win.emit('blur'); // deterministic fixture signal, not a physical focus transition
      focused = true;
      await refused('confirmFinalReview', [blurred.id]);
      await refused('confirmFinalReview', [blurred.id]);
      const checkedFinal = await value('checkFinalReview');
      const { id, until, ...shown } = checkedFinal;
      assert.match(id, jobId);
      assert.notEqual(id, blurred.id);
      assert.ok(Number.isSafeInteger(until));
      assert.deepEqual(shown, {
        targetRef: 'refs/heads/' + original.branch,
        candidate: { ref, commit, reviewedCommit },
        resolution: next,
        tree: git('rev-parse', next.commit + '^{tree}'),
        files: files.map(({ path }) => ({ path, mode: '100644', blob: git('rev-parse', next.commit + ':' + path),
          text: readGit('show', next.commit + ':' + path) })),
      });
      await refused('confirmFinalReview', [resolution.id]);
      for (const key of [id, next.ref]) {
        assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(key) + ')')).ok, false,
          'Neither a review ID nor a resolution ref authorizes manual combine');
      }
      const reviewedText = '目标分支：' + shown.targetRef + '\n目标提交：' + next.targetCommit +
        '\n计划审阅基准：' + reviewedCommit + '\n候选提交：' + commit + '\n解决预览：' + next.commit +
        '\n预览文件树：' + shown.tree +
        '\n' + shown.files.map(file => file.path + '（' + file.mode + '，' + file.blob + '）\n' + file.text).join('\n');
      await run('(() => { const panel = document.createElement("section"); const detail = document.createElement("pre");' +
        'detail.id = "native-final-review"; detail.textContent = ' + JSON.stringify(reviewedText) +
        '; const button = document.createElement("button"); button.id = "native-record-final-review";' +
        'button.textContent = "仅记录审阅，不应用改动"; button.onclick = () => { button.disabled = true;' +
        'window.nativeFinalReviewResult = window.orbitLeadNativeProof.confirmFinalReview(' + JSON.stringify(id) +
        ').then(reply => { if (reply.ok) { const output = document.createElement("output"); output.id = "native-final-reviewed";' +
        'output.textContent = "已记录审阅，未应用任何改动。"; panel.append(output); } return reply; }); };' +
        'panel.append(detail, button); document.querySelector(".fleet-plan").append(panel); })()');
      assert.equal(await run('document.getElementById("native-final-review").textContent'), reviewedText);
      await click('#native-record-final-review');
      const recorded = await run('window.nativeFinalReviewResult');
      assert.equal(recorded.ok, true, recorded.error);
      assert.deepEqual(recorded.value, { state: 'reviewed-snapshot', targetRef: shown.targetRef,
        targetCommit: next.targetCommit, previewCommit: next.commit });
      assert.equal(await run('document.getElementById("native-final-reviewed").textContent'), '已记录审阅，未应用任何改动。');
      await refused('confirmFinalReview', [id]);
      await refused('checkFinalReview');
      assert.equal((await run('window.orbit.fleetCombineGoal(' + JSON.stringify(id) + ')')).ok, false);
      assert.deepEqual(await snapshot(), unchanged, 'Recording inert review must not change checkout, refs, objects, checkpoint or workers');
      console.log('Lead native final review rejected a blurred receipt, recorded one fresh snapshot, and changed nothing.');
    }
    console.log('Lead fixture resolved a real add/add without applying to either owner branch.');
    assert.ok(metadataCalls() > 0, 'Only synthetic model catalog checks are used');
    console.log('Lead proof rejected one exact fake result, retried its scope, and prepared only one reviewed candidate after PC approval; original HEAD, index and draft stayed intact.');
    return win.close();
  }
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

Object.assign(module.exports, { marker, ownerDigest, holdResolutionReceipt });
