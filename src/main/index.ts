import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, protocol, session, shell, type IpcMainInvokeEvent } from 'electron';
import { QuickRegistration, quickConflict, quickDefault, quickOptions, quickThread } from '../quick-ask';
import { QuickWindow } from './quick-window';
import { checkKeyboard, checkNarrowApproval, largeChat, measureLargeChat, namedButtons, waitFor } from './polish-fixture';
import { verifyJumpToLatest } from './scroll-fixture';
import { verifyDraftRetention } from './draft-fixture';
import { verifyD2Canvas, verifyD2Sidebar, verifyD2Work, verifyD2Search } from './d2-fixture';
import type { StreamEvent } from '../shared';
import { Dictation } from './dictation';
import { randomUUID } from 'node:crypto';
import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve, relative, extname, isAbsolute } from 'node:path';
import { historyNotice } from '../history-notice';
import { whatsNewDecision } from '../whats-new';
import { defaultData, maskKey, Storage, type HistoryStartup } from './storage';
import { chatFileName, chatMarkdown, chatJson } from '../chat-export';
import { updateArtifactEdits } from '../artifact-edits';
import { systemPrompt } from './system-prompt';
import { CanvasPreviews } from './canvas-preview';
import { attachmentFixtures, captureScreens, fixtureData, fixtureFetch, prepareCapture, verifyComparison, type FixtureScreen } from './fixtures';
import { addComparedReply, comparisonParent, keepComparedReply } from '../comparison';
import { activePath, addChild, allTurns, fromLinear, switchSibling, treeOf } from '../tree';
import { AttachmentStore, attachmentImageUrl, cleanTemporaryUploads, uploadImageDimensions } from './attachments';
import { checkUploadBudget } from './attachment-turns';
import { DesktopDiagnostics, type DiagnosticEvent } from './diagnostics';
import { listModels, probeLocalModels, providerUrl, sendSetupTest, streamChat } from './provider';
import { agentInstructions, parseTool, toolDefinitions, toolNames } from './tools';
import { isSecret, Workspace } from './workspace';
import { applyChanges, prepareRestore, previewWrite } from './journal';
import { reviewCommand, runApprovedCommand } from './command';
import { outputForModel, reviewShellCommand, runShellCommand } from './shell';
import { customCommands, projectNotes } from './commands';
import { mentionedPaths } from '../composer';
import { activeSummary, compactionCut, contextTurns, estimateContext, shouldCompact, summaryInstructions, summaryTurnId, transcriptForSummary } from './compaction';
import { parseTodos, todoProgress } from '../todos';
import type { PhoneStatus } from '../shared';
import { decodeChatBackup, encodeChatCode, decodePersona, decodePrompts, encodePersona, encodePrompts, mergeChats, phoneHealth, validatePrompt } from './phone';
import { DeskBridge, type BridgeStatus } from './bridge/server';
import { PhoneHost } from './bridge/host';
import { loadBridgeConfig, loadIdentity, qrPath, saveBridgeConfig } from './bridge/store';
import { hostname } from 'node:os';
import { accentNames, numberedPlan, presets, readingFontNames, projectColors, themeNames, zoomLevels, type Project, type ProjectColor, type Accent, type ReadingFont, type AppData, type ChatTree, type Connection, type Message, type ProviderKind, type Reply, type Theme, type Thread, type ToolStep, type Zoom } from '../shared';

const milestone = 5;

const origin = 'orbit://app';
const fixtureMode = !app.isPackaged && process.argv.includes('--orbit-screenshots');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-logging');
app.commandLine.removeSwitch('remote-debugging-port');
app.commandLine.removeSwitch('remote-debugging-pipe');
const overrideProfile = app.commandLine.getSwitchValue('user-data-dir');
const isolatedProfile = Boolean(overrideProfile && isAbsolute(overrideProfile));
const captureScale = fixtureMode && process.argv.includes('--orbit-capture-hires') ? 2 : 1;
const historyFixture = fixtureMode && process.argv.includes('--orbit-history-fixture');
const upgradeFixture = fixtureMode && process.argv.includes('--orbit-upgrade-fixture');
if (isolatedProfile) app.setPath('userData', overrideProfile);
if (fixtureMode) {
  app.disableHardwareAcceleration();
  if (!isolatedProfile) app.setPath('userData', resolve(app.getAppPath(), '.cache', 'fixture-user-data-0.2'));
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}
protocol.registerSchemesAsPrivileged([
  { scheme: 'orbit', privileges: { standard: true, secure: true } },
  { scheme: 'orbit-file', privileges: { standard: true, secure: true } },
  { scheme: 'orbit-preview', privileges: { standard: true, secure: true } },
]);
app.enableSandbox();

let window: BrowserWindow | undefined;
let diagnostics: DesktopDiagnostics | undefined;
let storage: Storage;
let uploads: AttachmentStore;
let closingUploads = false;
let state: AppData;
let openedHistory: HistoryStartup | undefined;
let whatsNewPending = false;
const quickWindow = new QuickWindow();
const quickHotkey = new QuickRegistration(
  (key, action) => globalShortcut.register(key, action), key => globalShortcut.unregister(key),
  () => {
    if (!state.quickAsk?.enabled || !window || window.isDestroyed()) return;
    void quickWindow.show(origin, fixtureMode).catch(() => undefined);
  });
let quickNotice: string | undefined;
let quickActive: string | undefined;
let quickLast: string | undefined;
const dictation = new Dictation();
let dictationSession: number | undefined;
const streams = new Map<string, AbortController>();
const commands = new Map<string, AbortController>();
const sending = new Set<string>();
const uploadJobs = new Set<Promise<unknown>>();
const projectJobs = new Set<string>();
const canvasPreviews = new CanvasPreviews();
let temporaryClosing: Promise<void> | undefined;
const saveProposals = new Map<string, { path: string; text: string | Uint8Array }>();
let saveWindow: NodeJS.Timeout | undefined;
let savedBounds = { width: 1280, height: 800 };
let bridge: DeskBridge | undefined;
let phoneHost: PhoneHost | undefined;
/** Tasks whose current work the phone started, so the desktop window is told when they change. */
const phoneDriven = new Set<string>();

function emitStream(event: StreamEvent) {
  window?.webContents.send('orbit:stream', event);
  phoneHost?.stream(event);
}
function emitCommand(threadId: string, delta: string) {
  window?.webContents.send('orbit:command', { threadId, delta });
  phoneHost?.output(threadId, delta);
}
function taskChanged(thread: Thread) {
  try { phoneHost?.changed(thread); } catch { /* A phone update never stops the task. */ }
  if (phoneDriven.has(thread.id)) window?.webContents.send('orbit:thread', thread);
}
function stopTask(id: string) {
  streams.get(id)?.abort();
  commands.get(id)?.abort();
}

function expectText(value: unknown, limit: number, blank = false): string {
  if (typeof value !== 'string' || value.length > limit || (!blank && !value.trim())) throw new Error('Invalid input.');
  return value;
}

function findThread(id: unknown): Thread {
  const thread = state.threads.find(item => item.id === expectText(id, 128));
  if (!thread) throw new Error('This chat is no longer available.');
  return thread;
}

function validateConnection(value: unknown): Connection {
  if (!value || typeof value !== 'object') throw new Error('Choose a provider.');
  const input = value as Partial<Connection>;
  if (!input.kind || !Object.hasOwn(presets, input.kind)) throw new Error('Unknown provider.');
  const kind = input.kind as ProviderKind;
  const name = expectText(input.name, 80).trim();
  const id = expectText(input.id, 128, true);
  const model = expectText(input.model, 256, true).trim();
  if (input.toolProtocol !== undefined && input.toolProtocol !== 'native' && input.toolProtocol !== 'text') throw new Error('Unknown tool protocol.');
  let url: string;
  try { url = providerUrl(kind, expectText(input.url, 2048, true).trim()); }
  catch { throw new Error('Enter a valid HTTP or HTTPS provider URL.'); }
  const contextTokens = input.contextTokens;
  if (contextTokens !== undefined && (!Number.isSafeInteger(contextTokens) || contextTokens < 1 || contextTokens > 1_000_000_000)) {
    throw new Error('Enter a positive context length, or leave it blank.');
  }
  return { id, kind, name, url, model, toolProtocol: input.toolProtocol ?? 'native', contextTokens };
}

function matchingConnection(candidate: Connection) {
  return state.connections.find(connection => connection.id === candidate.id &&
    connection.kind === candidate.kind && connection.url === candidate.url);
}

async function persist() {
  if (!fixtureMode) await storage.write(state);
}

async function taskWorkspace(thread: Thread) {
  if (thread.mode === 'chat' || !thread.workspace || !thread.workspaceId) throw new Error('Choose a workspace folder first.');
  return Workspace.open(thread.workspace, thread.workspaceId);
}

function applyTree(thread: Thread, tree: ChatTree) {
  Object.assign(thread, tree);
  thread.messages = activePath(tree);
}

function appendTurn(thread: Thread, message: Message, parentId = thread.messages.at(-1)?.id ?? null) {
  const tree = addChild(treeOf(thread), parentId, message);
  applyTree(thread, tree);
  return tree.nodes[message.id];
}

function addComparison(thread: Thread, originalId: string, answer: Message) {
  const result = addComparedReply(treeOf(thread), originalId, answer);
  applyTree(thread, result);
  return result.nodes[answer.id];
}

function canChangeChat(thread: Thread) {
  if (thread.mode !== 'chat' || streams.has(thread.id) || sending.has(thread.id)) {
    throw new Error('Finish the current reply before changing this chat.');
  }
}

function chatMessage(thread: Thread, id: unknown, role?: Message['role']) {
  const key = expectText(id, 128);
  if (!thread.messages.some(message => message.id === key)) throw new Error('This chat changed. Open it again.');
  const message = treeOf(thread).nodes[key];
  if (!message || (role && message.role !== role)) throw new Error('Choose a message in this chat.');
  return message;
}

function chatConnection(thread: Thread, model?: string) {
  const selected = state.connections.find(item => item.id === (thread.model ? thread.connectionId : state.activeConnection));
  if (!selected) throw new Error('Choose a model connection in Settings first.');
  return { ...selected, model: model ?? thread.model ?? selected.model };
}

function appendToolResult(thread: Thread, step: ToolStep, result: string) {
  step.output = result.slice(0, 60_000);
  appendTurn(thread, { id: randomUUID(), role: 'tool', status: 'done',
    text: step.callId ? step.output : 'Orbit tool result (' + step.name + '):\n' + step.output, toolId: step.callId });
}

async function performTool(thread: Thread, step: ToolStep) {
  const scope = await taskWorkspace(thread);
  if (step.name === 'run_command' && step.shell) {
    const source = String(step.params.command);
    const review = reviewShellCommand(source, scope.directory);
    if (thread.mode !== 'act' || review.blocked) throw new Error('This command is blocked.');
    if ((review.risks ?? []).some(risk => !step.risks?.includes(risk))) throw new Error('This command changed after review.');
    const controller = commands.get(thread.id);
    if (!controller) throw new Error('A command approval is required.');
    const result = await runShellCommand(scope.directory, source, controller.signal, delta => emitCommand(thread.id, delta));
    step.commandState = result.state;
    if (result.exitCode !== undefined) step.exitCode = result.exitCode;
    const exit = result.exitCode === undefined ? '' : ' Exit code ' + result.exitCode + '.';
    const capped = result.truncated ? '\n[Output capped at 64 KiB]' : '';
    return 'Command ' + result.state + '.' + exit + '\n' + (outputForModel(result.output) || '(No output)') + capped;
  }
  if (step.name === 'run_command') {
    const review = reviewCommand(String(step.params.command));
    if (thread.mode !== 'act' || !review.command) throw new Error('This command is blocked.');
    const controller = commands.get(thread.id);
    if (!controller) throw new Error('A command approval is required.');
    const result = await runApprovedCommand(scope, review.command, controller.signal, delta => emitCommand(thread.id, delta));
    step.commandState = result.state;
    return 'Command ' + result.state + '.\n' + (result.output || '(No output)') + (result.truncated ? '\n[Output capped at 32 KiB]' : '');
  }
  if (step.name === 'write_file' || step.name === 'edit_file' || step.name === 'restore') {
    if (thread.mode !== 'act' || !step.changes?.length) throw new Error('A reviewed change is required in Act.');
    await applyChanges(scope, app.getPath('userData'), thread.id, step.id, step.changes);
    step.checkpoint = true;
    const names = step.changes.map(change => change.path).join(', ');
    return (step.name === 'restore' ? 'Restored ' : 'Updated ') + names + '.';
  }
  const path = String(step.params.path ?? '.');
  if (step.name === 'list_files') {
    return (await scope.list(path, 200, true)).map(item => (item.kind === 'folder' ? 'folder ' : 'file   ') + item.path).join('\n') || 'No discoverable files.';
  }
  if (step.name === 'read_file') return await scope.lines(path, step.params.start as number | undefined, step.params.end as number | undefined) || 'No lines in this range.';
  if (step.name === 'search_files') return scope.search(String(step.params.pattern), path);
  throw new Error('This tool is unavailable here.');
}

async function completeTool(thread: Thread, step: ToolStep, approved: boolean, feedback: string) {
  if (step.status !== 'pending') throw new Error('This approval is no longer pending.');
  step.status = approved ? 'running' : 'rejected';
  if (!approved) {
    appendToolResult(thread, step, 'The owner rejected this step.' + (feedback ? ' Feedback: ' + feedback : ''));
    await persist();
    return;
  }
  if (step.name === 'run_command') commands.set(thread.id, new AbortController());
  try {
    await persist();
    taskChanged(thread);
    const output = await performTool(thread, step);
    step.status = step.commandState === 'stopped' ? 'interrupted' :
      step.commandState === 'failed' || step.commandState === 'timed-out' ? 'failed' : 'approved';
    appendToolResult(thread, step, output);
  } catch (error) {
    step.status = 'failed';
    appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'The workspace item could not be accessed.');
  } finally {
    if (step.name === 'run_command') commands.delete(thread.id);
  }
  await persist();
  taskChanged(thread);
}

function trimmedTurns(messages: Message[]) {
  const head = messages[0]?.id === summaryTurnId ? [messages[0]] : [];
  const turns = messages.slice(head.length).slice(-48);
  while (turns[0]?.role === 'tool') turns.shift();
  const last = turns.length - 8;
  return [...head, ...turns.map((turn, index) => turn.role === 'tool' && index < last && turn.text.length > 2000
    ? { ...turn, text: turn.text.slice(0, 2000) + '\n[Older output shortened by Orbit]' }
    : turn)];
}

/** Replaces older messages with handover notes the model writes, and leaves a divider in the conversation. */
async function compactThread(thread: Thread, connection: Connection, key: string | undefined, signal: AbortSignal) {
  const previous = activeSummary(thread.messages, thread.summary);
  const cut = compactionCut(thread.messages, previous);
  if (!cut) return false;
  const limit = connection.contextTokens ? Math.min(120_000, Math.max(8_000, connection.contextTokens * 2)) : 120_000;
  const transcript = transcriptForSummary(thread.messages.slice(cut.from, cut.to), previous, limit);
  let text = '';
  const result = await streamChat(connection, key, [{ id: '', role: 'user', status: 'done', text: transcript }], signal,
    delta => { text += delta; }, summaryInstructions);
  signal.throwIfAborted();
  text = (text || result.content || '').trim().slice(0, 12_000);
  if (!text) throw new Error('The model returned an empty summary.');
  thread.summary = { text, upTo: cut.upTo, created: Date.now(), replaced: cut.to - cut.from + (previous?.replaced ?? 0) };
  appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', displayOnly: true, notice: 'summary', text });
  thread.usedTokens = estimateContext(await promptFor(thread), contextTurns(thread.messages, thread.summary));
  return true;
}

function findProject(id: unknown) {
  const project = state.projects?.find(item => item.id === id);
  if (!project) throw new Error('Choose an existing project.');
  return project;
}

function projectUploadGuard(project: Project) {
  if (projectJobs.has(project.id)) throw new Error('Wait for the project file to finish reading.');
}

async function addTrackedUpload(job: Promise<import('../shared').Attachment>) {
  uploadJobs.add(job);
  try { return await job; }
  finally { uploadJobs.delete(job); }
}

async function discardTemporary(thread: Thread) {
  if (!thread.temporary) throw new Error('Choose a temporary chat.');
  streams.get(thread.id)?.abort();
  state.threads = state.threads.filter(item => item !== thread);
  const cleanup = Promise.allSettled([...uploadJobs]).then(() => uploads.closeTemporary());
  temporaryClosing = cleanup;
  try { await cleanup; }
  finally { if (temporaryClosing === cleanup) temporaryClosing = undefined; }
}

/** Re-reads the owner's notes for a task so edits made during the task apply on the next reply. */
async function taskNotes(thread: Thread) {
  if (thread.mode === 'chat') return '';
  let scope: Workspace | undefined;
  try { scope = await taskWorkspace(thread); } catch { return thread.instructions ?? ''; }
  const notes = await projectNotes(app.getPath('userData'), scope);
  thread.instructions = notes || undefined;
  return notes;
}

async function promptFor(thread: Thread) {
  const project = state.projects?.find(item => item.id === thread.projectId);
  const persona = state.personas.find(item => item.name === (thread.persona ?? state.activePersona));
  const files = await Promise.all((project?.files ?? []).filter(file => file.kind !== 'image')
    .map(async file => ({ file, text: await uploads.text(file.id) })));
  const ownPrompt = thread.systemPrompt === persona?.instructions ? undefined : thread.systemPrompt;
  return systemPrompt({
    persona: persona?.instructions, personal: state.personal, memory: state.memory, useMemory: state.useMemory,
    temporary: thread.temporary, instructions: project?.instructions, files,
    thread: thread.mode === 'chat' ? ownPrompt : [ownPrompt, agentInstructions(thread.mode, await taskNotes(thread), milestone, thread.todos)].filter(Boolean).join('\n\n'),
  });
}

type ReplyBranch = { parentId: string | null; previous?: string; hint?: string;
  comparison?: { originalId: string; candidateId: string } };

async function respond(thread: Thread, connection: Connection, branch?: ReplyBranch,
  emit: (event: StreamEvent) => void = emitStream) {
  if (streams.has(thread.id)) throw new Error('A response is already in progress.');
  const controller = new AbortController();
  streams.set(thread.id, controller);
  try {
    const key = connection.keyMask ? await storage.key(connection.id) : undefined;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
    for (let turn = 0; turn < 8 && !signal.aborted; turn++) {
      const comparison = branch?.comparison;
      if (!branch && thread.mode !== 'chat' && connection.contextTokens) {
        const estimate = estimateContext(await promptFor(thread), contextTurns(thread.messages, activeSummary(thread.messages, thread.summary)));
        if (shouldCompact(Math.max(estimate, thread.usedTokens ?? 0), connection.contextTokens)) {
          // A failed summary never stops the task; older tool output is still shortened as before.
          try { await compactThread(thread, connection, key, signal); } catch { signal.throwIfAborted(); }
        }
      }
      const answer: Message = { id: comparison?.candidateId ?? randomUUID(), role: 'assistant',
        text: '', status: 'streaming', model: connection.model };
      const assistant = comparison
        ? addComparison(thread, comparison.originalId, answer)
        : appendTurn(thread, answer, turn === 0 && branch ? branch.parentId : thread.messages.at(-1)?.id ?? null);
      const thinkingStart = performance.now();
      try {
        await persist();
        const system = await promptFor(thread);
        const stopAt = comparison ? thread.messages.findIndex(message => message.id === comparison.originalId) : -1;
        const turns = trimmedTurns(contextTurns(thread.messages.slice(0, stopAt), activeSummary(thread.messages, thread.summary)));
        if (branch?.hint && branch.previous !== undefined) {
          turns.push({ id: '', role: 'assistant', text: branch.previous }, { id: '', role: 'user', text: branch.hint });
        }
        const result = await streamChat(connection, key, turns, signal, delta => {
          if (!assistant.text && assistant.thinking) assistant.thinkingMs = performance.now() - thinkingStart;
          assistant.text += delta;
          emit({ threadId: thread.id, messageId: assistant.id, delta });
        }, system, connection.toolProtocol === 'text' ? undefined : toolDefinitions(thread.mode, milestone), thinking => {
          assistant.thinking = (assistant.thinking ?? '') + thinking;
          assistant.thinkingMs = performance.now() - thinkingStart;
          emit({ threadId: thread.id, messageId: assistant.id, thinking });
        }, uploads, { change: waiting => emit({ threadId: thread.id, messageId: assistant.id, waiting }) });
        controller.signal.throwIfAborted();
        if (!assistant.text && !result.calls.length) throw new Error('The model returned an empty reply.');
        assistant.status = 'done';
        if (result.tokens != null && result.tokens >= 0) {
          assistant.usedTokens = result.tokens;
          if (!comparison) thread.usedTokens = result.tokens;
        }
        if (comparison) break;
        const call = parseTool(assistant.text, result.calls, toolNames(thread.mode, milestone));
        if (!call) break;
        if (call.callId) assistant.toolCalls = result.calls;
        const step: ToolStep = { ...call, id: randomUUID(), status: 'pending' };
        (thread.steps ??= []).push(step);
        if (step.name === 'ask_user' || step.name === 'finish') {
          const detail = String(step.params.question ?? step.params.summary);
          if (step.name === 'finish') thread.finished = true;
          step.status = 'approved';
          appendToolResult(thread, step, detail);
          if (!assistant.text || !step.callId) {
            appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', text: detail });
          }
          break;
        }
        if (step.name === 'update_todos') {
          try {
            thread.todos = parseTodos(String(step.params.list));
            const progress = todoProgress(thread.todos);
            step.status = 'approved';
            appendToolResult(thread, step, 'Checklist saved. ' + progress.done + ' of ' + progress.total + ' done.');
          } catch (error) {
            step.status = 'failed';
            appendToolResult(thread, step, error instanceof Error ? error.message : 'The checklist could not be read.');
          }
          if (turn === 7) appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', text: 'I paused after updating the checklist. Send a message to continue.' });
          continue;
        }
        if (step.name === 'write_file' || step.name === 'edit_file') {
          try {
            const scope = await taskWorkspace(thread);
            step.changes = [await previewWrite(scope, String(step.params.path), String(step.params.text ?? step.params.replace), step.name === 'edit_file' ? String(step.params.find) : undefined)];
          } catch (error) {
            step.status = 'failed';
            appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'Orbit could not preview the requested file.');
          }
          break;
        }
        if (step.name === 'run_command') {
          const review = reviewCommand(String(step.params.command));
          try {
            if (!review.command) {
              const shell = reviewShellCommand(String(step.params.command), (await taskWorkspace(thread)).directory);
              if (shell.blocked) throw new Error(shell.blocked);
              step.shell = true;
              step.risks = shell.risks;
              break;
            }
            await (await taskWorkspace(thread)).resolve(review.command.path);
          } catch (error) {
            step.status = 'blocked';
            appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'This command’s path is unavailable.');
          }
          break;
        }
        if (!(state.approveReads && ['list_files', 'read_file', 'search_files'].includes(step.name))) break;
        await completeTool(thread, step, true, '');
        if (turn === 7) appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', text: 'I paused at the inspection limit. Send a message to continue.' });
      } catch (error) {
        assistant.status = controller.signal.aborted ? 'cancelled' : 'error';
        if (!controller.signal.aborted) assistant.error = error instanceof Error ? error.message : 'Orbit could not finish the reply. Try again.';
        break;
      } finally {
        emit({ threadId: thread.id, messageId: assistant.id, done: true });
        await persist();
      }
    }
  } finally { streams.delete(thread.id); }
  return thread;
}

/** The one approval gate. The desktop window and a paired phone both answer through it; the first answer wins. */
async function decideTool(thread: Thread, step: ToolStep, approved: boolean, feedback: string, confirmRisk: boolean) {
  if (streams.has(thread.id)) throw new Error('Wait for the current response.');
  if (approved && step.risks?.length && !confirmRisk) throw new Error('Confirm the risky command before it runs.');
  await completeTool(thread, step, approved, feedback);
  const connection = state.connections.find(item => item.id === thread.connectionId);
  if (connection && step.name !== 'restore' && step.commandState !== 'stopped' && !thread.finished) return respond(thread, connection);
  return thread;
}

async function startAct(thread: Thread) {
  if (thread.mode !== 'plan' || streams.has(thread.id) || thread.steps?.some(step => ['pending', 'running'].includes(step.status))) throw new Error('Finish the pending Plan review first.');
  const plan = thread.messages.slice().reverse().find(turn => turn.role === 'assistant' && turn.status === 'done' && numberedPlan(turn.text));
  const connection = state.connections.find(item => item.id === (thread.connectionId ?? state.activeConnection));
  if (!plan || !connection) throw new Error('A numbered plan and model connection are required.');
  await taskWorkspace(thread);
  if (thread.mode !== 'plan') throw new Error('Act has already started.');
  thread.mode = 'act';
  thread.plan = plan.text;
  appendTurn(thread, { id: randomUUID(), role: 'user', status: 'done', text: 'I accept the following plan. Propose the first step.\n\n' + plan.text });
  return respond(thread, connection);
}

/** Runs work the phone asked for, keeping the desktop window in step with it. */
async function fromPhone<T>(thread: Thread, work: () => Promise<T>) {
  phoneDriven.add(thread.id);
  window?.webContents.send('orbit:thread', thread);
  try { return await work(); }
  finally {
    phoneDriven.delete(thread.id);
    window?.webContents.send('orbit:thread', thread);
  }
}

const phoneLogEvents: Record<string, DiagnosticEvent> = {
  listening: 'phone-listening', paired: 'phone-paired', connected: 'phone-connected', refused: 'phone-refused',
  revoked: 'phone-revoked', approved: 'phone-approved', rejected: 'phone-rejected',
};

let bridgeError: string | undefined;
async function startBridge() {
  const directory = app.getPath('userData');
  const config = await loadBridgeConfig(directory);
  let identity;
  try { identity = await loadIdentity(() => storage.key('phone-identity'), value => storage.storeKey('phone-identity', value)); }
  catch { bridgeError = 'Windows could not protect the phone key, so phone access is unavailable.'; return; }
  phoneHost = new PhoneHost({
    name: () => hostname().slice(0, 60) || 'Orbit PC',
    version: () => app.getVersion(),
    threads: () => state.threads,
    busy: thread => streams.has(thread.id) || sending.has(thread.id) || commands.has(thread.id),
    allows: path => bridge?.allows(path) ?? false,
    async create(folder) {
      const scope = await Workspace.open(folder.path);
      if (!bridge?.allows(scope.directory)) throw new Error('This folder is not shared with your phone.');
      const thread: Thread = { id: randomUUID(), title: 'New task', mode: 'plan', updated: Date.now(), messages: [],
        workspace: scope.directory, workspaceId: scope.id };
      try { thread.instructions = await projectNotes(app.getPath('userData'), scope) || undefined; } catch { /* Optional notes are absent. */ }
      applyTree(thread, fromLinear([]));
      state.threads.unshift(thread);
      await persist();
      return thread;
    },
    send: (thread, text) => fromPhone(thread, () => sendMessage(thread, text)),
    act: thread => fromPhone(thread, () => startAct(thread)),
    decide: (thread, step, approved, note, confirmRisk) => fromPhone(thread, () => decideTool(thread, step, approved, note, confirmRisk)),
    stop: thread => stopTask(thread.id),
    publish: (task, event) => bridge?.publish(task, event),
  });
  bridge = new DeskBridge({
    identity, config, host: phoneHost, save: value => saveBridgeConfig(directory, value),
    log: entry => { const name = phoneLogEvents[entry.event]; if (name) diagnostics?.record(name); },
    onChange: () => window?.webContents.send('orbit:phone'),
  });
  if (config.enabled) await bridge.start().catch(() => undefined);
}

function phoneStatus(): PhoneStatus {
  if (!bridge) return { available: false, error: fixtureMode ? undefined : bridgeError ?? 'Phone access is starting.' };
  const status: BridgeStatus = bridge.status();
  return { available: true, ...status, ...(status.offer ? { qr: qrPath(status.offer.qr) } : {}) };
}

function requireBridge() {
  if (!bridge) throw new Error(bridgeError ?? 'Phone access is unavailable.');
  return bridge;
}

function channel(channelName: string, handle: (...args: unknown[]) => unknown, use: 'main' | 'quick' | 'either' = 'main') {
  ipcMain.handle('orbit:' + channelName, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<Reply<unknown>> => {
    const sender = event.senderFrame;
    const trusted = (use !== 'quick' && window?.webContents === event.sender)
      || (use !== 'main' && quickWindow.controlled(event.sender));
    if (!trusted || !sender || sender !== event.sender.mainFrame || !sender.url.startsWith(origin + '/')) {
      return { ok: false, error: 'Orbit rejected this request.' };
    }
    try { return { ok: true, value: await handle(...args) }; }
    catch (error) {
      return { ok: false, error: error instanceof Error && !('code' in error) ? error.message : 'Orbit could not complete this operation.' };
    }
  });
}

function handleIpc() {
  channel('dictationProbe', () => fixtureMode
    ? { type: 'probe', count: 0, culture: 'en-US' } : dictation.probe());
  channel('dictationStart', id => {
    const target = window;
    if (fixtureMode || !target?.isFocused() || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
      throw new Error('Voice typing is unavailable.');
    }
    if (dictationSession !== undefined) throw new Error('Voice typing is already active.');
    dictationSession = id;
    dictation.start(event => {
      if (event.type === 'done') dictationSession = undefined;
      if (!target.isDestroyed()) target.webContents.send('orbit:dictation', { ...event, session: id });
    });
  });
  channel('dictationStop', (id, cancel) => {
    if (id !== dictationSession || typeof cancel !== 'boolean') return;
    dictation.stop(cancel);
  });
  channel('openMicrophoneSettings', () => {
    if (!fixtureMode && window?.isFocused()) return shell.openExternal('ms-settings:privacy-microphone');
  });
  channel('initial', () => {
    const message = historyNotice(openedHistory?.problem, openedHistory?.sessionOnly);
    return { ...state, quickAskNotice: quickNotice,
      whatsNew: { show: whatsNewPending, available: !openedHistory?.sessionOnly }, historyNotice: message
      ? { message, canShowFile: Boolean(openedHistory?.keptCopy) } : undefined };
  });
  channel('dismissWhatsNew', async () => {
    if (!whatsNewPending) return;
    await applyWhatsNewDecision(true);
  });
  channel('showHistoryFile', () => {
    if (!fixtureMode && openedHistory?.keptCopy) shell.showItemInFolder(openedHistory.keptCopy);
  });
  channel('quickPreferences', async value => {
    const options = quickOptions(value);
    if (!options) throw new Error('Choose one of the available shortcuts.');
    const registered = fixtureMode || quickHotkey.apply(options);
    state.quickAsk = registered ? options : { ...options, enabled: false };
    quickNotice = registered ? undefined : quickConflict;
    if (!state.quickAsk.enabled) {
      if (quickActive) streams.get(quickActive)?.abort();
      quickWindow.close();
    }
    await persist();
    return { options: state.quickAsk, notice: quickNotice };
  });
  channel('quickInfo', () => ({
    theme: state.theme, accent: state.accent, readingFont: state.readingFont,
    model: state.connections.find(item => item.id === state.activeConnection)?.model,
  }), 'quick');
  channel('quickResize', height => {
    if (typeof height === 'number' && Number.isFinite(height)) quickWindow.resize(height);
  }, 'quick');
  channel('quickHide', () => quickWindow.hide(), 'quick');
  channel('quickStop', () => { if (quickActive) streams.get(quickActive)?.abort(); }, 'quick');
  channel('quickSend', async input => {
    if (quickActive) throw new Error('A response is already in progress.');
    const text = expectText(input, 64_000).trim();
    const connection = state.connections.find(item => item.id === state.activeConnection);
    if (!connection?.model) throw new Error('Choose a model connection in Settings first.');
    const thread = quickThread(randomUUID(), randomUUID(), text, connection, state.activePersona, Date.now());
    state.threads.unshift(thread);
    quickActive = thread.id;
    quickLast = thread.id;
    try {
      return await respond(thread, connection, undefined, event => quickWindow.emit('stream', event));
    } finally {
      quickActive = undefined;
      window?.webContents.send('orbit:quickChat', thread, false);
    }
  }, 'quick');
  channel('quickOpen', id => {
    if (!window || id !== quickLast || quickActive) throw new Error('This chat is no longer available.');
    const thread = findThread(id);
    quickWindow.hide();
    if (window.isMinimized()) window.restore();
    if (!fixtureMode) { window.show(); window.focus(); }
    window.webContents.send('orbit:quickChat', thread, true);
  }, 'quick');
  channel('theme', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(themeNames, value)) throw new Error('Unknown theme.');
    state.theme = value as Theme;
    nativeTheme.themeSource = state.theme === 'midnight' ? 'dark' : state.theme;
    window?.setTitleBarOverlay(titleOverlay());
    await persist();
  });
  channel('accent', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(accentNames, value)) throw new Error('Unknown accent.');
    state.accent = value as Accent;
    await persist();
  });
  channel('readingFont', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(readingFontNames, value)) throw new Error('Unknown reading font.');
    state.readingFont = value as ReadingFont;
    await persist();
  });
  channel('sidebarWidth', async width => {
    if (typeof width !== 'number' || !Number.isInteger(width) || width < 220 || width > 420) throw new Error('Choose a sidebar width between 220 and 420 pixels.');
    state.sidebarWidth = width;
    await persist();
  });
  channel('sidebarCollapsed', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.sidebarCollapsed = value;
    await persist();
  });
  channel('setModel', async (id, choice, threadId) => {
    const connection = state.connections.find(item => item.id === id);
    if (!connection) throw new Error('Choose a saved connection.');
    const model = expectText(choice, 256).trim();
    if (!model) throw new Error('Choose a model.');
    const thread = threadId === undefined ? undefined : findThread(threadId);
    if (thread?.mode === 'chat') {
      thread.connectionId = connection.id;
      thread.model = model;
    } else {
      state.activeConnection = connection.id;
      connection.model = model;
    }
    await persist();
  });
  channel('create', async (mode, input) => {
    if (mode !== 'chat' && mode !== 'plan') throw new Error('Choose Chat or Plan.');
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('Invalid chat options.');
    const options = input as { temporary?: unknown; projectId?: unknown } | undefined;
    if (options?.temporary !== undefined && typeof options.temporary !== 'boolean') throw new Error('Choose on or off.');
    const temporary = mode === 'chat' && options?.temporary === true;
    const projectId = mode === 'chat' && !temporary && options?.projectId !== undefined ? findProject(options.projectId).id : undefined;
    if (temporary) {
      await temporaryClosing;
      const previous = state.threads.find(item => item.temporary);
      if (previous) await discardTemporary(previous);
    }
    const thread: Thread = {
      id: randomUUID(), title: mode === 'chat' ? 'New chat' : 'New task', mode, updated: Date.now(),
      messages: [], ...(temporary ? { temporary } : {}), ...(projectId ? { projectId } : {}),
    };
    if (mode === 'chat') thread.persona = state.activePersona;
    applyTree(thread, fromLinear([]));
    state.threads.unshift(thread);
    await persist();
    return thread;
  });
  channel('closeTemporary', async id => {
    const thread = state.threads.find(item => item.id === id);
    if (thread) await discardTemporary(thread);
  });
  channel('updateChat', async (id, action, value) => {
    const thread = findThread(id);
    if (thread.temporary) throw new Error('This temporary chat will not be saved.');
    if (action === 'pin' || action === 'archive') {
      if (typeof value !== 'boolean') throw new Error('Choose on or off.');
      if (action === 'pin') thread.pinned = value;
      else thread.archived = value;
    } else if (action === 'project') {
      thread.projectId = value === null ? undefined : findProject(value).id;
    } else throw new Error('Choose a chat action.');
    await persist();
    return thread;
  });
  channel('setPersonal', async input => {
    if (!input || typeof input !== 'object') throw new Error('Enter your personal settings.');
    const fields = input as { name?: unknown; about?: unknown; reply?: unknown };
    state.personal = {
      name: expectText(fields.name, 80, true).trim(),
      about: expectText(fields.about, 1500, true).trim(),
      reply: expectText(fields.reply, 1500, true).trim(),
    };
    await persist();
    return state.personal;
  });
  channel('setUseMemory', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.useMemory = value;
    await persist();
  });
  channel('removeMemory', async id => {
    state.memory = state.memory?.filter(item => item.id !== id);
    await persist();
  });
  channel('saveProject', async input => {
    if (!input || typeof input !== 'object') throw new Error('Enter project details.');
    const fields = input as { id?: unknown; name?: unknown; color?: unknown; instructions?: unknown };
    const project = fields.id === undefined ? undefined : findProject(fields.id);
    const name = expectText(fields.name, 100).trim();
    if (!name) throw new Error('Enter a project name.');
    if (!projectColors.includes(fields.color as ProjectColor)) throw new Error('Choose a project color.');
    const value: Project = {
      id: project?.id ?? randomUUID(), name, color: fields.color as ProjectColor,
      instructions: expectText(fields.instructions, 12_000, true).trim(), files: project?.files ?? [],
      created: project?.created ?? Date.now(), updated: Date.now(),
    };
    if (project) { projectUploadGuard(project); Object.assign(project, value); }
    else (state.projects ??= []).unshift(value);
    await persist();
    return value;
  });
  channel('deleteProject', async id => {
    const project = findProject(id);
    projectUploadGuard(project);
    for (const thread of state.threads) if (thread.projectId === id) delete thread.projectId;
    state.projects = state.projects?.filter(item => item !== project);
    await persist();
    await uploads.removeChat(project.files);
    return state;
  });
  channel('addProjectFile', async (id, name, bytes, image) => {
    const project = findProject(id);
    projectUploadGuard(project);
    if (typeof image !== 'boolean') throw new Error('Choose an image or file.');
    if (project.files.length >= 20) throw new Error('You can add up to 20 files to a project.');
    projectJobs.add(project.id);
    try {
      const file = await addTrackedUpload(uploads.add(name, bytes, image, false, false));
      const chars = project.files.reduce((total, item) => total + (item.chars ?? 0), file.chars ?? 0);
      if (chars > 300_000) {
        await uploads.remove(file.id);
        throw new Error('These project files are too long. Remove some, or split them up.');
      }
      project.files.push(file);
      project.updated = Date.now();
      await persist();
      return project;
    } finally { projectJobs.delete(project.id); }
  });
  channel('removeProjectFile', async (id, value) => {
    const project = findProject(id);
    projectUploadGuard(project);
    const file = project.files.find(item => item.id === value);
    if (!file) return project;
    project.files = project.files.filter(item => item !== file);
    project.updated = Date.now();
    await persist();
    await uploads.remove(file.id);
    return project;
  });
  channel('model', async id => {
    if (!state.connections.some(item => item.id === id)) throw new Error('Choose a saved connection.');
    state.activeConnection = id as string;
    await persist();
  });
  channel('zoom', async value => {
    if (!zoomLevels.includes(value as Zoom)) throw new Error('Choose a supported zoom level.');
    state.zoom = value as Zoom;
    window?.webContents.setZoomFactor(state.zoom);
    await persist();
  });
  channel('saveConnection', async (value, secret) => {
    const connection = validateConnection(value);
    const key = expectText(secret, 4096, true).trim();
    if (!connection.model) throw new Error('Select or enter a model to save.');
    const previous = matchingConnection(connection);
    if (connection.kind === 'google' && !key && !previous?.keyMask) throw new Error('Enter your AI Studio API key.');
    connection.id = previous?.id ?? randomUUID();
    if (key && !fixtureMode) {
      await storage.storeKey(connection.id, key);
      connection.keyMask = maskKey(key);
    } else if (!key) {
      connection.keyMask = previous?.keyMask;
    }
    state.connections = [...state.connections.filter(item => item.id !== connection.id), connection];
    state.activeConnection = connection.id;
    state.firstRun = false;
    await persist();
    return connection;
  });
  channel('models', async (value, secret) => {
    if (fixtureMode) return ['gemma-orbit', 'local-coder'];
    const connection = validateConnection(value);
    const entered = secret === undefined ? '' : expectText(secret, 4096, true).trim();
    const saved = matchingConnection(connection);
    return listModels(connection, entered || (saved?.keyMask ? await storage.key(saved.id) : undefined));
  });
  channel('probeLocal', kind => {
    if (kind !== 'lmstudio' && kind !== 'ollama') throw new Error('Choose LM Studio or Ollama.');
    if (fixtureMode) return kind === 'lmstudio' ? ['gemma-orbit', 'local-coder'] : [];
    return probeLocalModels(kind);
  });
  channel('testConnection', async (value, secret) => {
    const connection = validateConnection(value);
    if (fixtureMode) return 'Hello from your local model.';
    const entered = expectText(secret, 4096, true).trim();
    const saved = matchingConnection(connection);
    const key = entered || (saved?.keyMask ? await storage.key(saved.id) : undefined);
    if (connection.kind === 'google' && !key) throw new Error('Enter your Google AI Studio API key.');
    return sendSetupTest(connection, key);
  });
  channel('dismissSetup', async () => {
    state.firstRun = false;
    await persist();
  });
  channel('stop', id => stopTask(expectText(id, 128)));
  channel('editMessage', async (id, messageId, value) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const previous = chatMessage(thread, messageId, 'user');
    const text = expectText(value, 64_000, true).trim();
    if (!text && !previous.attachments?.length) throw new Error('Write a message or add a file.');
    const connection = chatConnection(thread);
    const message = { ...previous, id: randomUUID(), text };
    const branch = addChild(treeOf(thread), previous.parentId, message);
    checkUploadBudget(activePath(branch));
    applyTree(thread, branch);
    if (previous.parentId === null) thread.title = (text.split(/\r?\n/)[0] || previous.attachments?.[0]?.name || 'New chat').slice(0, 54);
    thread.updated = Date.now();
    thread.connectionId = connection.id;
    return respond(thread, connection);
  });
  channel('retryMessage', async (id, messageId, style, model) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const previous = chatMessage(thread, messageId, 'assistant');
    if (style !== undefined && style !== 'shorter' && style !== 'longer') throw new Error('Choose a retry option.');
    const selected = model === undefined ? undefined : expectText(model, 256).trim();
    const connection = chatConnection(thread, selected);
    const hint = style === 'shorter' ? 'Rewrite your previous answer to be shorter.'
      : style === 'longer' ? 'Rewrite your previous answer to be longer and more detailed.' : undefined;
    thread.updated = Date.now();
    return respond(thread, connection, { parentId: previous.parentId, previous: previous.text, hint });
  });
  channel('compareMessage', async (id, messageId, model) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const original = chatMessage(thread, messageId, 'assistant');
    const parentId = comparisonParent(treeOf(thread), original.id);
    const choice = expectText(model, 256).trim();
    if (!choice || choice === (original.model ?? chatConnection(thread).model)) throw new Error('Choose a different model.');
    const connection = chatConnection(thread, choice);
    const candidateId = randomUUID();
    thread.updated = Date.now();
    await respond(thread, connection, { parentId, comparison: { originalId: original.id, candidateId } });
    return { thread, candidateId: Object.hasOwn(treeOf(thread).nodes, candidateId) ? candidateId : undefined };
  });
  channel('keepComparedReply', async (id, originalId, chosenId) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const original = chatMessage(thread, originalId, 'assistant');
    const choice = expectText(chosenId, 128);
    applyTree(thread, keepComparedReply(treeOf(thread), original.id, choice));
    thread.usedTokens = [...thread.messages].reverse().find(message => message.usedTokens !== undefined)?.usedTokens;
    await persist();
    return thread;
  });
  channel('switchMessage', async (id, messageId, offset) => {
    const thread = findThread(id);
    canChangeChat(thread);
    if (offset !== -1 && offset !== 1) throw new Error('Choose an adjacent reply.');
    const node = chatMessage(thread, messageId);
    applyTree(thread, switchSibling(treeOf(thread), node.id, offset));
    thread.usedTokens = [...thread.messages].reverse().find(message => message.usedTokens !== undefined)?.usedTokens;
    await persist();
    return thread;
  });
  channel('remember', async value => {
    const text = expectText(value, 300).trim();
    if (!text) throw new Error('Enter something for Orbit to remember.');
    const item = { id: randomUUID(), text, created: Date.now() };
    state.memory = [item, ...(state.memory ?? [])];
    await persist();
    return item;
  });
  channel('workspace', async id => {
    const thread = findThread(id);
    if (thread.mode !== 'plan' || thread.workspace || thread.messages.length || fixtureMode || !window) throw new Error('Open a new task to choose a different workspace.');
    const selection = await dialog.showOpenDialog(window, { title: 'Choose an Orbit workspace', properties: ['openDirectory'] });
    if (selection.canceled || !selection.filePaths[0]) return thread;
    const scope = await Workspace.open(selection.filePaths[0]);
    thread.workspace = scope.directory;
    thread.workspaceId = scope.id;
    try { thread.instructions = await projectNotes(app.getPath('userData'), scope) || undefined; } catch { /* Optional notes are absent or inaccessible. */ }
    await persist();
    return thread;
  });
  channel('commands', async id => {
    const thread = id === undefined ? undefined : findThread(id);
    let scope: Workspace | undefined;
    if (thread && thread.mode !== 'chat' && thread.workspace) { try { scope = await taskWorkspace(thread); } catch { /* Folder unavailable. */ } }
    return customCommands(app.getPath('userData'), scope);
  });
  channel('files', async (id, deep) => {
    return (await taskWorkspace(findThread(id))).list('.', deep === true ? 2000 : 120, true);
  });
  channel('preview', async (id, file) => {
    return (await taskWorkspace(findThread(id))).lines(expectText(file, 4096));
  });
  channel('approveReads', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.approveReads = value;
    await persist();
  });
  channel('startAct', id => startAct(findThread(id)));
  channel('restore', async (id, stepId) => {
    const thread = findThread(id);
    const steps = thread.steps ?? [];
    if (thread.mode !== 'act' || streams.has(thread.id) || steps.some(step => ['pending', 'running'].includes(step.status))) throw new Error('Finish the pending review before restoring.');
    const start = steps.findIndex(step => step.id === stepId && step.checkpoint);
    if (start < 0) throw new Error('This checkpoint is not available.');
    const scope = await taskWorkspace(thread);
    const changes = await prepareRestore(scope, app.getPath('userData'), thread.id, steps.slice(start).filter(step => step.checkpoint).map(step => step.id));
    if (!changes.length) throw new Error('The workspace already matches that checkpoint.');
    if (steps.some(step => ['pending', 'running'].includes(step.status)) || streams.has(thread.id)) throw new Error('The task changed. Reopen the restore review.');
    steps.push({ id: randomUUID(), name: 'restore', params: {}, status: 'pending', changes });
    await persist();
    return thread;
  });
  channel('rename', async (id, value) => {
    const thread = findThread(id);
    thread.title = expectText(value, 100).trim();
    await persist();
    return thread;
  });
  channel('remove', async id => {
    const thread = findThread(id);
    if (sending.has(thread.id) || streams.has(thread.id) || thread.steps?.some(step => ['pending', 'running'].includes(step.status))) throw new Error('Resolve the pending activity before deleting this chat.');
    state.threads = state.threads.filter(item => item !== thread);
    await persist();
    await uploads.removeChat(allTurns(thread).flatMap(message => message.attachments ?? []));
  });
  channel('savePrompt', async input => {
    const prompt = validatePrompt(input);
    state.prompts = [prompt, ...state.prompts.filter(previous => previous.text !== prompt.text)].slice(0, 20);
    await persist();
    return state;
  });
  channel('importCode', async (type, value) => {
    const code = expectText(value, 124_000);
    if (type === 'prompts') {
      const incoming = decodePrompts(code);
      const seen = new Set(state.prompts.map(prompt => prompt.text));
      const merged = incoming.filter(prompt => {
        if (seen.has(prompt.text)) return false;
        seen.add(prompt.text);
        return true;
      });
      state.prompts = [...merged, ...state.prompts].slice(0, 20);
    } else if (type === 'persona') {
      const persona = decodePersona(code);
      if (state.personas.some(item => item.name.toLowerCase() === persona.name.toLowerCase())) throw new Error('A persona with this name is already in your library.');
      if (state.personas.length >= 20) throw new Error('The persona library is full.');
      state.personas = [...state.personas, persona];
    } else throw new Error('Unknown share code type.');
    await persist();
    return state;
  });
  channel('copyShareCode', (type, name) => {
    if (type === 'prompts') {
      if (!state.prompts.length) throw new Error('Add a prompt before sharing a pack.');
      clipboard.writeText(encodePrompts(state.prompts));
    } else if (type === 'persona') {
      const persona = state.personas.find(item => item.name === name);
      if (!persona) throw new Error('Choose a saved persona.');
      clipboard.writeText(encodePersona(persona));
    } else throw new Error('Unknown share code type.');
  });
  channel('persona', async name => {
    if (name !== undefined && !state.personas.some(item => item.name === name)) throw new Error('Choose a saved persona.');
    state.activePersona = name as string | undefined;
    await persist();
    return state;
  });
  channel('importBackup', async () => {
    if (!window || fixtureMode) return undefined;
    const selected = await dialog.showOpenDialog(window, { title: 'Open an Orbit chat backup', properties: ['openFile'],
      filters: [{ name: 'Orbit chat backup', extensions: ['json'] }] });
    if (selected.canceled || !selected.filePaths[0]) return undefined;
    const source = selected.filePaths[0];
    if (isSecret(basename(source))) throw new Error('Orbit skips secret files.');
    const info = await lstat(source);
    if (!info.isFile() || info.size > 80_000_000) throw new Error('Choose a regular Orbit chat backup under 80 MB.');
    const imported = decodeChatBackup(await readFile(source, 'utf8'));
    const merged = mergeChats(state.threads, imported);
    state.threads = merged.threads;
    await persist();
    return { added: merged.added, skipped: merged.skipped, data: state };
  });
  channel('phoneStatus', () => phoneStatus());
  channel('phoneSettings', async value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid phone settings.');
    const input = value as { enabled?: unknown; tailnet?: unknown; port?: unknown };
    const change: { enabled?: boolean; tailnet?: boolean; port?: number } = {};
    if (input.enabled !== undefined) { if (typeof input.enabled !== 'boolean') throw new Error('Choose on or off.'); change.enabled = input.enabled; }
    if (input.tailnet !== undefined) { if (typeof input.tailnet !== 'boolean') throw new Error('Choose on or off.'); change.tailnet = input.tailnet; }
    if (input.port !== undefined) { if (!Number.isInteger(input.port)) throw new Error('Choose a port from 1024 to 65535.'); change.port = input.port as number; }
    try { await requireBridge().update(change); }
    catch (error) { if (!requireBridge().status().error) throw error; }
    return phoneStatus();
  });
  channel('phonePair', () => { requireBridge().createOffer(); return phoneStatus(); });
  channel('phoneCancelPair', () => { requireBridge().cancelOffer(); return phoneStatus(); });
  channel('phoneRevoke', async id => { await requireBridge().revoke(expectText(id, 64)); return phoneStatus(); });
  channel('phoneAddFolder', async () => {
    const shared = requireBridge();
    if (!window) throw new Error('Open Orbit first.');
    const selection = await dialog.showOpenDialog(window, { title: 'Choose a folder your phone can work in', properties: ['openDirectory'] });
    if (selection.canceled || !selection.filePaths[0]) return phoneStatus();
    const scope = await Workspace.open(selection.filePaths[0]);
    await shared.addFolder(scope.directory, basename(scope.directory));
    return phoneStatus();
  });
  channel('phoneRemoveFolder', async id => { await requireBridge().removeFolder(expectText(id, 64)); return phoneStatus(); });
  channel('phoneHealth', () => fixtureMode ? { status: 'running', version: '0.4.0' } : phoneHealth());
  channel('compact', async threadId => {
    const thread = findThread(threadId);
    if (streams.has(thread.id)) throw new Error('Wait for the current response.');
    const connection = state.connections.find(item => item.id === thread.connectionId);
    if (!connection) throw new Error('Choose a model for this chat first.');
    const controller = new AbortController();
    streams.set(thread.id, controller);
    try {
      const key = connection.keyMask ? await storage.key(connection.id) : undefined;
      const done = await compactThread(thread, connection, key, AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]));
      if (!done) throw new Error('This chat is still short, so there is nothing to summarize yet.');
      await persist();
    } finally { streams.delete(thread.id); }
    return thread;
  });
  channel('decideTool', async (threadId, id, approved, feedback, confirmRisk) => {
    const thread = findThread(threadId);
    const step = thread.steps?.find(item => item.id === expectText(id, 128));
    if (!step || typeof approved !== 'boolean') throw new Error('Choose a pending operation.');
    return decideTool(thread, step, approved, feedback === undefined ? '' : expectText(feedback, 2000, true), confirmRisk === true);
  });
  channel('copy', text => clipboard.writeText(expectText(text, 1_000_000, true)), 'either');
  channel('proposeSave', async (value, format) => {
    const text = expectText(value, 1_000_000, true);
    if (format !== 'code' && format !== 'markdown') throw new Error('Unknown export format.');
    if (!window || fixtureMode) return undefined;
    const result = await dialog.showSaveDialog(window, {
      title: 'Choose an export destination', defaultPath: format === 'code' ? 'orbit-code.txt' : 'orbit-conversation.md',
    });
    if (result.canceled || !result.filePath) return undefined;
    const id = randomUUID();
    saveProposals.clear();
    saveProposals.set(id, { path: result.filePath, text });
    return { id, path: result.filePath };
  });
  channel('decideSave', async (value, approved) => {
    const id = expectText(value, 128);
    if (typeof approved !== 'boolean') throw new Error('Choose Approve or Cancel.');
    const proposal = saveProposals.get(id);
    saveProposals.delete(id);
    if (!proposal) throw new Error('This export is no longer pending.');
    if (!approved) return;
    try { await writeFile(proposal.path, proposal.text, { encoding: 'utf8', flag: 'wx' }); }
    catch { throw new Error('Orbit couldn’t save a new file at that destination. Choose an unused name.'); }
  });
  channel('addImage', (name, bytes, threadId) => addTrackedUpload(uploads.add(name, bytes, true,
    threadId !== undefined && Boolean(findThread(threadId).temporary))));
  channel('addFile', (name, bytes, threadId) => addTrackedUpload(uploads.add(name, bytes, false,
    threadId !== undefined && Boolean(findThread(threadId).temporary))));
  channel('removeUpload', id => uploads.remove(expectText(id, 32), true));
  channel('attachmentText', id => uploads.text(expectText(id, 32)));
  channel('proposeChatExport', async (id, format = 'markdown') => {
    if (format !== 'markdown' && format !== 'json') throw new Error('Choose Markdown or JSON.');
    const thread = findThread(id);
    if (thread.temporary) throw new Error('This temporary chat will not be saved.');
    if (!window || fixtureMode) return undefined;
    const result = await dialog.showSaveDialog(window, {
      title: 'Choose an export destination',
      defaultPath: format === 'json' ? chatFileName(thread.title).replace(/\\.md$/, '.json') : chatFileName(thread.title),
      filters: format === 'json' ? [{ name: 'JSON', extensions: ['json'] }] : [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return undefined;
    const proposal = randomUUID();
    saveProposals.clear();
    saveProposals.set(proposal, { path: result.filePath, text: format === 'json' ? chatJson(thread) : chatMarkdown(thread) });
    return { id: proposal, path: result.filePath };
  });
  channel('copyChatCode', id => clipboard.writeText(encodeChatCode(findThread(id))));
  channel('previewCanvas', source => canvasPreviews.add(expectText(source, 1_000_000, true)));
  channel('releaseCanvas', id => canvasPreviews.delete(expectText(id, 32)));
  channel('artifactEdit', async (threadId, key, source) => {
    const thread = findThread(threadId);
    // Each edit is an owner-managed local copy; it cannot modify a model answer or workspace file.
    const updated = updateArtifactEdits(thread.artifactEdits, key, source);
    thread.artifactEdits = updated;
    await persist();
    return updated[String(key)];
  });
  channel('canvasWidth', async value => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 380 || value > 2400) {
      throw new Error('Choose a supported Canvas width.');
    }
    state.canvasWidth = value;
    await persist();
  });
  channel('proposeImageSave', async id => {
    if (!window || fixtureMode) return undefined;
    const { file, data } = await uploads.image(expectText(id, 32));
    const extension = file.mime === 'image/png' ? '.png' : '.jpg';
    const name = file.name.replace(/\.[^.]+$/, '') + extension;
    const result = await dialog.showSaveDialog(window, { title: 'Choose an export destination', defaultPath: name });
    if (result.canceled || !result.filePath) return undefined;
    const proposal = randomUUID();
    saveProposals.clear();
    saveProposals.set(proposal, { path: result.filePath, text: data });
    return { id: proposal, path: result.filePath };
  });
  channel('send', (id, input, value) => sendMessage(findThread(id), input, value));
}

async function sendMessage(thread: Thread, input: unknown, value?: unknown) {
  const text = expectText(input, 64_000, true).trim();
  if (sending.has(thread.id) || streams.has(thread.id)
      || thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) {
    throw new Error('Resolve the pending step first.');
  }
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Invalid message options.');
  const options = value as { workspaceFiles?: unknown; uploads?: unknown } | undefined;
  const connection = chatConnection(thread);
  sending.add(thread.id);
  try {
    const scope = thread.mode === 'chat' ? undefined : await taskWorkspace(thread);
    const files = options?.workspaceFiles ?? [];
    if (!Array.isArray(files) || files.length > 4 || (files.length && !scope)) throw new Error('Attach up to four workspace files.');
    const additions: string[] = [];
    for (const entry of files) {
      const name = expectText(entry, 4096);
      additions.push('Attachment ' + JSON.stringify(name) + ':\n' + await scope!.text(name, 24_000));
    }
    // Files and folders written as @path are attached for the model, within a shared size budget.
    let budget = 96_000;
    for (const name of scope ? mentionedPaths(text).filter(item => !files.includes(item)) : []) {
      try {
        const target = await scope!.resolve(name);
        const folder = Boolean(target.stat?.isDirectory());
        const body = folder
          ? (await scope!.list(name, 200)).map(entry => entry.path + (entry.kind === 'folder' ? '/' : '')).join('\n') || '(Empty folder)'
          : await scope!.text(name, Math.min(24_000, budget));
        if (body.length > budget) break;
        budget -= body.length;
        additions.push((folder ? 'Mentioned folder ' : 'Mentioned file ') + JSON.stringify(target.local || '.') + ':\n' + body);
      } catch (error) {
        if (/[./\\]/.test(name)) additions.push('Mentioned path ' + JSON.stringify(name) + ' could not be read: '
          + (error instanceof Error && !('code' in error) ? error.message : 'it does not exist in this folder.'));
      }
      if (budget < 500) break;
    }
    const attachments = uploads.drafts(options?.uploads, Boolean(thread.temporary));
    if (!text && !attachments.length) throw new Error('Write a message or add a file.');
    const message: Message = { id: randomUUID(), role: 'user', text: [text, ...additions].filter(Boolean).join('\n\n'),
      status: 'done', ...(attachments.length ? { attachments } : {}) };
    checkUploadBudget([...thread.messages, message]);
    if (!thread.messages.length) thread.title = (text.split(/\r?\n/)[0] || attachments[0]?.name || 'New chat').slice(0, 54);
    uploads.commit(attachments);
    appendTurn(thread, message);
    thread.updated = Date.now();
    thread.finished = false;
    thread.connectionId = connection.id;
    return await respond(thread, connection);
  } finally { sending.delete(thread.id); }
}

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};
function serveAssets() {
  const browserSession = session.defaultSession;
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.on('will-download', event => event.preventDefault());
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.resourceType === 'subFrame' ? canvasPreviews.has(details.url)
      : details.url.startsWith(origin + '/') || Boolean(attachmentImageUrl(details.url));
    callback({ cancel: !allowed });
  });
  protocol.handle('orbit-preview', request => canvasPreviews.handle(request.url, request.method));
  protocol.handle('orbit-file', async request => {
    const match = attachmentImageUrl(request.url);
    if (!match || request.method !== 'GET') return new Response(null, { status: 404 });
    try {
      const { data } = await uploads.image(match.id, match.thumbnail, match.extension);
      return new Response(new Uint8Array(data), { headers: {
        'Content-Type': match.extension === 'png' ? 'image/png' : 'image/jpeg',
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
  protocol.handle('orbit', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response(null, { status: 403 });
    const base = resolve(__dirname, '..', 'ui');
    const asset = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const location = resolve(base, asset);
    const difference = relative(base, location);
    const type = contentTypes[extname(location)];
    if (!type || difference.startsWith('..') || isAbsolute(difference)) return new Response(null, { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(location)), { headers: {
        'Content-Type': type,
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: orbit-file:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; frame-src orbit-preview:",
        'X-Content-Type-Options': 'nosniff',
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
}

function titleOverlay() {
  if (state.theme === 'midnight') return { color: '#000000', symbolColor: '#B3AA9C', height: 52 };
  return nativeTheme.shouldUseDarkColors
    ? { color: '#141312', symbolColor: '#B3AA9C', height: 52 }
    : { color: '#F8F5EF', symbolColor: '#5E574B', height: 52 };
}

function makeWindow() {
  const result = new BrowserWindow({
    ...savedBounds, useContentSize: true, minWidth: 800, minHeight: 600,
    show: false, backgroundColor: titleOverlay().color,
    icon: join(__dirname, '..', 'ui', 'orbit.ico'),
    titleBarStyle: 'hidden', titleBarOverlay: titleOverlay(),
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      spellcheck: false, navigateOnDragDrop: false, devTools: !app.isPackaged,
      offscreen: fixtureMode, backgroundThrottling: !fixtureMode,
    },
  });
  result.webContents.on('render-process-gone', () => {
    dictation.close();
    dictationSession = undefined;
    diagnostics?.record('renderer-exited');
  });
  result.on('close', () => { dictation.close(); dictationSession = undefined; });
  result.webContents.on('preload-error', () => diagnostics?.record('preload-failed'));
  result.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  result.webContents.on('will-navigate', event => event.preventDefault());
  result.webContents.on('will-frame-navigate', event => {
    if (event.isMainFrame || !canvasPreviews.has(event.url)) event.preventDefault();
  });
  result.webContents.on('will-redirect', event => event.preventDefault());
  result.webContents.on('will-attach-webview', event => event.preventDefault());
  if (!fixtureMode) {
    result.once('ready-to-show', () => result.show());
    result.on('resize', () => {
      clearTimeout(saveWindow);
      saveWindow = setTimeout(() => {
        if (result.isDestroyed() || result.isMaximized() || result.isMinimized()) return;
        const [width, height] = result.getContentSize();
        savedBounds = { width, height };
        void mkdir(app.getPath('userData'), { recursive: true }).then(() => writeFile(
          join(app.getPath('userData'), 'window.json'), JSON.stringify(savedBounds),
        )).catch(() => undefined);
      }, 350);
    });
  }
  return result;
}

async function zoomFixture() {
  state = fixtureData('dark', 'a11y-review');
  nativeTheme.themeSource = 'dark';
  window = makeWindow();
  await window.loadURL(origin + '/?fixture=a11y-review');
  window.webContents.setZoomFactor(2);
  window.webContents.debugger.attach();
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const result = await window.webContents.executeJavaScript(String.raw`(async () => {
    const wait = () => new Promise(resolve => setTimeout(resolve, 25));
    let review;
    for (let attempt = 0; attempt < 80 && !review; attempt++) {
      await wait();
      review = document.querySelector('[aria-label="Review decision"]');
    }
    if (!review || innerWidth !== 640 || innerHeight !== 400) return 'review or zoom';
    review.scrollIntoView({ block:'end' });
    const composer = document.querySelector('.composer');
    const controls = [...review.querySelectorAll('button')];
    const fits = element => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
        rect.top >= 0 && element.scrollWidth <= element.clientWidth + 1;
    };
    if (!composer || !fits(composer) || controls.length !== 3 || controls.some(button => !fits(button) || button.type !== 'button')) {
      return 'clipped composer or approval controls';
    }
    const zone = composer.closest('.composer-zone');
    if (!zone) return 'composer zone';
    const shade = getComputedStyle(zone, '::before');
    const fade = shade.content === 'none' ? 0 : parseFloat(shade.height) || 0;
    if (review.getBoundingClientRect().bottom > zone.getBoundingClientRect().top - Math.max(fade, 4) + 1) {
      return 'approval controls or focus outline behind composer';
    }
    const reject = controls[0];
    reject.focus();
    const style = getComputedStyle(reject);
    if (document.activeElement !== reject) return 'approval focus target';
    if (style.outlineStyle !== 'solid') return 'approval focus ring';
    return 'ok';
  })()`) as string;
  if (result !== 'ok') {
    process.stderr.write('Zoom fixture failed: ' + result + '.\n');
    throw new Error('Zoom verification failed.');
  }
  await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const image = await captureFixture(window);
  const output = resolve(app.getAppPath(), '.cache', 'tests');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'orbit-zoom2-review.png'), image);
  window.destroy();
  process.stdout.write('Approval and composer remained visible and focusable at zoom 2.0.\n');
  app.quit();
}

async function captureQuick(destination: string) {
  for (const theme of ['dark', 'light'] as const) {
    state = fixtureData(theme, 'empty');
    state.connections = state.connections.map(connection => connection.id === state.activeConnection
      ? { ...connection, name: 'Local model', model: 'Local model' } : connection);
    nativeTheme.themeSource = theme;
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=empty');
      const panel = await quickWindow.show(origin, true);
      if (!panel) throw new Error('Quick ask did not open.');
      const contents = panel.webContents;
      const waitFor = async (expression: string) => {
        for (let attempt = 0; attempt < 180; attempt++) {
          if (await contents.executeJavaScript(expression)) return;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Quick ask did not reach the expected state.');
      };
      await waitFor("document.querySelector('.quick-model')?.textContent.includes('Local model')");
      const guarded = await contents.executeJavaScript("window.orbit.create('plan').then(result => result.ok)");
      if (guarded) throw new Error('Quick ask reached an agent tool channel.');
      await contents.executeJavaScript("document.querySelector('textarea').focus()");
      await contents.insertText('What should I bring to a tide pool visit?');
      await waitFor("!!document.querySelector('.send-button:not(:disabled)')");
      await contents.executeJavaScript("document.querySelector('.send-button').click()");
      await waitFor("!!document.querySelector('.quick-panel .orbit-indicator')");
      await waitFor("!!document.querySelector('.quick-actions') && document.querySelector('.quick-content')?.textContent.includes('tide table')");
      await settleFixture(contents);
      await namedButtons(contents, 'Quick ask');
      const [width, height] = panel.getContentSize();
      if (width !== 640 || height < 72 || height > 480) throw new Error('Quick ask window did not fit its content.');
      const image = await captureFixture(panel, width, height);
      await writeFile(join(destination, 'quick-ask-' + (theme === 'dark' ? 'night' : 'paper') + '.png'), image);
      await contents.executeJavaScript("Array.from(document.querySelectorAll('.quick-actions button')).find(button => button.textContent === 'Open in Orbit').click()");
      const attempts = 80;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (await window.webContents.executeJavaScript("document.querySelector('.user-bubble')?.textContent.includes('tide pool visit')")) break;
        if (attempt === attempts - 1) throw new Error('Open in Orbit did not focus the saved chat.');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    } finally { quickWindow.close(); window.destroy(); window = undefined; }
  }
  process.stdout.write('Quick ask streamed, saved and opened a tool-free reply in both themes.\n');
}

async function screenshots() {
  globalThis.fetch = fixtureFetch;
  const qaFolder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
  await mkdir(qaFolder, { recursive: true });
  if (process.argv.includes('--orbit-d2-search-qa')) {
    state = fixtureData('dark', 'empty');
    state.threads.unshift(largeChat());
    nativeTheme.themeSource = 'dark';
    window = makeWindow();
    try {
      window.setContentSize(1000, 650);
      await window.loadURL(origin + '/?fixture=empty');
      const search = await verifyD2Search(window.webContents);
      process.stdout.write('D2 deep search: ' + JSON.stringify(search) + '\n');
    } finally { window.destroy(); window = undefined; }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-d2-qa')) {
    for (const theme of ['dark', 'light'] as const) {
      state = fixtureData(theme, 'canvas-code');
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1280, 800);
        await window.loadURL(origin + '/?fixture=canvas-code');
        const sidebar = await verifyD2Sidebar(window.webContents);
        const canvas = await verifyD2Canvas(window.webContents);
        await namedButtons(window.webContents, 'D2 artifact editor ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-artifact-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window));
        process.stdout.write(JSON.stringify({ theme, sidebar, canvas, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; canvasPreviews.clear(); }

      state = fixtureData(theme, 'plan-act');
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=plan-act');
        const work = await verifyD2Work(window.webContents);
        await namedButtons(window.webContents, 'D2 Work timeline ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-work-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window, 1000, 650));
        process.stdout.write(JSON.stringify({ theme, work, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; }

      state = fixtureData(theme, 'empty');
      state.threads.unshift(largeChat());
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=empty');
        const search = await verifyD2Search(window.webContents);
        await namedButtons(window.webContents, 'D2 deep search ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-search-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window, 1000, 650));
        process.stdout.write(JSON.stringify({ theme, search, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; }
    }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-draft-qa')) {
    state = fixtureData('dark', 'chat');
    nativeTheme.themeSource = 'dark';
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=chat');
      process.stdout.write('Draft QA: ' + await verifyDraftRetention(window.webContents) + '\n');
    } finally { window.destroy(); window = undefined; }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-scroll-qa')) {
    for (const theme of ['dark', 'light'] as const) {
      state = fixtureData(theme, 'empty');
      state.threads.unshift(largeChat());
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=long-chat');
        const result = await verifyJumpToLatest(window.webContents);
        await window.webContents.executeJavaScript("document.querySelector('.thread').scrollTop = 0");
        await waitFor(window.webContents, "Boolean(document.querySelector('[aria-label=\\\"Jump to latest message\\\"]'))");
        await settleFixture(window.webContents);
        const image = await captureFixture(window, 1000, 650);
        const name = 'jump-latest-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), image);
        process.stdout.write(JSON.stringify({ theme, ...result, screenshot: name }) + '\\n');
      } finally { window.destroy(); window = undefined; }
    }
    app.quit();
    return;
  }
  if (upgradeFixture) {
    window = makeWindow();
    try {
      const contents = window.webContents;
      await window.loadURL(origin + '/?fixture=whats-new');
      const dialog = "document.querySelector('.whats-new')";
      const ready = dialog + "?.querySelector('.primary') === document.activeElement";
      await waitFor(contents, ready);
      if (process.argv.includes('--orbit-damaged-upgrade')) {
        await waitFor(contents, "Boolean(document.querySelector('.history-notice')) && !" + dialog + "?.querySelector('.whats-new-intro')");
      } else {
        await waitFor(contents, dialog + "?.querySelector('.whats-new-intro')?.textContent === 'Your chats and settings came with you.'");
        await settleFixture(contents);
        const image = await captureFixture(window);
        const folder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
        await writeFile(join(folder, 'whats-new-' + (state.theme === 'light' ? 'paper' : 'night') + '.png'), image);
      }
      window.setContentSize(1000, 620);
      await waitFor(contents, `(() => {
        const list = document.querySelector('.whats-new ul');
        const button = document.querySelector('.whats-new .primary');
        return innerHeight === 620 && list.scrollHeight > list.clientHeight &&
          button.getBoundingClientRect().bottom < innerHeight;
      })()`);
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      const focused = "!" + dialog + " && document.activeElement === document.querySelector('.composer textarea')";
      await waitFor(contents, focused);
      await contents.executeJavaScript("document.querySelector('[aria-label=Settings]').click()");
      await waitFor(contents, "Boolean(document.querySelector('.whats-new-reopen'))");
      await contents.executeJavaScript("document.querySelector('.whats-new-reopen').click()");
      await waitFor(contents, ready);
      await contents.executeJavaScript(dialog + ".querySelector('.primary').click()");
      await waitFor(contents, focused);
    } finally { window.destroy(); window = undefined; }
    process.stdout.write("What's new focused its button, closed with Esc, reopened in Settings and returned to the composer.\n");
    app.quit();
    return;
  }
  if (historyFixture) {
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=damaged-history');
      await waitFor(window.webContents, "document.querySelector('.history-notice')?.textContent.includes(\"1 saved chat couldn't be read\")");
      await waitFor(window.webContents, "['First recovered chat', 'Second recovered chat'].every(title => [...document.querySelectorAll('.chat-history-title')].some(item => item.textContent.includes(title)))");
      if (!openedHistory?.keptCopy) throw new Error('The history copy is missing.');
      await settleFixture(window.webContents);
      const image = await captureFixture(window);
      const folder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
      await writeFile(join(folder, 'damaged-history-' + (state.theme === 'light' ? 'paper' : 'night') + '.png'), image);
    } finally { window.destroy(); window = undefined; }
    process.stdout.write('Damaged history kept both readable chats and a copy of the old file.\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-polish-access')) {
    const files = await attachmentFixtures(uploads);
    let buttonCount = 0;
    try {
      const audited = [...captureScreens, 'library', 'backups', 'personas', 'phone', 'setup-lm'] as const;
      for (const screen of audited) {
        const isCapture = (captureScreens as readonly string[]).includes(screen);
        state = fixtureData('dark', isCapture ? screen as FixtureScreen : 'empty', files);
        nativeTheme.themeSource = 'dark';
        window = makeWindow();
        try {
          await window.loadURL(origin + '/?fixture=' + screen);
          if (isCapture) await prepareCapture(window.webContents, screen as FixtureScreen, files);
          else await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 250))');
          buttonCount += await namedButtons(window.webContents, screen);
          if (screen === 'empty') await checkKeyboard(window.webContents);
        } finally { window.destroy(); window = undefined; await uploads.close(); }
      }
      state = fixtureData('dark', 'plan-act');
      window = makeWindow();
      try {
        window.setContentSize(800, 600);
        await window.loadURL(origin + '/?fixture=plan-act');
        window.webContents.setZoomFactor(2);
        await checkNarrowApproval(window.webContents);
      } finally { window.destroy(); window = undefined; }
    } finally { await uploads.removeChat([files.image, files.pdf]); }
    process.stdout.write('Named ' + buttonCount + ' rendered buttons across the app. Keyboard focus and 800×600 high contrast at 200% passed.\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-polish-size')) {
    state = fixtureData('dark', 'empty');
    state.threads.unshift(largeChat());
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=empty');
      process.stdout.write(JSON.stringify(await measureLargeChat(window.webContents)) + '\n');
    } finally { window.destroy(); window = undefined; await uploads.close(); }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-dictation-probe')) {
    const probe = await dictation.probe();
    process.stdout.write(JSON.stringify(probe) + '\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-a11y-0.2')) return zoomFixture();
  const destination = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
  await mkdir(destination, { recursive: true });
  const selection = process.argv.find(arg => arg.startsWith('--orbit-capture='))?.slice('--orbit-capture='.length);
  if (selection === 'quick-ask') { await captureQuick(destination); app.quit(); return; }
  const available = [...captureScreens, 'chat-zoom150'] as const;
  const screens: readonly FixtureScreen[] = selection ? available.filter(screen => screen === selection) : available;
  if (!screens.length) throw new Error('Unknown screenshot screen.');
  const files = await attachmentFixtures(uploads);
  try {
    for (const theme of ['dark', 'light'] as const) {
      for (const screen of screens) {
        if (screen === 'chat-zoom150' && theme !== 'dark') continue;
        state = fixtureData(theme, screen, files);
        nativeTheme.themeSource = theme;
        window = makeWindow();
        try {
          await window.loadURL(origin + '/?fixture=' + screen);
          window.webContents.setZoomFactor(screen === 'chat-zoom150' ? 1.5 : 1);
          await prepareCapture(window.webContents, screen, files);
          const image = await captureFixture(window);
          if (screen === 'compare') await verifyComparison(window.webContents, files);
          const name = screen + '-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
          await writeFile(join(destination, name), image);
          process.stdout.write(name + '\n');
        } catch (error) {
          process.stderr.write('Screenshot fixture ' + screen + ' failed: '
            + (error instanceof Error ? error.message : 'Unknown fixture error') + '\n');
          throw error;
        } finally {
          window.destroy();
          canvasPreviews.clear();
          await uploads.close();
        }
      }
    }
  } finally {
    await uploads.removeChat([files.image, files.pdf]);
  }
  app.quit();
}

async function settleFixture(contents: BrowserWindow['webContents']) {
  await contents.executeJavaScript('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
  await new Promise(resolve => setTimeout(resolve, 350));
}

async function captureFixture(browser: BrowserWindow, width = 1280, height = 800) {
  const contents = browser.webContents;
  const png = captureScale === 2
    ? await captureHiDpiFixture(contents, width, height)
    : (await new Promise<import('electron').NativeImage>((accept, reject) => {
      const timeout = setTimeout(() => reject(new Error('Orbit could not paint the fixture.')), 5000);
      contents.once('paint', (_event, _area, frame) => { clearTimeout(timeout); accept(frame); });
      contents.invalidate();
    })).toPNG();
  if (png.length < 24 || png.readUInt32BE(16) !== width * captureScale || png.readUInt32BE(20) !== height * captureScale) {
    const viewport: number[] = await contents.executeJavaScript('[innerWidth, innerHeight, devicePixelRatio]');
    throw new Error('Screenshot pixels ' + png.readUInt32BE(16) + ' by ' + png.readUInt32BE(20) +
      ' did not match ' + width + ' by ' + height + ' at scale ' + captureScale + '. Viewport: ' + viewport.join(', ') + '.');
  }
  return png;
}

async function captureHiDpiFixture(contents: BrowserWindow['webContents'], width: number, height: number) {
  const protocol = contents.debugger;
  const attached = protocol.isAttached();
  if (!attached) protocol.attach();
  try {
    await protocol.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    await settleFixture(contents);
    const scale: number = await contents.executeJavaScript('devicePixelRatio');
    if (scale !== 2) throw new Error('The fixture did not render at device scale factor 2.');
    const result: { data: string } = await protocol.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
    return Buffer.from(result.data, 'base64');
  } finally {
    await protocol.sendCommand('Emulation.clearDeviceMetricsOverride');
    if (!attached) protocol.detach();
  }
}

async function applyWhatsNewDecision(closed = false) {
  if (!openedHistory) return;
  const decision = whatsNewDecision(state.lastSeenVersion, app.getVersion(),
    openedHistory.hadSavedData, openedHistory.sessionOnly, closed);
  whatsNewPending = decision.show;
  if (decision.record) {
    state.lastSeenVersion = decision.record;
    await persist();
  }
}

async function ready() {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId('io.orcaonmars.orbit.desktop');
  serveAssets();
  if (!fixtureMode) {
    diagnostics = new DesktopDiagnostics(join(app.getPath('userData'), 'orbit.log'));
    diagnostics.record('desktop-started');
  }
  const dataPath = app.getPath('userData');
  if ((historyFixture || upgradeFixture) && (!isolatedProfile || !dataPath.startsWith(resolve(app.getAppPath(), '.cache') + '\\'))) {
    throw new Error('The profile fixtures require a disposable profile.');
  }
  const uploadTemp = isolatedProfile ? join(dataPath, 'temporary-uploads') : undefined;
  storage = new Storage(dataPath);
  uploads = new AttachmentStore(dataPath, bytes => {
    const dimensions = uploadImageDimensions(bytes);
    if (!dimensions || Math.max(dimensions.width, dimensions.height) > 2048) throw new Error('Invalid image.');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw new Error('Invalid image.');
    const { width, height } = image.getSize();
    const longest = Math.max(width, height);
    const thumbnail = image.resize(width >= height ? { width: Math.min(240, longest) } : { height: Math.min(240, longest) });
    return { width, height, thumbnail: thumbnail.toJPEG(80) };
  }, uploadTemp);
  openedHistory = !fixtureMode || historyFixture || upgradeFixture ? await storage.loadProfile() : undefined;
  state = openedHistory?.data ?? defaultData();
  await applyWhatsNewDecision().catch(() => undefined);
  for (const thread of state.threads) uploads.register(allTurns(thread).flatMap(message => message.attachments ?? []));
  for (const project of state.projects ?? []) uploads.register(project.files);
  if (!fixtureMode) await cleanTemporaryUploads(uploadTemp).catch(() => undefined);
  if (!fixtureMode) {
    try {
      const bounds = JSON.parse(await readFile(join(app.getPath('userData'), 'window.json'), 'utf8')) as { width: number; height: number };
      if (Number.isInteger(bounds.width) && Number.isInteger(bounds.height) && bounds.width >= 800 && bounds.width <= 16384 && bounds.height >= 600 && bounds.height <= 16384) savedBounds = bounds;
    } catch { /* Use default size for a new window. */ }
  }
  nativeTheme.themeSource = state.theme === 'midnight' ? 'dark' : state.theme;
  handleIpc();
  if (!fixtureMode) await startBridge().catch(() => undefined);
  if (fixtureMode) await screenshots();
  else {
    window = makeWindow();
    window.once('closed', () => { window = undefined; quickWindow.close(); app.quit(); });
    const options = state.quickAsk ?? quickDefault;
    if (!quickHotkey.apply(options)) {
      state.quickAsk = { ...options, enabled: false };
      quickNotice = quickConflict;
      await persist().catch(() => undefined);
    }
    const syncTitle = () => window?.setTitleBarOverlay(titleOverlay());
    nativeTheme.on('updated', syncTitle);
    syncTitle();
    await window.loadURL(origin + '/');
    if (state.zoom && zoomLevels.includes(state.zoom)) window.webContents.setZoomFactor(state.zoom);
  }
}

function mainFailure(event: DiagnosticEvent) {
  diagnostics?.record(event);
  if (fixtureMode) process.stderr.write('Orbit could not complete the screenshot fixture.\n');
  app.exit(1);
}

if (!fixtureMode && !app.requestSingleInstanceLock()) app.quit();
else {
  process.on('uncaughtException', () => mainFailure('main-uncaught'));
  process.on('unhandledRejection', () => mainFailure('main-rejected'));
  app.on('child-process-gone', () => diagnostics?.record('child-process-exited'));
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.on('window-all-closed', () => { if (!fixtureMode) app.quit(); });
  app.on('before-quit', event => {
    dictation.close();
    void bridge?.close().catch(() => undefined);
    quickHotkey.close();
    quickWindow.close();
    if (!uploads || closingUploads) return;
    event.preventDefault();
    closingUploads = true;
    canvasPreviews.clear();
    for (const stream of streams.values()) stream.abort();
    void Promise.allSettled([...uploadJobs, temporaryClosing]).then(() => uploads.close())
      .catch(() => undefined).finally(() => app.quit());
  });
  void app.whenReady().then(ready).catch(error => {
    if (fixtureMode && error instanceof Error) process.stderr.write('Fixture check: ' + error.message + '\n');
    mainFailure('startup-failed');
  });
}
