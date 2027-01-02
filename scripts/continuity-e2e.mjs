// Run after the build. The real application only sees an isolated profile and a loopback provider.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import interruptionFixture from './fleet-lead-native-fixture.cjs';
import { allocateLeadProofRuns, buildFleetLeadNativeProof } from './fleet-lead-native-proof-build.mjs';

const root = resolve('.cache');
await mkdir(root, { recursive: true });
const electron = join(execFileSync(process.execPath, ['scripts/run-electron.mjs', '--prepare'], { encoding: 'utf8' }).trim(), 'electron.exe');
const profile = await mkdtemp(join(root, 'continuity-test-'));
const file = join(profile, 'orbit-v1.json');
const ownedLeadProofProfiles = new Set();
const counts = new Map();
let unexpected = 0;
let greetings = 0;
let photoRequests = 0;
let screenshotRequests = 0;
const draftRequests = [];
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization) {
    unexpected++;
    res.writeHead(400).end();
    return;
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  const { model, messages } = JSON.parse(body);
  if (model !== 'Local model') {
    unexpected++;
    res.writeHead(400).end();
    return;
  }
  if (messages.at(-1)?.content === 'Send this draft.' || messages.at(-1)?.content === 'Quick question') {
    draftRequests.push(messages.at(-1).content);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Draft received.' } }] }) + '\n\ndata: [DONE]\n\n');
    return;
  }
  if (messages.length === 1 && messages[0].role === 'user' && messages[0].content === 'Say hello in one short sentence.') {
    if (++greetings === 1) { res.writeHead(503).end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Hello there.' } }] }) + '\n\ndata: [DONE]\n\n');
    return;
  }
  if (JSON.stringify(messages).includes('List each receipt once.')) {
    screenshotRequests++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const table = 'Photo | Merchant | Date | Total | Currency\nphoto 1 | Corner Books | 2026-12-01 | 12.40 | EUR\n'
      + 'photo 2 | ~Metro | ? | 2.10 | EUR\nphoto 3 | Market Hall | 2026-12-03 | 8.75 | EUR';
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: table } }] }) + '\n\ndata: [DONE]\n\n');
    return;
  }
  const groups = messages.filter(m => m.role === 'user' && Array.isArray(m.content));
  if (groups.length) {
    const batch = ++photoRequests;
    const correct = batch <= 4 && groups.length === batch && groups.every(({ content }, i) => {
      const labels = Array.from({ length: 10 }, (_, n) => 'photo ' + (10 * i + n + 1));
      return content.length === 11 && content[0].text === '[Images in order: ' + labels.join(', ') + '.]' &&
        content.slice(1).every(part => part.image_url?.url.startsWith('data:image/png;base64,'));
    });
    if (!correct) { unexpected++; res.writeHead(400).end(); return; }
    const content = batch === 4 ? 'See **photo 37**, not `photo 2` or photo 51.' : 'Batch ' + batch + ' reviewed.';
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n');
    return;
  }
  const name = messages.findLast(m => m.role === 'user' && m.content.startsWith('Scenario '))?.content.slice(9);
  const count = (counts.get(name) ?? 0) + 1;
  counts.set(name, count);
  console.log('Loopback stream', name, count);
  const prefix = 'A clear night';
  if (count > 1 && name !== 'follow' && messages.at(-2)?.content !== prefix) {
    res.writeHead(400).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  const send = content => res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n');
  if (name === 'follow') { send('Noted.'); res.end('data: [DONE]\n\n'); return; } // The queued follow-up answers at once.
  if (count === 1) { send(prefix); return; } // Leave the socket open until Pagoda cancels it.
  setTimeout(() => {
    send('A clear');
    send(' night is ideal for stargazing.');
    res.end('data: [DONE]\n\n');
  }, 900);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const config = {
  firstRun: false, lastSeenVersion: '999.0.0', theme: 'midnight', activeConnection: 'local',
  quickAsk: { enabled: false, key: 'Alt+Shift+Space' },
  connections: [{ id: 'local', name: 'Observatory', kind: 'custom', model: 'Local model',
    url: 'http://127.0.0.1:' + server.address().port + '/v1' }],
  continuity: { autoContinue: true, stallSeconds: 30 }, threads: [],
};
async function stage(name, enabled = true, seed, currentProfile = profile, launch = runElectronIn) {
  const dataFile = join(currentProfile, 'orbit-v1.json');
  const data = seed ? structuredClone(seed) : JSON.parse(await readFile(dataFile, 'utf8'));
  data.continuity.autoContinue = enabled;
  // The verify stage moves the default to another endpoint. Later stages must use the original one again.
  if (name === 'changed') data.connections[0].url += '/different';
  if (name === 'verify') {
    data.connections[0].model = 'New default model';
    data.connections.push({ ...data.connections[0], id: 'elsewhere', url: data.connections[0].url + '/other' });
    data.activeConnection = 'elsewhere';
  }
  if (name === 'budget') data.threads.unshift({ id: 'budget', mode: 'chat', title: 'One minute', updated: Date.now(),
    options: { budgetMinutes: 1 }, connectionId: 'local', messages: [] });
  // Compact checks persist their window width separately from history. Reset it for
  // independent scenarios, but keep it for real reopen / recovery checks.
  if (seed) await writeFile(join(currentProfile, 'window.json'), JSON.stringify({ width: 1280, height: 800 }));
  await writeFile(dataFile, JSON.stringify(data));
  return launch(currentProfile, 0, 'scripts/continuity-app.cjs',
    name === 'fleet-lead-normal-denied' ? '--stage=fleet-lead-candidate' : '--stage=' + name,
    ...(name === 'fleet-lead-normal-denied' ? ['--orbit-use-normal-proof-negative'] : []),
    ...(['photo-stack', 'photo-batch', 'fleet-plan', 'history-import', 'provider-relay'].includes(name) ? ['--force-high-contrast'] : []));
}

async function runElectron(script, flag, ...options) {
  return runElectronIn(profile, 0, script, flag, ...options);
}
async function runElectronIn(currentProfile, expectedExit, script, flag, ...options) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [resolve(script), '--user-data-dir=' + currentProfile, flag, ...options],
    { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => child.kill(), 125_000);
  try {
    const [code] = await once(child, 'exit');
    assert.equal(code, expectedExit, 'Unexpected Electron exit for ' + flag);
  } finally { clearTimeout(timer); }
}

async function interruptResolutionProcess(currentProfile, _expectedExit, script, flag, ...options) {
  assert.ok(ownedLeadProofProfiles.has(currentProfile));
  assert.equal(flag, '--stage=fleet-lead-candidate');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [resolve(script), '--user-data-dir=' + currentProfile, flag, ...options,
    '--orbit-proof-resolution-interrupt'], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let evidence, invalid = false, stopped = false, timedOut = false;
  lines.on('line', line => {
    if (!line.startsWith(interruptionFixture.marker)) { console.log(line); return; }
    const [prefix, commit, digest, extra] = line.split(' ');
    if (prefix !== interruptionFixture.marker || evidence || extra !== undefined ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || !/^[a-f0-9]{64}$/.test(digest)) {
      invalid = true;
    } else evidence = { commit, digest };
    // This is the only interruption target: the disposable Electron process spawned above.
    if (!child.killed) stopped = child.kill('SIGKILL');
  });
  const timer = setTimeout(() => {
    timedOut = true;
    if (!child.killed) child.kill('SIGKILL');
  }, 125_000);
  try {
    const [code, signal] = await once(child, 'close');
    assert.ok(evidence && stopped && !invalid && !timedOut, 'Exact post-ref interruption marker was not observed');
    assert.equal(code, null);
    assert.equal(signal, 'SIGKILL', 'The supervised process did not terminate forcibly');
    return evidence;
  } finally {
    clearTimeout(timer);
    lines.close();
  }
}

async function snapshotLeadResolution(runProfile, evidence) {
  assert.ok(ownedLeadProofProfiles.has(runProfile));
  const folder = join(runProfile, 'fleet-lead-proof-project');
  const checkpoint = await readFile(join(runProfile, 'fleet-lead-native-proof.json'));
  const saved = JSON.parse(checkpoint);
  assert.equal(saved.phase, evidence ? 'resolution-preparing' : 'resolution-ready');
  assert.equal(saved.events.at(-1)?.kind, evidence ? 'resolution-intent' : 'resolution-ready');
  assert.match(saved.job, /^[a-f0-9-]{36}$/);
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '-C', folder, ...args], { encoding: 'utf8' });
  const refs = git('for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)');
  const refNames = refs.trimEnd().split(/\r?\n/).map(line => line.split('\0')[0]);
  assert.deepEqual(refNames, ['refs/heads/main', 'refs/heads/owner-work',
    'refs/orbit/candidates/' + saved.job, 'refs/orbit/resolutions/' + saved.job]);
  const mandatory = ['.git/HEAD', '.git/index', 'owner-staged.txt', 'owner-dirty.txt'];
  const reflogs = ['.git/logs/HEAD', '.git/logs/refs/heads/main', '.git/logs/refs/heads/owner-work',
    '.git/logs/refs/orbit/candidates/' + saved.job, '.git/logs/refs/orbit/resolutions/' + saved.job];
  const files = await Promise.all(mandatory.map(path => readFile(join(folder, path))));
  const logs = await Promise.all(reflogs.map(path => readFile(join(folder, path)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  })));
  if (evidence) {
    assert.match(saved.resolutionBinding, /^[a-f0-9]{64}$/);
    assert.ok(!saved.events.some(event => event.kind === 'resolution-ready'));
    const ref = 'refs/orbit/resolutions/' + saved.job;
    assert.equal(interruptionFixture.ownerDigest(folder, saved.job), evidence.digest, 'Publication changed the original checkout');
    assert.equal(git('rev-parse', '--verify', ref).trim(), evidence.commit);
    const target = git('rev-parse', '--verify', 'refs/heads/owner-work').trim();
    assert.equal(git('rev-list', '--parents', '-1', ref).trim(), evidence.commit + ' ' + target);
    assert.equal(git('show', ref + ':guide/lead-result.txt'), 'Current guide note.\nReviewed guide result.\n');
    assert.equal(git('show', ref + ':examples/lead-result.txt'), 'Reviewed examples result.\n');
  }
  return { checkpoint, refs, files, logs, status: git('status', '--porcelain=v1') };
}

try {
  const fresh = { ...config, firstRun: true };
  await stage('setup-skip', true, { ...fresh, activeConnection: undefined, connections: [] });
  await stage('setup-reopen');
  assert.equal(greetings, 0, 'Skipping setup sends no requests');
  await stage('setup-connect', true, fresh);
  await stage('setup-reopen');
  assert.equal(greetings, 2, 'One failed test, one retry, no automatic example message');
  assert.equal(counts.size, 0, 'An example is a draft, not a request');
  console.log('First-run skip, connection retry, unsent example and restart passed.');
  await stage('drafts-write', true, { ...config, quickAsk: { ...config.quickAsk, enabled: true },
    threads: ['Orchard', 'Meadow'].map(title => ({ id: title, title, mode: 'chat', updated: Date.now(), messages: [] })) });
  const draftFile = join(profile, 'orbit-drafts-v1.json');
  assert.doesNotMatch(await readFile(draftFile, 'utf8'), /Temporary text only/);
  assert.doesNotMatch(await readFile(file, 'utf8'), /Temporary text only|新草稿|Do not send this note|Quick question/);
  assert.deepEqual(draftRequests, []);
  await stage('drafts-read');
  assert.deepEqual(JSON.parse(await readFile(draftFile, 'utf8')), { chats: [], quick: '' },
    'Sent, erased and deleted drafts must be gone from disk');
  await stage('drafts-clean');
  assert.deepEqual(draftRequests, ['Send this draft.', 'Quick question'], 'Only explicit sends reach the model');
  assert.equal(counts.size + unexpected, 0);
  console.log('Chat and Quick Ask drafts survived a restart. Sent and deleted drafts stayed cleared.');
  await stage('fleet-plan', true, config);
  await stage('goal-combine', true, config);
  await buildFleetLeadNativeProof();
  const leadRuns = await allocateLeadProofRuns(async () => {
    const created = await mkdtemp(join(root, 'continuity-test-'));
    ownedLeadProofProfiles.add(created);
    return created;
  });
  let interruptedResolution;
  for (const run of leadRuns) {
    if (run.interruptResolution) {
      assert.equal(run.seed, true);
      assert.equal(interruptedResolution, undefined);
      const evidence = await stage(run.stage, true, config, run.profile, interruptResolutionProcess);
      interruptedResolution = { profile: run.profile, evidence };
      continue;
    }
    if (run.reopenInterruptedResolution) {
      assert.equal(run.stage, 'fleet-lead-candidate');
      assert.equal(run.seed, false);
      assert.equal(interruptedResolution?.profile, run.profile);
      const evidence = interruptedResolution.evidence;
      const before = await snapshotLeadResolution(run.profile, evidence);
      const providerBefore = { counts: [...counts], unexpected, photoRequests, screenshotRequests, greetings, drafts: [...draftRequests] };
      await runElectronIn(run.profile, 0, 'scripts/continuity-app.cjs', '--stage=' + run.stage, '--orbit-proof-resolution-interrupted-reopen');
      assert.deepEqual(await snapshotLeadResolution(run.profile, evidence), before, 'Interrupted resolution replayed or changed the checkout');
      assert.deepEqual({ counts: [...counts], unexpected, photoRequests, screenshotRequests, greetings, drafts: [...draftRequests] },
        providerBefore, 'Interrupted resolution restart contacted the loopback provider');
      console.log('Forced Electron interruption after resolution ref creation preserved the checkout without replay.');
      continue;
    }
    if (run.reopenResolution) {
      assert.equal(run.stage, 'fleet-lead-candidate');
      assert.equal(run.seed, false);
      const before = await snapshotLeadResolution(run.profile);
      const providerBefore = { counts: [...counts], unexpected, photoRequests, screenshotRequests, greetings, drafts: [...draftRequests] };
      // Bypass the seeding helper, not the app's startup: never rewrite the profile on reopen.
      await runElectronIn(run.profile, 0, 'scripts/continuity-app.cjs', '--stage=' + run.stage, '--orbit-proof-resolution-reopen');
      assert.deepEqual(await snapshotLeadResolution(run.profile), before, 'Reopening changed resolution or checkout bytes');
      assert.deepEqual({ counts: [...counts], unexpected, photoRequests, screenshotRequests, greetings, drafts: [...draftRequests] },
        providerBefore, 'Reopening contacted the loopback provider');
      console.log('Separate Electron restart preserved the resolved preview and checkout without replay.');
      continue;
    }
    if (run.reloadFinalReview) {
      assert.equal(run.stage, 'fleet-lead-candidate');
      assert.equal(run.seed, true);
      await stage(run.stage, true, config, run.profile, (...args) =>
        runElectronIn(...args, '--orbit-proof-final-review-reload'));
      continue;
    }
    if (!run.deniedExit) {
      await stage(run.stage, true, run.seed ? config : undefined, run.profile);
      continue;
    }
    // Rejected proof process must not proceed into the regular application profile startup.
    const sentinel = join(run.profile, 'orbit-v1.json');
    const exact = JSON.stringify({ ...config, threads: [] });
    await writeFile(sentinel, exact);
    await runElectronIn(run.profile, run.deniedExit, 'scripts/continuity-app.cjs', '--stage=' + run.stage);
    assert.equal(await readFile(sentinel, 'utf8'), exact);
    const entries = await readdir(run.profile);
    for (const name of ['orbit.log', 'fleet', 'uploads', 'temporary-uploads', 'orbit-drafts-v1.json', 'fleet-lead-native-proof.json']) {
      assert.ok(!entries.includes(name), 'Rejected proof process wrote application profile item: ' + name);
    }
    console.log('Invalid native proof exited before application profile startup.');
  }
  assert.equal(counts.size + unexpected + photoRequests, 0, 'Drafting a Fleet plan sends nothing');
  await stage('history-import', true, config);
  await stage('history-reopen');
  assert.equal(counts.size + unexpected + photoRequests, 0, 'Choosing, saving and reopening an export sends nothing');
  const photoReview = { ...config, connections: [{ ...config.connections[0], name: 'Demo Connection', url: 'https://photos.invalid/v1' }] };
  await stage('photo-stack', true, photoReview);
  assert.equal(counts.size + unexpected + photoRequests, 0, 'Reviewing 214 local photos sends nothing');
  await stage('photo-answer', true, config);
  assert.equal(photoRequests, 4, 'Four deliberately confirmed messages, no requests on opening a reference');
  await stage('photo-results', true, config);
  await stage('error-paths', true, config);
  assert.equal(screenshotRequests, 1, 'One request for three screenshots and nothing when saving the table');
  await stage('photo-batch-unsupported', true, config);
  for (const [kind, model, url] of [
    ['ollama', 'qwen2.5vl:7b', 'http://127.0.0.1:11434/v1'],
    ['lmstudio', 'glm-4.5v', 'http://127.0.0.1:1234/v1'],
  ]) {
    await stage('photo-batch-local', true, { ...config, connections: [
      { id: 'local', name: 'Offline photos', kind, model, url, contextTokens: 128_000 },
    ] });
  }
  await stage('photo-batch', true, { ...config, connections: [{ id: 'local', name: 'Offline photos', kind: 'openai',
    model: 'gpt-5-mini', url: 'https://api.openai.com/v1' }] });
  await stage('photo-batch-reopen');
  assert.equal(photoRequests, 4, 'An isolated simulated photo run never reaches the loopback provider');
  await stage('provider-relay', true, { ...config, activeConnection: 'first',
    connections: ['first', 'second'].map(id => ({ id, name: id + ' service ' + 'W'.repeat(54),
      model: 'text-' + id + (id === 'second' ? 'x'.repeat(180) : ''),
      kind: 'custom', url: 'https://' + id + '.invalid/v1' })) });
  assert.equal(photoRequests, 4, 'Only mocked text requests during relay');
  await stage('stall', true, config);
  await stage('off', false);
  await stage('budget');
  await stage('close');
  // Replay the same real, durable checkpoint with two independently disqualifying settings.
  const checkpoint = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(checkpoint.threads.some(t => t.resume && t.messages.at(-1)?.text === 'A clear night'));
  await stage('changed', true, checkpoint);
  await stage('disabled', false, checkpoint);
  assert.equal(counts.get('close'), 1);
  assert.equal(unexpected, 0);
  await writeFile(file, JSON.stringify(checkpoint));
  await stage('crash');
  const crashed = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(crashed.threads.some(t => t.resume && t.messages.at(-1)?.text === 'A clear night'));
  await stage('verify', true, crashed);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  for (const name of ['stall', 'budget', 'close', 'crash', 'stop', 'off']) {
    const thread = saved.threads.find(item => item.messages.some(m => m.text === 'Scenario ' + name));
    assert.ok(thread && !thread.resume, 'No stale bookmark for ' + name);
    const stopped = name === 'stop' || name === 'off';
    assert.equal(counts.get(name), stopped ? 1 : 2, 'Request count for ' + name);
    const index = thread.messages.findIndex(m => m.text === 'Scenario ' + name);
    const reply = thread.messages[index + 1];
    assert.equal(reply.status, stopped ? 'cancelled' : 'done');
    assert.equal(reply.text, stopped ? 'A clear night' : 'A clear night is ideal for stargazing.');
    assert.notEqual(thread.messages[index + 2]?.role, 'assistant');
  }
  assert.equal(counts.size, 6);
  // A follow-up queued with Tab during a reply survives a crash: the reply resumes, then the follow-up sends once.
  await stage('queued', true, { ...saved, connections: config.connections, activeConnection: 'local' });
  const queued = JSON.parse(await readFile(file, 'utf8'));
  const waiting = queued.threads.find(item => item.messages.some(m => m.text === 'Scenario queued'));
  assert.ok(waiting?.resume, 'The queued chat kept its resume bookmark');
  assert.deepEqual(waiting.queued, ['Scenario follow'], 'The follow-up was saved before the crash');
  await stage('queued-verify', true, queued);
  const recovered = JSON.parse(await readFile(file, 'utf8')).threads.find(item => item.id === waiting.id);
  const texts = recovered.messages.map(m => m.role + ':' + m.text);
  const at = texts.indexOf('user:Scenario queued');
  assert.deepEqual(texts.slice(at, at + 4),
    ['user:Scenario queued', 'assistant:A clear night is ideal for stargazing.', 'user:Scenario follow', 'assistant:Noted.']);
  assert.ok(!recovered.queued && !recovered.resume, 'Nothing is left waiting');
  assert.equal(counts.get('queued'), 2);
  assert.equal(counts.get('follow'), 1, 'The follow-up was sent exactly once');
  assert.equal(unexpected, 0, 'The original model and endpoint are the only permitted destinations.');
  console.log('Continuity passed across ten launches, six status labels, two refusals and a queued follow-up after a crash.');

  // A real file, isolated in the temporary profile. Start with an existing, legacy checkpoint.
  const id = randomUUID(), step = randomUUID(), turn = randomUUID();
  const workspace = join(profile, 'sample');
  const receipt = join(profile, 'checkpoints', id, step);
  await mkdir(workspace);
  await mkdir(receipt, { recursive: true });
  const stat = await lstat(workspace, { bigint: true });
  const workspaceId = stat.dev + ':' + stat.ino;
  const change = { path: 'notes.txt', before: 'First\r\nKeep\r\nLast\r\n', after: 'Updated\r\nKeep\r\nChanged\r\n' };
  await writeFile(join(workspace, change.path), change.after);
  await writeFile(join(receipt, 'changes.json'), JSON.stringify({ workspace: workspaceId, changes: [change] }));
  const task = { id, mode: 'act', title: 'Example edits', updated: Date.now(), workspace, workspaceId,
    messages: [{ id: turn, role: 'user', text: 'Review the draft', status: 'done' },
      { id: randomUUID(), role: 'assistant', text: 'The draft is ready.', status: 'done' }],
    steps: [{ id: step, turn, status: 'approved', checkpoint: true, output: 'Updated notes.txt.',
      name: 'edit_file', params: { path: 'notes.txt' } }],
  };
  const beforeRequests = [...counts];
  await stage('sessions', false, { ...config, threads: [task] });
  assert.deepEqual([...counts], beforeRequests, 'Reviewing and navigating must not send messages');
  assert.equal(unexpected, 0);
  assert.equal(await readFile(join(workspace, change.path), 'utf8'), change.after);
  console.log('Session selection, reviewed undo, branch and resume passed.');
  await runElectron('scripts/motion-app.cjs', '--motion-zoom=2');
} finally {
  server.closeAllConnections();
  server.close();
  for (const owned of ownedLeadProofProfiles) {
    assert.equal(dirname(owned), root);
    assert.match(basename(owned), /^continuity-test-[A-Za-z0-9]+$/);
    await rm(owned, { recursive: true, force: true, maxRetries: 5 });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
