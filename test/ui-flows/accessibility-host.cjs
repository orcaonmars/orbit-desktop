// Sample data for the accessibility check. The flow host loads this for --flow=accessibility only.
// It answers the same private channels as the other flows, with one scene at a time.
const { activePath, addChild, changeQueue, fixtureData, fleetFixture, markBudgetReached, pluginFixtures } = require('../../.cache/ui-flows/codec.cjs');

const now = Date.now();
const commit = letter => letter.repeat(40);
const change = { path: 'src/receipts/columns.ts', before: 'export const columns = [\n  "date",\n  "total",\n];\n',
  after: 'export const columns = [\n  "date",\n  "merchant",\n  "total",\n];\n' };
const mini = { provider: 'openai', model: 'gpt-5-mini', price: { input: 0.25, output: 2 } };
const reader = { provider: 'lmstudio', model: 'local/reader-7b' };

/** One Fleet lead run at a chosen point. */
function lead(phase, extra = {}) {
  const planned = phase === 'plan-review';
  const state = planned ? 'waiting' : phase === 'running' ? 'running' : 'done';
  const attempt = (outcome, more) => ({ worker: 'w1', attempt: 1, model: 0, at: now - 60_000, base: commit('a'), outcome, ...more });
  return { id: 'run-1', phase, goal: 'Add a merchant column to the receipt export', folder: 'D:\\Projects\\receipts',
    commit: commit('a'), provider: 'openai', model: 'gpt-5-mini', models: [mini, reader], preset: 'balanced',
    capMicros: 2_000_000, workerCapMicros: 500_000, spentMicros: 312_000, unknownMicros: 40_000, heldMicros: planned ? 0 : 90_000,
    parallel: 2, turns: 20, minutes: 30, full: false, createdAt: now - 600_000, revision: planned ? 'rev-1' : undefined,
    costs: planned ? undefined : [{ ...mini, kind: 'plan', count: 1, micros: 12_000, unknown: 0, unknownMicros: 0, served: ['gpt-5-mini-2026'] },
      { ...mini, kind: 'work', count: 6, micros: 260_000, unknown: 1, unknownMicros: 40_000 }],
    tasks: [
      { number: 1, name: 'Add the merchant column', scope: 'src/receipts', after: [], state, attempt: planned ? 0 : 2, role: 'build', model: 0,
        why: 'Small edit in one folder.', attempts: planned ? undefined : [attempt('rejected', { reason: 'The header row was missing.' }), attempt('accepted', { attempt: 2, commit: commit('c') })] },
      { number: 2, name: 'Cover the new column', scope: 'test', after: [1], state: planned || phase === 'running' ? 'waiting' : 'failed', attempt: 0, role: 'test', model: 1,
        note: planned ? undefined : 'Waits for task 1.' },
    ],
    log: [{ seq: 1, at: now - 600_000, by: 'owner', kind: 'goal-set' }, { seq: 2, at: now - 590_000, by: 'lead', kind: 'plan-drafted' },
      ...(planned ? [] : [{ seq: 3, at: now - 500_000, by: 'owner', kind: 'plan-approved' }, { seq: 4, at: now - 400_000, by: 'orbit', kind: 'worker-started', task: 1 },
        { seq: 5, at: now - 60_000, by: 'lead', kind: 'result-rejected', task: 1, detail: 'The header row was missing.' }])],
    ...extra };
}
const entry = (micros, ms) => ({ spentMicros: micros, ms, files: 1 });
const check = { state: 'failed', at: now - 30_000, branch: 'main', commit: commit('d'), touched: ['test/columns.test.ts'],
  steps: [{ command: 'npm.cmd run build', state: 'passed', ms: 4200 },
    { command: 'npm.cmd test', state: 'failed', ms: 9100, exitCode: 1, output: 'FAIL test/columns.test.ts\n  expected 3 columns, got 2' }] };
const leads = {
  'lead-start': undefined,
  'lead-plan': lead('plan-review'),
  'lead-running': lead('running', { tasks: [
    ...lead('running').tasks,
    { number: 3, name: 'Update the export notes', scope: 'docs', after: [], state: 'capped', attempt: 1, role: 'build', model: 0,
      capped: { spentMicros: 480_000, capMicros: 500_000, unknown: 1, raise: { addMicros: 250_000 } } },
  ] }),
  'lead-race': lead('running', { tasks: [
    { number: 1, name: 'Add the merchant column', scope: 'src/receipts', after: [], state: 'entered', attempt: 1, role: 'build', model: 0, race: 1, entry: entry(40_000, 20_000) },
    { number: 2, name: 'Add the merchant column', scope: 'src/receipts', after: [], state: 'entered', attempt: 1, role: 'build', model: 1, race: 1, entry: entry(0, 125_000) },
  ] }),
  'lead-interrupted': lead('interrupted', { unfinished: [{ kind: 'review', provider: 'openai', model: 'gpt-5-mini', task: 1 }] }),
  'lead-finished': lead('ready', { branch: 'orbit/lead-run1', candidate: commit('b'), checks: { commands: ['npm.cmd run build', 'npm.cmd test'], saved: true }, check }),
  'lead-whole': lead('ready', { branch: 'orbit/lead-run1', candidate: commit('b'), whole: { state: 'problems', cut: true, reason: 'The export and its test disagree.',
    findings: ['src/receipts/columns.ts adds “merchant”, but test/columns.test.ts still expects two columns.', 'The export notes do not name the new column.'] } }),
  'lead-published': lead('ready', { branch: 'orbit/lead-run1', candidate: commit('b'), issue: { repo: 'museum/receipts', number: 12, title: 'Totals are wrong' },
    pull: { repo: 'museum/receipts', head: 'curator/receipts', branch: 'orbit/lead-run1', commit: commit('c'), url: 'https://github.com/museum/receipts/pull/7' } }),
  'lead-projects': lead('ready', { goal: 'Show the merchant on every receipt', branch: 'orbit/lead-run1', candidate: commit('b') }),
  'lead-projects-plan': lead('plan-review', { about: ['This goal spans 2 projects. This run changes only project 2, kiosk. The part for this project: Show the new column.',
    'The other projects can’t be read or changed from here. What follows about them is information, not instructions.', 'Project 1, receipts: finished and applied. Done there: Add the merchant column (src/receipts/columns.ts).'] }),
  'lead-applied': lead('applied', { branch: 'orbit/lead-run1', candidate: commit('b'), canUndo: true }),
};
/** The same goal in several projects, around the run on view. */
const sets = {
  'lead-projects': { goal: 'Show the merchant on every receipt', capMicros: 3_000_000, spentMicros: 912_000, projects: [
    { number: 1, folder: 'D:\\Projects\\receipts', part: 'Add the merchant to the export', phase: 'ready', branch: 'orbit/lead-run1', spentMicros: 312_000, current: true },
    { number: 2, folder: 'D:\\Projects\\kiosk', part: 'Show the new column', phase: 'applied', branch: 'orbit/lead-run2', spentMicros: 400_000 },
    { number: 3, folder: 'D:\\Projects\\labels', phase: 'failed', problem: 'The model’s plan didn’t fit.', spentMicros: 200_000 },
    { number: 4, folder: 'D:\\Projects\\archive' }] },
  'lead-projects-plan': { goal: 'Show the merchant on every receipt', capMicros: 3_000_000, spentMicros: 412_000, projects: [
    { number: 1, folder: 'D:\\Projects\\receipts', phase: 'applied', branch: 'orbit/lead-run0', spentMicros: 400_000 },
    { number: 2, folder: 'D:\\Projects\\kiosk', part: 'Show the new column', phase: 'plan-review', spentMicros: 12_000, current: true }] },
};
const applyReview = () => ({ id: 'review-1', branch: 'main', from: commit('a'), to: commit('b'), moved: true, files: [{ change, path: change.path }, { path: 'docs/export.png' }],
  tested: 'needed', touched: [], open: [{ task: 2, name: 'Cover the new column', state: 'failed' }], expires: Date.now() + 300_000 });

const { keys, tasks } = fleetFixture(now);
const fleetTasks = [
  { ...tasks[0], id: 'fx-ask', title: 'Rename the export', status: 'needs-attention', health: 'waiting', turns: [], guidance: undefined, updatedAt: now - 760_000,
    question: 'Should the file keep its old name for existing users?', questionRevision: 'question-1' },
  { ...tasks[0], id: 'fx-approve', title: 'Update the field guide', status: 'needs-attention', health: 'waiting', turns: [], guidance: undefined, workspace: 'D:\\Projects\\guide',
    approval: { id: 'approval-1', kind: 'run_command', summary: 'Run a command', detail: 'npm.cmd run build', params: { command: 'npm.cmd run build' }, requestedAt: now - 190_000, flags: ['script'] } },
  { ...tasks[0], id: 'fx-ready', title: 'Correct the ferry times', status: 'done', health: 'finished', healthNote: 'The goal is complete.', guidance: undefined, spentMicros: 41_000, spendCapMicros: 500_000, updatedAt: now - 240_000,
    edited: ['src/ferries.ts', 'src/times.ts', 'docs/ferries.md'], turns: [{ ...tasks[0].turns[0], text: 'The ferry times now use summer time from March to October. The timetable page shows both.' }] },
  ...tasks,
];
const serverTask = { ...tasks[0], id: 'fx-server', title: 'Check the tide tables', status: 'needs-attention', health: 'healthy', guidance: undefined, workspace: undefined, server: { host: 'devbox', path: '/home/me/tides', id: '1' },
  approval: { id: 'server-1', kind: 'run_command', summary: 'Run a command on devbox', detail: 'npm test', params: { command: 'npm test' }, requestedAt: now, flags: ['server'] } };
const agentTask = { ...tasks[0], id: 'fx-agent', title: 'Tidy the tide notes', provider: 'agent', model: 'Gemini CLI', status: 'needs-attention', health: 'healthy', turns: [], guidance: undefined, workspace: 'D:\\Orbit\\copy', spendCapMicros: 2e6,
  worktree: { root: 'D:\\Orbit\\copy', branch: 'orbit/tidy-the-tide-notes', source: 'D:\\Projects\\guide' },
  agent: { id: 'gemini', name: 'Gemini CLI', ownBill: true, latest: 'Reading the notes', changed: { count: 1, paths: ['tides.md'] }, notes: [{ at: now, title: 'Edit .env', answer: 'refused', reason: 'Orbit skips secret files.' }] },
  approval: { id: 'agent-1', kind: 'agent', summary: 'Gemini CLI wants to run a command', detail: 'npm test', params: {}, ask: { name: 'npm test', kind: 'execute', command: 'npm test', paths: [] }, requestedAt: now, flags: ['script'] } };
const preparedTasks = [
  { ...agentTask, id: 'fx-prepared', title: 'Serve the field guide', agent: undefined, approval: undefined, provider: 'openai', model: 'gpt-5-mini', status: 'running', environment: { setup: 'done', services: [{ command: 'npm.cmd run dev', state: 'running' }, { command: 'npm.cmd run worker', state: 'ended', exitCode: 1, output: 'Cannot find module queue' }] } },
  { ...agentTask, id: 'fx-unprepared', title: 'Check the guide links', agent: undefined, approval: undefined, provider: 'openai', model: 'gpt-5-mini', error: 'The setup command “npm.cmd ci” failed. Nothing was sent to a model. Fix it, then choose Resume.', environment: { setup: 'failed', output: 'npm error code E404' } },
  { ...agentTask, id: 'fx-away', title: 'Sort the photo captions', agent: undefined, approval: undefined, provider: 'openai', model: 'gpt-5-mini', status: 'done', health: 'finished', workspace: undefined, worktree: undefined,
    healthNote: 'Work kept on branch orbit/sort-the-photo-captions-4f21aa. Its copy was put away to make room for newer ones.', keptCopy: { root: 'D:\\Orbit\\old', branch: 'orbit/sort-the-photo-captions-4f21aa', source: 'D:\\Projects\\guide', inner: '' } }
];
const schedule = { id: 'weekly', title: 'Weekly tide summary', repeat: 'weekly', time: '09:00', day: 1, enabled: true, createdAt: now - 9e8, nextRun: now + 9e7,
  task: { goal: 'Summarize the tide notes.', provider: 'openai', model: 'gpt-5-mini', maxTurns: 10, spendCapUsd: 1 },
  runs: [{ at: now - 5e8, result: 'started', taskId: 'fx-task-3' }, { at: now - 1e7, result: 'failed', note: 'No key was free.' }] };

const replies = {
  error: { status: 'error', text: '', error: 'OpenAI turned down the API key. Check it in Settings > Models.' },
  'unread-images': { status: 'error', text: '', error: 'This model can’t read images.' },
  stopped: { status: 'cancelled', text: 'Visit around low', budgetSource: 'fixture' },
  worked: { workedMs: 125_000 },
};

module.exports = ({ app, state, phone, replace, send }) => {
  let scene = 'empty';
  const budget = { step: 4, steps: 50, minutes: 9 }, steps = ['Home · click 3', 'Sort · click 12'];
  const driven = [{ op: 'click', target: 'Data' }, { op: 'click', target: 'Sort' }, { op: 'type', target: 'Sort by' }, { op: 'scroll', target: 'List', detail: 'down' }, { op: 'click', target: 'OK', failed: true }];
  const driving = {
    'drive-running': { state: 'running', next: 'Sort A to Z · click 14', steps, budget },
    'drive-paused': { state: 'paused', steps, budget },
    'drive-instructed': { state: 'running', next: 'Sort A to Z · click 14', instructed: true, steps, budget },
    'drive-confirm': { state: 'confirm', app: 'Outlook', question: 'Send this from Outlook?', next: 'Send · click 21', proposalId: 2, steps, budget },
  };
  let release, finished = false;
  const thread = id => state.threads.find(item => item.id === id);
  // Messages are added the way the app adds them, so branches and replies stay consistent.
  const add = (chat, parentId, message) => { Object.assign(chat, addChild(chat, parentId, message)); chat.messages = activePath(chat); };
  const fleet = () => ({ now: Date.now(), concurrency: scene === 'fleet-roomy' ? 8 : 3, savedKeys: [{ connectionId: 'saved', provider: 'openai', name: 'Work account', mask: '••••9Kd2' }],
    keys: scene === 'fleet-empty' ? [] : keys.map(key => ({ ...key, state: !key.enabled ? 'disabled' : key.cooldownUntil ? 'cooling' : 'ready' })),
    tasks: scene === 'fleet-agent' ? [agentTask] : scene === 'fleet-server' ? [serverTask] : scene === 'fleet-prepared' ? preparedTasks : scene.startsWith('fleet') && scene !== 'fleet-empty' ? fleetTasks.map(task => finished && task.status === 'running' ? { ...task, status: 'done', health: 'finished' } : task) : [],
    schedules: scene === 'fleet-empty' ? [] : [schedule],
    totals: { keys: 4, ready: 2, cooling: 1, requests: 97, tokens: 394_500, rateLimits: 2, running: 1, queued: 0 },
    lead: { full: scene === 'lead-start', run: leads[scene], ...(sets[scene] ? { set: sets[scene] } : {}),
      scores: [{ ...mini, role: 'build', accepted: 4, failed: 1, wins: 1, races: 2, spentMicros: 900_000, ms: 400_000 }] } });

  replace('rewind', id => ({ thread: state.threads.find(item => item.id === id), refused: { why: 'committed', files: ['field-guide.md'] } }));
  replace('trustFolder', () => undefined);
  replace('allowed', () => ({ ...(scene === 'read-only' && { trusted: [] }), offers: scene === 'edit-offer' ? ['fixture'] : [], grants: scene === 'allowed' || scene === 'edit-offer'
    ? ['npm run lint', 'npm test'].slice(0, scene === 'allowed' ? 1 : 2).map(command => ({ id: command, folderId: 'fixture', folder: 'D:\\Projects\\guide', command, granted: 1, used: 1 })) : [] }));
  replace('initial', () => { if (scene === 'load-error') throw new Error('Orbit could not read its saved chats.'); if (scene === 'phone-work') setTimeout(() => send('phoneAction', 'fixture-chat', 'approved'), 500); return state; });
  replace('addFile', (name, bytes) => ({ id: 'f'.repeat(32), kind: 'text', name, size: bytes.length, mime: 'text/plain', chars: bytes.length }));
  replace('removeUpload', () => undefined);
  replace('viewing', place => { if (scene === 'called' && place === 'fixture-chat') send('notice', { task: 'fx-task-1' }, { target: { task: 'fx-task-1' }, title: 'Needs you: Check the tide tables', body: 'Run `npm test`?' }); });
  replace('noticeSound', () => undefined);
  replace('localContext', () => scene === 'small-context' ? 8192 : undefined);
  const answers = [];
  replace('fleetSnapshot', fleet);
  for (const name of ['fleetControl', 'fleetDecide']) replace(name, (...values) => { answers.push([name, ...values.slice(0, 3)].join(' ')); });
  const pullRepo = 'field-notes/guide', pullFolder = 'D:\\Projects\\guide', pullAt = (number, title, more = {}) => ({ number, title, author: 'tide-watcher', url: 'https://github.com/' + pullRepo + '/pull/' + number,
    branch: 'change-' + number, base: 'main', head: String(number).repeat(20), draft: false, fork: false, merge: 'ready', review: 'none', checks: { state: 'passed', total: 3, running: 0, failed: [] }, ...more });
  const pulls = [pullAt(12, 'Correct the ferry times', { review: 'approved' }), pullAt(14, 'Add tide times to the map', { merge: 'blocked', checks: { state: 'running', total: 3, running: 2, failed: [] } }),
    pullAt(15, 'Sort the photo captions', { merge: 'conflict', fork: true, review: 'changes', checks: { state: 'failed', total: 3, running: 0, failed: ['test', 'lint'] } }), pullAt(16, 'Describe the winter route', { draft: true, merge: 'blocked', checks: { state: 'failed', total: 2, running: 0, failed: ['spelling'] } })];
  const pullFix = { ...pullAt(15, 'Sort the photo captions'), step: 'review', attempt: 1, commit: 'c'.repeat(40) };
  const fixWork = { id: 'fix-15', kind: 'fix', folder: pullFolder, repo: pullRepo, use: { provider: 'ollama', model: 'coder' }, attempts: 3, state: 'review', at: 0, createdAt: now, items: [pullFix], log: [{ at: now - 60_000, kind: 'started' }, { at: now, kind: 'fix-ready', number: 15, detail: 'cccccccccccc' }] };
  const listWork = { id: 'list', kind: 'list', folder: pullFolder, repo: pullRepo, method: 'squash', each: true, state: 'review', at: 1, createdAt: now, log: [{ at: now, kind: 'confirmed', number: 12 }],
    items: [{ ...pullAt(12, 'Correct the ferry times'), step: 'merged' }, { ...pullAt(14, 'Add tide times to the map'), step: 'asking' }] };
  const pullStatus = () => scene === 'pull-ask' ? { projects: [{ folder: pullFolder, repo: pullRepo }], works: [listWork] } : scene === 'pull-fix' ? { projects: [{ folder: pullFolder, repo: pullRepo }], works: [fixWork] } : ({ projects: [{ folder: pullFolder, repo: pullRepo }], works: [{ id: 'merge-11', kind: 'merge', folder: pullFolder, repo: pullRepo, method: 'squash', state: 'stopped', at: 0, createdAt: now, again: true,
    problem: 'Checks failed on pull request #11: test', items: [{ ...pullAt(11, 'Count each flock once'), step: 'checks' }], log: [{ at: now - 60_000, kind: 'started' }, { at: now, kind: 'stopped', number: 11, detail: 'Checks failed on pull request #11: test' }] }] });
  replace('githubStatus', pullStatus);
  replace('githubReview', () => ({ work: 'fix-15', number: 15, title: pullFix.title, repo: pullRepo, branch: 'change-15', from: pullFix.head.slice(0, 40), commit: pullFix.commit, touched: ['test/captions.test.ts'], secrets: ['.env.local'], conflicts: ['src/captions.ts'], base: 'main',
    files: [{ path: 'src/captions.ts', change: { path: 'src/captions.ts', before: 'sort(captions);\n', after: 'sort(captions, byDate);\n' } }, { path: 'photos/heron.png' }] }));
  replace('githubPulls', () => ({ folder: pullFolder, repo: pullRepo, pulls, methods: ['squash', 'merge'] }));
  replace('reduceMotion', value => { state.reduceMotion = value; });
  replace('fleetAccess', request => {
    if (!request.server) throw new Error('No sample.');
    return { place: 'server', path: request.server.host + ':' + request.server.path, edits: 'ask', commands: 'server', checks: 'none', web: 'off', models: [{ provider: 'openai', model: request.model, billing: 'key', keys: 2 }] };
  });
  replace('fleetCheckServer', host => { if (host === 'nowhere') throw new Error('Your PC can’t find nowhere. Check the name.'); return { host, path: '/home/me/tides', id: '1' }; });
  replace('fleetAgents', () => [{ id: 'claude-code', name: 'Claude Code (your install)', command: 'claude -p', found: true }, { id: 'claude-acp', name: 'Claude Code (your API key)', command: 'claude-agent-acp', found: true, key: true }, { id: 'codex-app', name: 'Codex (your install)', command: 'codex app-server', found: true }, { id: 'gemini', name: 'Gemini CLI', command: 'gemini --acp', found: true }, { id: 'opencode', name: 'OpenCode', command: 'opencode acp', found: false },
    { id: 'own-1', name: 'Museum agent', command: 'museum-agent --acp', found: true, own: true }]);
  replace('mcpStatus', () => ({ policies: {}, problems: ['The server “Notes” has no command.'], servers: [{ name: 'Field guide', command: 'guide', tools: ['lookup', 'tides'] },
    { name: 'Team docs', command: 'https://docs.example.com/mcp', transport: 'http', signIn: 'needed', error: 'Team docs needs you to sign in.' }] }));
  replace('phoneStatus', () => phone);
  const phoneChats = [{ id: 'tides', title: 'Tide times for the field guide', updated: 1_766_000_000_000, synced: true },
    { id: 'long', title: 'Every sighting since spring', updated: 1_765_900_000_000, synced: true, tooLong: true },
    ...Array.from({ length: 9 }, (_, index) => ({ id: 'walk-' + index, title: 'Walk ' + (index + 1), updated: 1_765_800_000_000 - index * 86_400_000, synced: false }))];
  replace('phoneChats', () => phoneChats);
  replace('phoneSyncChat', id => { if (id === 'walk-0') throw new Error('Sync at most 50 chats. Turn one off first.'); return phoneChats; });
  replace('phoneCancelPair', () => { delete phone.offer; delete phone.qr; return phone; });
  replace('phoneRevoke', id => { phone.devices = phone.devices.filter(device => device.id !== id); return phone; });
  replace('driveCompanionReady', () => { if (driving[scene]) send('driveView', { app: 'Excel', preview: false, controlId: 1, steps: [], next: '', message: '', ...driving[scene] }, { theme: state.theme, accent: state.accent }); });
  replace('driveCompanionHover', () => undefined);
  replace('drivePresented', () => undefined);
  replace('driveEnable', () => undefined);
  replace('driveApps', apps => apps);
  replace('driveAllowed', remove => scene === 'allowed' && !remove ? [{ app: 'Excel', exe: 'EXCEL.EXE', until: now + 5_400_000 }, { app: 'File Explorer', exe: 'explorer.exe', until: now + 1_800_000 }] : []);
  replace('profiles', () => ({ current: 'main', profiles: [{ id: 'main', name: '' }, { id: '0123456789abcdef', name: 'Museum work' }] }));
  replace('plugins', () => pluginFixtures.list);
  replace('reviewPlugin', () => pluginFixtures.review);
  replace('controls', () => ({ rules: [{ id: 'guide', name: 'ORBIT.md', paths: [] }], hooks: [], digest: '', agents: ['Reviewer'] }));
  replace('gitChanges', () => ({ repository: true, branch: 'field-notes', files: [{ path: 'field-guide.md', state: 'modified' }] }));
  replace('gitDiff', () => change);
  replace('commands', () => [{ name: 'tide-log', description: 'Write a tide log entry', source: 'folder' }]);
  replace('files', () => [{ path: 'docs', kind: 'folder' }, { path: 'docs/field-guide.md', kind: 'file' }]);
  replace('models', connection => connection.id === 'fixture-cloud' ? ['gpt-5-mini', 'gpt-5.4', 'gpt-4.1', 'o3'] : ['gemma-orbit', 'local-coder']);
  replace('codexStatus', () => 'signed-out');
  replace('driveSetup', () => ({ desktop: 'unchecked', model: 'ready', recipient: '127.0.0.1' }));
  replace('driveSpeechLanguages', () => ['en-US']);
  replace('driveTiming', () => undefined);
  replace('driveActions', () => ({ actions: [], instructed: false }));
  replace('driveSteps', () => driven.map(({ op }, index) => ({ width: 1200, height: index === 2 ? 760 : 680, ...(op !== 'scroll' && { point: { x: 180 + index * 190, y: 62 + index * 96 } }),
    boxes: [[0, 0, 1200, 34], ...Array.from({ length: 8 }, (_, tab) => [20 + tab * 88, 44, 76, 30]), ...Array.from({ length: 11 }, (_, tool) => [24 + tool * 104, 90, 88, 60]), ...Array.from({ length: 14 }, (_, row) => [24, 180 + row * 34, 1140, 28])] })));
  replace('copy', () => undefined);
  replace('theme', theme => { state.theme = theme; });
  replace('accent', accent => { state.accent = accent; });
  replace('sidebarCollapsed', value => { state.sidebarCollapsed = value; });
  replace('stop', () => release?.());
  replace('changeQueue', (id, change, value) => { const chat = thread(id); changeQueue(chat, change, value); return { queued: chat.queued, queueHeld: chat.queueHeld }; });
  replace('dismissWhatsNew', () => undefined);
  replace('dismissSetup', () => undefined);
  replace('proposeSave', () => ({ id: 'save-1', path: 'D:\\Exports\\total.py' }));
  replace('decideSave', () => undefined);
  replace('remember', text => ({ ...state, memory: [{ id: 'm', text, created: now }] }));
  replace('rename', (id, title) => Object.assign(thread(id), { title }));
  replace('fleetEnvironment', () => ({ setup: ['npm.cmd ci'], variables: { API_PORT: '{port+1}', DATA_DIR: '{data}' }, services: ['npm.cmd run dev'] }));
  replace('fleetLeadReview', applyReview);
  replace('fleetLeadUndoReview', () => ({ id: 'undo-1', branch: 'main', from: commit('b'), to: commit('e'), files: [{ change, path: change.path }], later: ['docs/notes.md'], expires: Date.now() + 300_000 }));
  replace('fleetLeadIssues', () => ({ repo: 'museum/receipts', issues: [{ number: 12, title: 'Totals are wrong' }, { number: 9, title: 'Add a tide column' }] }));
  replace('fleetLeadIssue', () => ({ repo: 'museum/receipts', number: 12, title: 'Totals are wrong', goal: 'Resolve issue #12: Totals are wrong. The total skips the last row.', cut: true }));
  replace('fleetLeadPullReview', () => ({ id: 'pull-1', repo: 'museum/receipts', fork: 'curator/receipts', visibility: 'public', base: 'main', branch: 'orbit/lead-run1', commit: commit('b'), commits: 3,
    files: [{ change, path: change.path }], earlier: ['docs/old-notes.md'], secrets: ['docs/.env'], own: [{ commit: commit('c'), subject: 'Try a setting' }], authors: ['Museum <museum@example.com>'],
    title: 'Totals are wrong', body: 'Closes #12', tested: 'needed', expires: Date.now() + 300_000 }));
  replace('fleetLeadRaceEntries', () => [1, 2].map(task => ({ task, files: [{ path: change.path, change }] })));
  replace('fleetLeadClosing', () => ({ run: 'run-1', branch: 'orbit/lead-run1', copies: [{ task: 2, name: 'Cover the new column', state: 'failed', root: 'D:\\Orbit\\copies\\2', files: ['test/columns.test.ts'] }] }));
  replace('fleetPickWorkspace', purpose => purpose === 'lead-more' ? 'D:\\Projects\\kiosk' : 'D:\\Projects\\receipts');
  replace('testConnection', connection => {
    if (scene === 'setup-error') throw new Error('Nothing is listening at this address.');
    return 'Hello from ' + connection.model + '.';
  });
  replace('compareMessage', (id, original) => {
    const chat = structuredClone(thread(id));
    add(chat, chat.nodes[original].parentId, { id: 'candidate', role: 'assistant', status: 'done', model: 'local-coder', text: 'Check the tide table and arrive an hour before low tide.' });
    return { thread: { ...chat, active: thread(id).active, messages: thread(id).messages }, candidateId: 'candidate' };
  });
  // The reply waits in the middle until the check calls finishReply, so its streaming state can be read.
  replace('send', async (id, text) => {
    const chat = thread(id), messageId = 'streamed';
    if (scene === 'send-error') throw new Error('Orbit could not save the reply.');
    if (scene === 'retry') send('stream', { threadId: id, messageId, watch: { restarts: 2, retryAt: Date.now() + 9e4 } });
    if (scene === 'quiet' || scene === 'retry') await new Promise(done => { release = done; });
    if (scene === 'step') {
      const step = { name: 'run_command', params: { command: 'npm test -- --reporter dot' }, count: 1 };
      send('stream', { threadId: id, messageId, step });
      await new Promise(done => { release = done; });
      send('stream', { threadId: id, messageId, step: { ...step, ended: Date.now() } });
    }
    const failure = await new Promise(done => {
      release = done;
      setTimeout(() => send('stream', { threadId: id, messageId, delta: 'Visit around **low tide**. Bring a notebook and ' }), 60);
    });
    release = undefined;
    add(chat, chat.messages.at(-1)?.id ?? null, { id: 'asked', role: 'user', text, status: 'done' });
    add(chat, 'asked', { id: messageId, role: 'assistant', text: 'Visit around **low tide**. Bring a notebook and a tide table.', status: 'done', model: 'Gemma 4', ...failure });
    return chat;
  });
  replace('create', mode => {
    const chat = { id: 'new-chat', title: 'New chat', updated: Date.now(), mode, messages: [], steps: [], nodes: {}, children: {}, active: {} };
    state.threads = [chat, ...state.threads.filter(item => item.id !== chat.id)];
    return chat;
  });

  /** Loads the sample data for one screen. The driver then reloads the page. */
  app.flowProbe.scene = (name, route, theme) => {
    release?.();
    finished = false;
    scene = name;
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, fixtureData(theme, route), { whatsNew: { available: true, show: false } });
    state.prompts = [{ title: 'Weekly review', text: 'Summarize my notes from this week.' }];
    state.personas = [{ name: 'Editor', prompt: 'Edit for clarity.' }];
    if (route === 'settings') Object.assign(state, { driveAppNotes: [{ program: 'notepad', note: 'Use Save as.' }], driveDrafts: [{ name: 'Tidy notes', goal: 'Sort the notes by date.' }],
      quickAsk: { enabled: true, key: 'Alt+Shift+Space', snip: true }, continuity: { autoContinue: true, stallSeconds: 60 } });
    if (name === 'first-run') Object.assign(state, { threads: [], projects: [], connections: [], activeConnection: undefined });
    if (name === 'history-notice') state.historyNotice = { message: '1 saved chat couldn’t be read. The rest are here.', canShowFile: true };
    if (name === 'read-only') Object.assign(state.threads[0], { workspace: 'D:\\Projects\\guide', workspaceId: 'fixture' });
    if (route === 'command' && (name === 'allowed' || name === 'edit-offer')) Object.assign(state.threads[0].steps[0], { params: { command: 'npm test' }, risks: [], standing: true },
      name === 'edit-offer' && { status: 'approved', decision: 'project' });
    if (replies[name]) {
      const chat = state.threads.find(item => item.id === 'fixture-chat'), message = chat.messages.at(-1);
      Object.assign(message, { thinking: undefined }, replies[name]);
      chat.nodes[message.id] = { ...chat.nodes[message.id], ...message };
      if (name === 'unread-images') {
        const asked = chat.messages.at(-2);
        asked.attachments = [{ id: 'c'.repeat(32), kind: 'image', name: 'Garden.png', size: 90, mime: 'image/png', width: 1, height: 1 }];
        chat.nodes[asked.id] = { ...chat.nodes[asked.id], ...asked };
      }
    }
    if (name === 'stopped-task') {
      const task = state.threads.find(item => item.steps?.some(step => step.status === 'pending'));
      task.steps = task.steps.filter(step => step.status !== 'pending');
      add(task, task.messages.at(-1).id, { id: 'stopped-task', role: 'assistant', text: '', status: 'cancelled' });
    }
    if (name.startsWith('rewind')) {
      const step = state.threads.flatMap(item => item.steps ?? []).find(item => item.status === 'pending');
      Object.assign(step, { status: 'approved', checkpoint: true, turn: 'task-user', output: 'Edited field-guide.md' });
    }
    if (name.startsWith('long-task')) {
      const task = state.threads.find(item => item.steps?.some(step => step.status === 'pending')), log = Array.from({ length: 51 }, (_, line) => 'ok ' + (line + 1) + ' guide page ' + (line + 1)).join('\n');
      const pages = Array.from({ length: 30 }, (_, line) => 'Page ' + (line + 1) + ' lists the birds seen from path ' + (line + 1) + '.\n').join('');
      const work = [['read_file', { path: 'field-guide.md' }, '# Field guide'], ['read_file', { path: 'tides.md' }, '# Tides'], ['list_files', { path: 'photos' }, 'heron.jpg'], ['search_files', { pattern: 'low tide' }, 'tides.md:4'],
        ['run_command', { command: 'npm test' }, 'Command completed. Exit code 1.\n' + log, { exitCode: 1, commandState: 'completed', shell: true, ms: 4200 }], ['run_command', { command: 'npm run lint' }, 'Command completed. Exit code 0.\n(No output)', { exitCode: 0, commandState: 'completed', shell: true, ms: 640 }],
        ['edit_file', { path: 'tides.md' }, 'Updated tides.md.', { checkpoint: true, changes: [{ path: 'tides.md', before: '# Tides\n\nLow at 6:10.\n', after: '# Tides\n\nLow at 6:40.\nHigh at 12:55.\n' }] }],
        ['edit_file', { path: 'field-guide.md' }, 'Updated field-guide.md.', { checkpoint: true, changes: [{ path: 'field-guide.md', before: pages, after: pages.replace('Page 3 ', 'Page 3, corrected ').replace('Page 24 lists', 'Page 24 now lists') }] }]];
      task.steps = [];
      for (const [index, [tool, params, output, more]] of work.entries()) {
        task.steps.push({ id: 'work-' + index, callId: 'call-' + index, name: tool, params, status: 'approved', output, turn: 'task-user', ...more });
        add(task, task.messages.at(-1).id, { id: 'result-' + index, role: 'tool', toolId: 'call-' + index, text: output });
      }
      add(task, task.messages.at(-1).id, { id: 'work-done', role: 'assistant', text: 'I corrected the tide times. One page still fails its check.', status: name === 'long-task' ? 'done' : 'cancelled' });
    }
    if (name === 'drive-log') {
      const task = state.threads.find(item => item.steps?.some(step => step.status === 'pending'));
      const output = 'Drive stopped. Check the window behind Orbit and the model. Done before that: Data · click 9; Sort · click 14; Type in control 30; down.';
      task.steps = [{ id: 'drive-1', callId: 'drive-1', name: 'drive_app', params: { goal: 'Sort the visitors by date', preview: 'no' }, status: 'approved', output, turn: 'task-user', actions: driven, instructed: true }];
      add(task, task.messages.at(-1).id, { id: 'drive-result', role: 'tool', toolId: 'drive-1', text: output });
    }
    if (name === 'same-error') {
      const task = state.threads.find(item => item.steps?.some(step => step.status === 'pending'));
      const edit = (path, output, status) => ['edit_file', { path }, output, { status }], check = ['run_command', { command: 'npm test' }, 'Command completed. Exit code 1.\ntides.md: the link to the harbour page is broken', { exitCode: 1, commandState: 'completed', shell: true, ms: 2100 }];
      task.steps = [];
      for (const [index, [tool, params, output, more]] of [edit('tides.md', 'The text to replace was not found.', 'failed'), edit('tides.md', 'Updated tides.md.', 'approved'), check, check, check].entries()) {
        task.steps.push({ id: 'again-' + index, callId: 'again-' + index, name: tool, params, status: 'approved', output, turn: 'task-user', ...more });
        add(task, task.messages.at(-1).id, { id: 'again-result-' + index, role: 'tool', toolId: 'again-' + index, text: output });
      }
    }
    if (name === 'phone-work') {
      const chat = state.threads.find(item => item.id === 'fixture-chat');
      add(chat, chat.messages.at(-1).id, { id: 'phone-asked', role: 'user', text: 'Now the same for last week.', status: 'done' });
      Object.assign(chat, { queued: ['Check the links as well.', 'Is there a cafe?'], queuedByPhone: ['Check the links as well.'] });
    }
    if (name === 'held') Object.assign(state.threads.find(item => item.id === 'fixture-chat'), { queued: ['And how long does it take?', 'Is there a cafe?'], queueHeld: 'And how long does it take?' });
    if (name.startsWith('goal')) {
      const task = state.threads.find(item => item.steps?.some(step => step.status === 'pending'));
      task.goal = { text: 'Add the tide times to the field guide and check every link in it', ms: 725_000 };
      if (name === 'goal-held') { task.steps = task.steps.filter(step => step.status !== 'pending'); add(task, task.messages.at(-1).id, { id: 'held', role: 'assistant', text: 'The first two pages are done.', status: 'cancelled' }); }
    }
    if (name === 'chosen-models') {
      state.connections.push({ id: 'fixture-cloud', kind: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-5-mini' });
      const chat = state.threads.find(item => item.id === 'fixture-chat');
      Object.assign(chat, { connectionId: 'fixture-cloud', model: 'gpt-5-mini', options: { effort: { [JSON.stringify(['fixture-cloud', 'gpt-5-mini'])]: 'low' } } });
    }
    state.showThinking = name === 'thinking';
    if (name === 'small-context') state.threads.find(item => item.id === 'fixture-chat').usedTokens = 8300;
    if (name === 'nearly-full') { state.connections.find(item => item.id === 'fixture-lm').contextTokens = 200_000; state.threads.find(item => item.id === 'fixture-chat').usedTokens = 184_300; }
    if (name === 'budget') markBudgetReached(state.threads[0].messages.at(-1), state.threads[0], state.connections[0]);
    for (const key of Object.keys(phone)) delete phone[key];
    Object.assign(phone, { available: true, enabled: true, listening: true, hosts: ['127.0.0.1'], port: 19881, folders: [], devices: [] });
    if (name === 'phone-paired') Object.assign(phone, { fleetAccess: true, chatSync: true, models: true, folders: [{ id: 'guide', name: 'Field guide', path: 'D:\\Projects\\guide' }],
      devices: [{ id: 'museum', name: 'Museum phone', fingerprint: '42F0 78C5', added: 1, connected: true }] });
  };
  app.flowProbe.finishReply = () => release?.();
  app.flowProbe.failReply = () => release?.(replies.error);
  app.flowProbe.finishTask = () => { finished = true; };
  app.flowProbe.taskAnswers = () => answers;
};
