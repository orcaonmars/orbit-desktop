import { notRun, openCalls } from './tool-calls';
import { savedNeverRun } from '../never-run';
import { readBookmark } from './reply-journal';
import { mayBeBilled } from './provider';
import { maxRelayTargets, relayLogKept, relayReasonNames, relayRoute, type RelaySwitch } from '../relay';
import { spentAtStart } from './relay-spend';
import { editCounts, editFolders } from '../access';
import { folderTrusts, trustedBefore } from './folder-trust';
import { fontsFor, optionsFor } from '../preferences';
import { randomUUID } from 'node:crypto';
import type { HistoryProblem } from '../history-notice';
import { quickDefault, quickOptions } from '../quick-ask';
import { continuityOptions } from './continuity';
import { driveApps } from './drive/apps';
import { liveGrants } from './drive/consent';
import { savedActions } from './drive/log';
import { launcherOptions } from './drive/launcher';
import { savedAppNotes } from './drive/notes';
import { savedDrafts } from './drive/drafts';
import { defaultContinuity, maxQueued } from '../shared';
import { savedSettingsAgent } from '../settings-agent';
import { artifactEdits } from '../artifact-edits';
import { validTodos } from '../todos';
import { validGoal } from '../goal';
import { allowedTools } from './mcp/allowed';
import { validSummary } from './compaction';
import { accentNames, defaultAccent, presets, noticeSounds, projectColors, readingFontNames, themeNames, zoomLevels,
  type AppData, type Attachment, type Message, type Thread } from '../shared';
import { activePath, addChild, allTurns, treeOf } from '../tree';

export const defaultData = (): AppData => ({
  theme: 'dark', accent: defaultAccent, readingFont: 'sans', sidebarCollapsed: false, connections: [], threads: [], prompts: [], personas: [],
  quickAsk: quickDefault, projects: [], memory: [], useMemory: false, personal: { name: '', about: '', reply: '' }, firstRun: true, fonts: {},
});

export type DecodedHistory = { data: AppData; problem?: HistoryProblem; hadSavedData: boolean };
type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const id = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const textFields = (value: RecordValue, keys: string[]) => keys.every(key => typeof value[key] === 'string');
const optionalText = (value: RecordValue, keys: string[]) => keys.every(key => value[key] === undefined || typeof value[key] === 'string');
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

function attachment(value: unknown): value is Attachment {
  return object(value) && id(value.id)
    && typeof value.kind === 'string' && ['image', 'pdf', 'docx', 'text'].includes(value.kind)
    && textFields(value, ['name', 'mime']) && number(value.size)
    && ['width', 'height', 'pages', 'chars'].every(key => value[key] === undefined || number(value[key]));
}
const files = (value: unknown): value is Attachment[] => Array.isArray(value) && value.every(attachment);

function message(value: unknown): value is Message {
  return object(value) && id(value.id) && typeof value.text === 'string'
    && typeof value.role === 'string' && ['user', 'assistant', 'tool'].includes(value.role) && optionalText(value, ['thinking', 'model', 'error', 'toolId'])
    && (value.attachments === undefined || files(value.attachments))
    && (value.toolCalls === undefined || (Array.isArray(value.toolCalls) && value.toolCalls.every(call =>
      object(call) && textFields(call, ['id', 'name', 'arguments']))));
}

function validTree(value: RecordValue) {
  if (value.nodes === undefined && value.children === undefined && value.active === undefined) return true;
  const { nodes, children, active } = value;
  if (!object(nodes) || !object(children) || !object(active)) return false;
  const indexed = new Set<string>();
  for (const [parent, branch] of Object.entries(children)) {
    // A parent with no active child is where a chat was rewound; the path ends there.
    if ((!Object.hasOwn(nodes, parent) && parent !== '') || !Array.isArray(branch)) return false;
    for (const child of branch) {
      if (!id(child) || indexed.has(child) || !Object.hasOwn(nodes, child)) return false;
      const node = nodes[child];
      if (!object(node) || node.parentId !== (parent || null)) return false;
      indexed.add(child);
    }
  }
  if (indexed.size !== Object.keys(nodes).length) return false;
  if (!Object.entries(active).every(([parent, child]) => id(child) && Array.isArray(children[parent]) && children[parent].includes(child))) return false;
  // Every node must belong to a tree rooted in the chat. Detached cycles would otherwise silently hide messages.
  const reachable = new Set<string>();
  const stack = [...(Array.isArray(children['']) ? children[''] : [])];
  while (stack.length) {
    const key: string = stack.pop();
    if (reachable.has(key)) return false;
    reachable.add(key);
    const items = children[key];
    if (Array.isArray(items)) for (const item of items) stack.push(item);
  }
  return reachable.size === indexed.size && Object.entries(nodes).every(([key, node]) => message(node) && node.id === key);
}

function validStep(value: unknown) {
  return object(value) && id(value.id) && typeof value.name === 'string' && typeof value.status === 'string'
    && object(value.params) && Object.values(value.params).every(param => typeof param === 'string' || number(param))
    && optionalText(value, ['callId', 'output', 'turn'])
    && (value.changes === undefined || (Array.isArray(value.changes) && value.changes.every(change =>
      object(change) && typeof change.path === 'string'
      && (change.before === null || typeof change.before === 'string') && (change.after === null || typeof change.after === 'string'))));
}

function recoverThread(value: unknown, connections: AppData['connections']): Thread {
  if (!object(value) || !id(value.id) || typeof value.title !== 'string' || !number(value.updated)
    || (typeof value.mode !== 'string' || !['chat', 'plan', 'act'].includes(value.mode)) || !Array.isArray(value.messages) || !value.messages.every(message)
    || new Set(value.messages.map(turn => turn.id)).size !== value.messages.length
    || !optionalText(value, ['projectId', 'persona', 'connectionId', 'model', 'workspace', 'workspaceId', 'instructions', 'systemPrompt', 'plan'])
    || !['pinned', 'archived', 'temporary', 'finished'].every(key => value[key] === undefined || typeof value[key] === 'boolean')
    || (value.steps !== undefined && (!Array.isArray(value.steps) || !value.steps.every(validStep))) || !validTree(value)) {
    throw new Error('Invalid saved chat.');
  }
  const thread = value as unknown as Thread;
  if (thread.options) thread.options = optionsFor(thread.options);
  // A malformed optional artifact copy never makes the entire conversation unreadable.
  if (thread.artifactEdits !== undefined) {
    const validated = artifactEdits(thread.artifactEdits);
    if (validated) thread.artifactEdits = validated;
    else delete thread.artifactEdits;
  }
  // A bad start time never costs the chat; the time is simply not shown.
  if (thread.created !== undefined && !(number(thread.created) && thread.created > 0 && thread.created <= thread.updated)) delete thread.created;
  if (thread.todos !== undefined && !validTodos(thread.todos)) delete thread.todos;
  if (thread.goal !== undefined && !validGoal(thread.goal)) delete thread.goal;
  // It belongs to a step that waits, and none does after a restart.
  delete thread.workedMs;
  if (thread.summary !== undefined && !validSummary(thread.summary)) delete thread.summary;
  if (thread.queued !== undefined && !(Array.isArray(thread.queued) && thread.queued.length > 0 && thread.queued.length <= maxQueued
    && thread.queued.every(item => typeof item === 'string' && item.trim() !== '' && item.length <= 64_000))) delete thread.queued;
  if (thread.queueHeld !== undefined && !thread.queued?.includes(thread.queueHeld)) delete thread.queueHeld;
  if (thread.queuedByPhone !== undefined && !(Array.isArray(thread.queuedByPhone) && thread.queuedByPhone.length > 0
    && thread.queuedByPhone.every(item => thread.queued?.includes(item)))) delete thread.queuedByPhone;
  if (thread.heldFollowUp !== undefined && !(typeof thread.heldFollowUp === 'string' && thread.heldFollowUp.trim())) delete thread.heldFollowUp;
  let tree = treeOf(thread);
  thread.messages = activePath(tree);
  for (const step of thread.steps ?? []) {
    if (step.instructed !== undefined && step.instructed !== true) delete step.instructed;
    if (step.actions !== undefined) {
      const actions = savedActions(step.actions);
      if (actions) step.actions = actions; else delete step.actions;
    }
    if (step.status !== 'running' && step.status !== 'pending') continue;
    step.status = 'interrupted';
    step.output = 'Interrupted when Pagoda closed. Request a fresh review to continue.';
    if (step.callId && !thread.messages.some(turn => turn.toolId === step.callId)) {
      tree = addChild(tree, thread.messages.at(-1)?.id ?? null,
        { id: randomUUID(), role: 'tool', toolId: step.callId, text: step.output, status: 'done' });
      thread.messages = activePath(tree);
    }
  }
  // The same reply may have asked for more that had not run yet.
  for (const { id } of openCalls(thread.messages)?.calls ?? []) {
    tree = addChild(tree, thread.messages.at(-1)!.id, { id: randomUUID(), role: 'tool', toolId: id, text: notRun.stopped, status: 'done' });
    thread.messages = activePath(tree);
  }
  Object.assign(thread, tree);
  const entry = readBookmark(thread);
  if (entry) thread.resume = entry;
  else delete thread.resume;
  for (const turn of allTurns(thread)) {
    if (!message(turn)) throw new Error('Invalid saved message.');
    if (turn.relay !== undefined && (turn.role !== 'assistant' || !Array.isArray(turn.relay) || turn.relay.length >= maxRelayTargets ||
        !turn.relay.every(item => object(item) && (item.cache === undefined || item.cache === true) &&
          (item.auto === undefined || relayReasonNames.includes(item.auto)) && [item.from, item.to, item.host, item.model].every(value =>
          typeof value === 'string' && value.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(value)) &&
          [item.carried, item.full].every(value => Number.isSafeInteger(value) && value > 0)))) delete turn.relay;
    if (turn.status === 'streaming' && turn.id !== entry?.messageId) {
      turn.status = 'cancelled';
      // Pagoda closed without a goodbye. A hosted service may still have counted this request.
      const connection = connections.find(item => item.id === thread.connectionId);
      if (turn.picture) turn.usage ??= { costUnknown: true };
      else if (connection && mayBeBilled({ ...connection, model: turn.model ?? connection.model }, undefined)) turn.usage ??= { costUnknown: true };
    }
  }
  return thread;
}

export function decodeHistory(raw: string): DecodedHistory {
  const unreadable = (): DecodedHistory => ({
    data: defaultData(), problem: { unreadable: true, skippedChats: 0, settingsReset: false }, hadSavedData: false,
  });
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return unreadable(); }
  if (!object(parsed) || (Object.hasOwn(parsed, 'threads') && !Array.isArray(parsed.threads))) return unreadable();

  const defaults = defaultData();
  const data = { ...defaults, ...parsed } as AppData;
  const problem: HistoryProblem = { skippedChats: 0, settingsReset: false };
  function list(key: string, valid: (item: RecordValue) => boolean) {
    if (!Object.hasOwn(parsed as RecordValue, key)) return [];
    const value = (parsed as RecordValue)[key];
    if (!Array.isArray(value)) { problem.settingsReset = true; return []; }
    const retained = value.filter(item => object(item) && valid(item));
    if (retained.length !== value.length) problem.settingsReset = true;
    return retained;
  }
  data.connections = list('connections', item => id(item.id) && !/^(?:phone-identity$|fleet-)/i.test(item.id)
    && typeof item.kind === 'string' && Object.hasOwn(presets, item.kind)
    && textFields(item, ['name', 'url', 'model']) && optionalText(item, ['keyMask'])) as AppData['connections'];
  for (const connection of data.connections) {
    if (connection.kind === 'codex') {
      delete connection.keyMask;
      connection.url = presets.codex.url;
      connection.toolProtocol = 'native';
    }
  }
  if (data.relay !== undefined) {
    const route = relayRoute(data.relay, data.connections);
    if (route) data.relay = route;
    else { delete data.relay; problem.settingsReset = true; }
  }
  if (Object.hasOwn(parsed, 'relayLog')) data.relayLog = Array.isArray(parsed.relayLog) ? parsed.relayLog.filter((item): item is RelaySwitch => object(item) &&
    number(item.at) && relayReasonNames.includes(item.reason as RelaySwitch['reason']) &&
    [item.from, item.to, item.model].every(value => typeof value === 'string' && value.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(value))).slice(0, relayLogKept) : [];
  if (Object.hasOwn(parsed, 'relaySpent')) data.relaySpent = spentAtStart(parsed.relaySpent);
  // Prompt titles and persona names are their stable identities in every released desktop schema.
  data.prompts = list('prompts', item => id(item.title) && typeof item.text === 'string') as AppData['prompts'];
  data.personas = list('personas', item => id(item.name) && textFields(item, ['instructions', 'tagline', 'greeting'])
    && Array.isArray(item.starters) && item.starters.every(starter => object(starter) && textFields(starter, ['title', 'hint', 'prompt', 'icon']))) as AppData['personas'];
  data.projects = list('projects', item => id(item.id) && textFields(item, ['name', 'instructions'])
    && projectColors.includes(item.color as typeof projectColors[number]) && files(item.files)) as AppData['projects'];
  data.memory = list('memory', item => id(item.id) && typeof item.text === 'string' && number(item.created)) as AppData['memory'];
  data.threads = [];
  const ids = new Set<string>();
  for (const value of Array.isArray(parsed.threads) ? parsed.threads : []) {
    try {
      const thread = recoverThread(value, data.connections);
      if (thread.temporary) continue;
      if (ids.has(thread.id)) throw new Error('Duplicate saved chat.');
      ids.add(thread.id);
      data.threads.push(thread);
    } catch { problem.skippedChats++; }
  }
  if (typeof data.theme !== 'string' || !Object.hasOwn(themeNames, data.theme)) data.theme = defaults.theme;
  if (typeof data.accent !== 'string' || !Object.hasOwn(accentNames, data.accent)) data.accent = defaults.accent;
  if (typeof data.readingFont !== 'string' || !Object.hasOwn(readingFontNames, data.readingFont)) data.readingFont = defaults.readingFont;
  data.fonts = fontsFor(parsed.fonts);

  const personal = parsed.personal;
  if (Object.hasOwn(parsed, 'personal') && (!object(personal) || !textFields(personal, ['name', 'about', 'reply']))) {
    data.personal = defaults.personal;
    problem.settingsReset = true;
  }
  const continuity = continuityOptions(parsed.continuity);
  if (Object.hasOwn(parsed, 'continuity') && !continuity) problem.settingsReset = true;
  data.continuity = continuity ?? defaultContinuity;
  if (Object.hasOwn(parsed, 'driveApps')) data.driveApps = driveApps(parsed.driveApps);
  if (Object.hasOwn(parsed, 'driveGrants')) data.driveGrants = liveGrants(parsed.driveGrants);
  if (Object.hasOwn(parsed, 'driveLauncher')) data.driveLauncher = launcherOptions(parsed.driveLauncher);
  if (Object.hasOwn(parsed, 'driveAppNotes')) data.driveAppNotes = savedAppNotes(parsed.driveAppNotes);
  if (Object.hasOwn(parsed, 'driveDrafts')) data.driveDrafts = savedDrafts(parsed.driveDrafts);
  if (parsed.externalPolicy) data.externalPolicy = optionsFor({ policy: parsed.externalPolicy }).policy;
  if (parsed.externalAllowed) data.externalAllowed = allowedTools(parsed.externalAllowed);
  if (Object.hasOwn(parsed, 'editFolders')) data.editFolders = editFolders(parsed.editFolders);
  if (Object.hasOwn(parsed, 'editCounts')) data.editCounts = editCounts(parsed.editCounts);
  data.folderTrust = Object.hasOwn(parsed, 'folderTrust') ? folderTrusts(parsed.folderTrust) : trustedBefore(data.threads);
  if (Object.hasOwn(parsed, 'neverRun')) {
    const saved = savedNeverRun(parsed.neverRun);
    data.neverRun = saved.rules;
    if (saved.damaged) problem.settingsReset = true;
  }
  if (Object.hasOwn(parsed, 'settingsAgent')) data.settingsAgent = savedSettingsAgent(parsed.settingsAgent);
  const quick = quickOptions(parsed.quickAsk);
  if (Object.hasOwn(parsed, 'quickAsk') && !quick) problem.settingsReset = true;
  data.quickAsk = quick ?? quickDefault;
  for (const flag of ['sidebarCollapsed', 'firstRun', 'useMemory', 'approveReads', 'browsePages', 'driveTasks', 'spellcheck', 'vimKeys', 'hideFollowUps', 'showThinking', 'reduceMotion', 'checkUpdates'] as const) {
    if (Object.hasOwn(parsed, flag) && typeof parsed[flag] !== 'boolean') {
      data[flag] = defaults[flag] ?? false;
      problem.settingsReset = true;
    }
  }
  for (const key of ['activePersona', 'activeConnection', 'lastSeenVersion'] as const) {
    if (Object.hasOwn(parsed, key) && typeof parsed[key] !== 'string') {
      delete data[key];
      problem.settingsReset = true;
    }
  }
  if (Object.hasOwn(parsed, 'zoom') && !zoomLevels.includes(data.zoom as typeof zoomLevels[number])) {
    delete data.zoom;
    problem.settingsReset = true;
  }
  if (Object.hasOwn(parsed, 'noticeSound') && !noticeSounds.includes(data.noticeSound!)) {
    delete data.noticeSound;
    problem.settingsReset = true;
  }
  if (Object.hasOwn(parsed, 'sidebarWidth') && (!Number.isInteger(data.sidebarWidth) || data.sidebarWidth! < 220 || data.sidebarWidth! > 420)) {
    delete data.sidebarWidth;
    problem.settingsReset = true;
  }
  if (Object.hasOwn(parsed, 'canvasWidth') && !number(data.canvasWidth)) {
    delete data.canvasWidth;
    problem.settingsReset = true;
  }
  // Transient notices are never part of the saved profile.
  delete data.quickAskNotice;
  delete data.historyNotice;
  const hadSavedData = [data.threads, data.connections, data.prompts, data.personas, data.projects, data.memory].some(items => items?.length);
  return { data, ...(problem.settingsReset || problem.skippedChats ? { problem } : {}), hadSavedData };
}
