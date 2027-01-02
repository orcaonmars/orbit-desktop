import { lookFor } from '../look';
import { createHash, randomUUID } from 'node:crypto';
import { relative } from 'node:path';
import type { ToolCall, ToolName, WorkspaceChange } from '../../shared';
import { notRun, separateCalls } from '../tool-calls';
import { editedKept, type FleetApproval, type FleetApprovalFlag, type FleetAutonomy, type FleetServer, type FleetTask } from '../../fleet-types';
import { actionProblem, checkBrowseUrl, controlActions, controlKey, controlLine, pageForModel, quietBrowserActions, siteOf,
  type BrowserAction, type PageControl, type PageRead } from '../browse';
import { reviewCommand, runApprovedCommand } from '../command';
import { applyChanges, previewWrite } from '../journal';
import { needsPerson } from '../danger';
import { reviewServerCommand, reviewSandboxCommand, runShellCommand, outputForModel, usesNetwork, type ShellReview } from '../shell';
import { commandsRunOn, prepareSandbox } from '../sandbox';
import { parseTool, validateTool } from '../tools';
import { requiresReview, Workspace } from '../workspace';
import { criticalEditReason } from './edit-review-policy';
import type { TurnOutcome } from './fleet';
import { markStep, type StepMark } from './monitor';
import { ServerFolder, ServerRefused } from './ssh';

/** Tools a fleet task may use. General shell commands always require separate review. */
export const fleetTools: ToolName[] = ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'run_command', 'ask_user', 'finish'];

const workspaceRules = [
  'You can read and change files in the owner\'s workspace folder. To use a tool, reply with exactly one orbit-tool block and nothing after it:',
  '```orbit-tool',
  '{"name": "read_file", "arguments": {"path": "src/index.ts"}}',
  '```',
  'Tools: list_files (path optional), read_file (path, start and end optional line numbers), search_files (pattern, path optional),',
  'edit_file (path, find, replace; find must match exactly once), write_file (path, text: the complete new file),',
];
const commandRule = 'run_command (command: one short command such as a build, test or git status).';
const noCommandRule = 'You can\'t run commands on this computer. When you finish, name the ones the owner should run.';
const toolRules = (commands: boolean) => [
  ...workspaceRules, commands ? commandRule : noCommandRule,
  'You can also call ask_user (question) and finish (summary).',
  'Wait for each tool result before you continue. Changes may wait for the owner\'s approval first.',
  'When the goal is complete, use finish. Never ask for credentials.',
].join('\n');
export const fleetToolRules = toolRules(true);

/**
 * The private browser, shared with chats and handed in by the app, so this file never loads Electron. Each task has its
 * own browser with its own empty session, and every guard of the chat browser applies.
 */
export interface FleetBrowser {
  open(owner: string, url: string, signal: AbortSignal | undefined, newTab: boolean): Promise<PageRead>;
  act(owner: string, action: BrowserAction, ref: number | undefined, text: string, submit: boolean, expected: string | undefined,
    signal: AbortSignal | undefined, tab?: number): Promise<PageRead | undefined>;
  page(owner: string): { control(ref: number): PageControl | undefined; url(): string } | undefined;
  close(owner: string): void;
}

const browseNames: ToolName[] = ['ask_user', 'finish'];

/** The tools a task may use: workspace tools with a folder, and the browser when the owner let it open web pages. */
export function fleetToolNames(task: Pick<FleetTask, 'workspace' | 'server' | 'group' | 'reviewAfterPage'>, browsing: boolean): string[] {
  if (task.group?.readOnly) return task.workspace && !browsing ? ['list_files', 'read_file', 'search_files', 'ask_user', 'finish'] : [];
  if (task.group) return task.workspace && !browsing
    ? ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'ask_user', 'finish'] : [];
  const names: string[] = task.workspace || task.server ? [...fleetTools] : browsing ? [...browseNames] : [];
  const tools = browsing ? [...names, 'browse_page', 'browser_action'] : names;
  return task.reviewAfterPage ? tools.filter(name => name !== 'ask_user' && name !== 'finish') : tools;
}

/** The tools a model is told about. A PC that can't run commands doesn't offer them, but a server still can. */
export function offeredTools(task: Parameters<typeof fleetToolNames>[0], browsing: boolean, platform = process.platform): string[] {
  const names = fleetToolNames(task, browsing);
  return task.server || commandsRunOn(platform) ? names : names.filter(name => name !== 'run_command');
}

/** What `run_command` is for a task on a server. */
export const serverCommandTool = 'Propose one single-line sh command to run in the task folder on the server, such as a build, test or git command. The owner reviews it before it runs. It cannot use administrator rights.';

/** Said to every worker that can run commands, however it calls its tools. */
export function runtimeRules(task: Pick<FleetTask, 'workspace' | 'server' | 'worktree' | 'group' | 'environment'>, names: string[] = [], platform = process.platform): string[] {
  if (task.server) return ['Your folder is on another computer, a server. Commands start in that folder with sh, not PowerShell, and every program a command leaves running is stopped when the command ends. '
    + 'Use paths inside the folder. The owner reviews each command and each change first.'];
  if (!task.workspace || task.group) return [];
  if (!commandsRunOn(platform)) return [noCommandRule];
  return ['Other tasks may run at the same time. If a command starts a server, use the port in $env:PORT, which is yours alone.'
    + (task.worktree ? ' Put databases and other files that don\'t belong in the project in $env:ORBIT_DATA.' : '')
    + (!task.worktree ? '' : task.environment?.setup === 'done' ? ' You work in a fresh copy of the project. The owner\'s setup commands already ran in it.'
      : ' You work in a fresh copy of the project: install its packages here before a command that needs them, and never use another copy\'s.')
    + (names.length ? ' Programs you start also get these variables: ' + names.join(', ') + '.' : '')
    + (task.environment?.services?.length ? ' The owner\'s services for this task: ' + task.environment.services.map(item => item.command + (item.state === 'running' ? ' (running)' : ' (ended, tell the owner if you need it)')).join('; ') + '. Don\'t start or stop them.' : '')];
}

/** Tool rules for models that send tools as text. */
export function fleetRules(task: Pick<FleetTask, 'workspace' | 'server' | 'reviewAfterPage'>, browsing: boolean, platform = process.platform): string[] {
  const commands = Boolean(task.server) || commandsRunOn(platform);
  if (task.reviewAfterPage) return [
    ...(task.workspace || task.server ? [...workspaceRules, commands ? commandRule : noCommandRule] : []),
    ...(browsing ? [fleetBrowseRules] : []),
    'Every further tool needs separate approval. Use one orbit-tool block per turn. When done, answer in plain text and end with STATUS: DONE.',
  ];
  if (task.workspace || task.server) return [toolRules(commands), ...(browsing ? [fleetBrowseRules] : [])];
  if (!browsing) return [];
  return [['To use a tool, reply with exactly one orbit-tool block and nothing after it:', '```orbit-tool',
    '{"name": "browse_page", "arguments": {"url": "https://example.com/"}}', '```',
    'Tools: ask_user (question), finish (summary).', fleetBrowseRules, 'Wait for each tool result before you continue. When the goal is complete, use finish.'].join('\n')];
}

const fleetBrowseRules = 'Web tools: browse_page (url, new_tab optional), browser_action (action: click, type, select, wait, scroll_down, scroll_up, back, switch_tab or close; '
  + 'element: a control number; text; submit; tab). Opening pages, clicks, typing and choices may wait for the owner\'s approval first.';

/** The browser of one fleet task. */
export const browserOwner = (task: Pick<FleetTask, 'id'>) => 'fleet:' + task.id;

export interface StepContext {
  task: FleetTask;
  /** The model's reply for this turn. */
  text: string;
  calls?: ToolCall[];
  /** Folder where checkpoints for applied changes are kept. */
  userData: string;
  signal: AbortSignal;
  /** Present when the task may open web pages and web pages are on in Settings. */
  browser?: FleetBrowser;
  beforeEffect?: () => Promise<void>;
}

export interface StepOutcome extends TurnOutcome {
  /** Replaces the stored reply text, for example to add the finish marker. */
  text?: string;
}

/** A copy stays where Pagoda made it. Moved away and linked back, it would still be the same folder on disk. */
export async function openFolder(task: FleetTask) {
  const workspace = await Workspace.open(task.workspace!, task.workspaceId);
  if ((task.worktree || task.group) && relative(task.workspace!, workspace.directory)) throw new Error('The workspace folder changed. Reopen it in a new task.');
  return workspace;
}

/** What the model hears about a command that Fleet never runs. */
function refusedCommand({ blocked, risks }: ShellReview) {
  if (!blocked && !risks?.length) return;
  const person = risks?.some(needsPerson);
  return 'Fleet cannot run that command. ' + (blocked || risks?.join('. ')) + (person ? '. Only the owner can run it.' : '')
    + (blocked || person ? ' Continue another way, or finish and say what is left for the owner.' : '');
}

const describeError = (error: unknown) => error instanceof Error ? error.message.slice(0, 500) : 'The step failed.';
function changeDetail(change: WorkspaceChange) {
  return ['Before', change.before ?? '(new file)', '', 'After', change.after ?? '(removed)'].join('\n');
}

/**
 * Whether edits run without a review, except for sensitive files. A lead worker edits its own copy. Nothing there reaches
 * the owner's branch without a separate review. On a server Pagoda keeps no earlier version, so every edit there waits.
 */
export const editsWithoutAsking = (task: Pick<FleetTask, 'server' | 'group' | 'autonomy'>) => !task.server && (!task.group || Boolean(task.group.lead)) && task.autonomy === 'auto';

/** Counts each file once, however often the task edits it. */
export function noteEdit(task: FleetTask, { path }: WorkspaceChange) {
  if (!task.edited?.includes(path)) task.edited = [...(task.edited ?? []), path].slice(0, editedKept);
}

/** Runs the single tool call in a turn's reply. Reads run now; changes and commands wait unless the task is automatic. */
export async function runStep(context: StepContext): Promise<StepOutcome> {
  let call: { name: string; params: object } | undefined;
  const outcome = await takeStep(context, value => { call = value; });
  // Waiting for a page is meant to be repeated.
  if (!call || outcome.toolResult === undefined || (call.name === 'browser_action' && (call.params as { action?: unknown }).action === 'wait')) return outcome;
  return { ...outcome, step: markStep(call.name, call.params, outcome.toolResult) };
}

/** The calls of one reply, and the results so far in the same order. It waits in memory while one of them needs the owner. */
export interface CallBatch { calls: ToolCall[]; outputs: string[]; steps: StepMark[]; unreadable: ReadonlySet<string> }

export function callBatch(calls: readonly ToolCall[]): CallBatch {
  return { ...separateCalls(calls), outputs: [], steps: [] };
}

/**
 * Runs the calls of one reply that have no result yet, in order. Each is checked and reviewed like a single call. Reads
 * next to each other run side by side. When one needs the owner, the rest wait for the answer.
 */
export async function runCalls(context: Omit<StepContext, 'text' | 'calls'>, batch: CallBatch): Promise<StepOutcome> {
  const { task, signal } = context;
  let pageResult = false;
  while (batch.outputs.length < batch.calls.length) {
    signal.throwIfAborted();
    const left = batch.calls.slice(batch.outputs.length), [call] = left;
    if (batch.unreadable.has(call.id)) { batch.outputs.push(notRun.unreadable); continue; }
    if (call.name === 'finish') { batch.outputs.push(notRun.finish); continue; }
    const other = left.findIndex(item => !isRead(item.name) || batch.unreadable.has(item.id));
    const group = task.reviewAfterPage || task.server || !isRead(call.name) ? [call] : left.slice(0, other < 0 ? left.length : other);
    for (const outcome of await Promise.all(group.map(item => runStep({ ...context, text: '', calls: [item] })))) {
      if (outcome.approval || outcome.question !== undefined) return { ...outcome, batch };
      batch.outputs.push(outcome.toolResult ?? '');
      if (outcome.step) batch.steps.push(outcome.step);
      // What comes after a page in the same reply needs a review, as it would in the next one.
      if (outcome.pageResult) pageResult = task.reviewAfterPage = true;
    }
    // That step is over. A later one that can't start must not look like an interrupted change.
    delete task.effectInFlight;
  }
  return { toolResult: '', batch, ...(pageResult ? { pageResult } : {}) };
}

async function takeStep(context: StepContext, taken: (call: { name: string; params: object }) => void): Promise<StepOutcome> {
  const { task, browser } = context;
  const allowed = offeredTools(task, Boolean(browser));
  if (!allowed.length) return {};
  let call: ReturnType<typeof parseTool>;
  try {
    call = parseTool(context.text, context.calls ?? [], allowed);
  } catch (error) {
    return { toolResult: 'Your tool call could not be used: ' + describeError(error) };
  }
  if (!call) return {};
  taken(call);
  const params = call.params;
  try {
    if (call.name === 'ask_user') return { question: String(params.question) };
    if (call.name === 'finish') {
      browser?.close(browserOwner(task));
      return { text: String(params.summary) + '\nSTATUS: DONE' };
    }
    if ((call.name === 'browse_page' || call.name === 'browser_action') && browser) return await browseStep(task, browser, call.name, params, context.signal, context.beforeEffect);
    if (!task.workspace && !task.server) return { toolResult: 'That tool is not available to this task.' };
    if (isRead(call.name)) {
      if (task.reviewAfterPage) return { approval: { id: randomUUID(), kind: call.name,
        ...readReview(call.name, params), params, requestedAt: Date.now() } };
      return { toolResult: await readWorkspace(task, call.name, params, context.signal) };
    }
    const workspace = task.server ? new ServerFolder(task.server, context.signal) : await openFolder(task);
    switch (call.name) {
      case 'write_file':
      case 'edit_file': {
        const change = await preview(workspace, call.name, params);
        const summary = (call.name === 'write_file' ? 'Write ' : 'Edit ') + String(params.path) + (task.server ? ' on ' + task.server.host : '');
        // change.path is the workspace-checked relative path, never the model's spelling of it.
        // A plan task's workspace is one folder of the project, so judge the path from the project root.
        const projectPath = task.group ? task.group.scope + '/' + change.path : change.path;
        const critical = criticalEditReason(projectPath);
        if (!task.reviewAfterPage && workspace instanceof Workspace && editsWithoutAsking(task) && !requiresReview(projectPath) && !critical) {
          await context.beforeEffect?.();
          context.signal.throwIfAborted();
          await apply(workspace, context.userData, task.id, [change]);
          noteEdit(task, change);
          return { toolResult: 'Updated ' + String(params.path) + '.' };
        }
        return { approval: approvalFor(call.name, summary, change, params, [...(critical ? [critical] : []), ...(task.server ? ['server' as const] : [])]), toolResult: undefined };
      }
      case 'run_command': {
        const command = String(params.command);
        if (workspace instanceof ServerFolder) {
          const refused = refusedCommand(reviewServerCommand(command, workspace.server.path));
          return refused ? { toolResult: refused } : { approval: { id: randomUUID(), kind: 'run_command', summary: 'Run a command on ' + workspace.server.host,
            detail: command, params: { command }, requestedAt: Date.now(), ...flagged([...(usesNetwork(command) || params.network === 'yes' ? ['network' as const] : []), 'server']) } };
        }
        const review = reviewCommand(command);
        if (!review.command) {
          const refused = refusedCommand(reviewSandboxCommand(command, workspace.directory));
          if (refused) return { toolResult: refused };
          return { approval: { id: randomUUID(), kind: 'run_command', summary: 'Review a PowerShell command',
            detail: command, params: { command }, requestedAt: Date.now(), ...flagged(usesNetwork(command) || params.network === 'yes' ? ['network'] : []) } };
        }
        return { approval: { id: randomUUID(), kind: 'run_command', summary: 'Run a workspace inspection',
          detail: command, params, requestedAt: Date.now() } };
      }
      default:
        return { toolResult: 'That tool is not available to Fleet.' };
    }
  } catch (error) {
    // Once an action starts, an error is not proof that nothing happened.
    if (task.effectInFlight) throw error;
    return { toolResult: 'The tool could not run: ' + describeError(error) };
  }
}

type ReadTool = 'list_files' | 'read_file' | 'search_files';
function isRead(name: string): name is ReadTool {
  return name === 'list_files' || name === 'read_file' || name === 'search_files';
}

function readReview(kind: ReadTool, params: FleetApproval['params']) {
  const path = String(params.path ?? '.');
  if (kind === 'list_files') return { summary: 'List files in a folder', detail: path };
  if (kind === 'search_files') return { summary: 'Search files in a folder', detail: path + '\nSearch for ' + params.pattern };
  const range = params.start || params.end ? '\nLines ' + (params.start ?? 1) + ' to ' + (params.end ?? 'the end') : '';
  return { summary: 'Read a file', detail: path + range };
}

async function readWorkspace(task: FleetTask, kind: ReadTool, params: FleetApproval['params'], signal: AbortSignal) {
  const workspace = task.server ? new ServerFolder(task.server, signal) : await openFolder(task);
  signal.throwIfAborted();
  return lookFor(workspace, kind, params);
}

/** Carries out a step the owner approved. The result goes back to the model. */
export async function executeApproval(task: FleetTask, approval: FleetApproval, userData: string, signal: AbortSignal,
  browser?: FleetBrowser, onChange?: (change: WorkspaceChange) => void, port?: () => Promise<number | undefined>, variables?: () => Promise<Record<string, string>>): Promise<string> {
  if (task.group && !['write_file', 'edit_file'].includes(approval.kind)) throw new Error('That operation is not in this plan.');
  if (approval.kind === 'browse_page' || approval.kind === 'browser_action') {
    if (!browser) throw new Error('Web pages are turned off for this task or in Settings.');
    return runBrowse(task, browser, approval.kind, approval.params, signal);
  }
  if (isRead(approval.kind)) {
    const { params } = validateTool(approval.kind, approval.params, [approval.kind]);
    const review = readReview(approval.kind, params);
    if (!task.reviewAfterPage || (!task.workspace && !task.server) || review.summary !== approval.summary || review.detail !== approval.detail) {
      throw new Error('This file request needs a new review.');
    }
    return readWorkspace(task, approval.kind, params, signal);
  }
  if (task.server) return serverStep(task.server, approval, signal, onChange);
  if (!task.workspace) throw new Error('This task has no workspace.');
  const workspace = await openFolder(task);
  signal.throwIfAborted();
  if (approval.kind === 'run_command') {
    if (approval.detail !== approval.params.command) throw new Error('This command needs a new review.');
    const review = reviewCommand(String(approval.params.command));
    if (!review.command) {
      const command = String(approval.params.command);
      const shell = reviewSandboxCommand(command, workspace.directory);
      if (command !== approval.detail || shell.blocked || shell.risks?.length) throw new Error('This command needs a new review.');
      const sandbox = { ...await prepareSandbox(userData, workspace.directory, workspace.id), copy: Boolean(task.worktree), port: await port?.(), variables: await variables?.() };
      const result = await runShellCommand(workspace.directory, command, signal, () => {}, undefined, undefined, sandbox);
      return 'Command ' + result.state + '.\n' + outputForModel(result.output, undefined, result.omitted);
    }
    const result = await runApprovedCommand(workspace, review.command, signal, () => undefined);
    return 'Command ' + result.state + '.\n' + (result.output || '(No output)') + (result.truncated ? '\n[Output capped]' : '');
  }
  if (approval.kind === 'agent') throw new Error('Only the running agent can do this.');
  const change = await preview(workspace, approval.kind, approval.params);
  if (approval.digest !== changeDigest(change) || approval.detail !== changeDetail(change)) throw new Error('The file changed after review. Request a new preview.');
  signal.throwIfAborted();
  await apply(workspace, userData, task.id, [change]);
  onChange?.(change);
  return 'Updated ' + String(approval.params.path) + '.';
}

/** A lost connection throws, because the step may have happened. When the server clearly said no, the model hears why. */
async function serverStep(server: FleetServer, approval: FleetApproval, signal: AbortSignal, onChange?: (change: WorkspaceChange) => void): Promise<string> {
  const folder = new ServerFolder(server, signal);
  try {
    if (approval.kind === 'run_command') {
      const command = String(approval.params.command), { blocked, risks } = reviewServerCommand(command, server.path);
      if (command !== approval.detail || blocked || risks?.length) throw new Error('This command needs a new review.');
      const result = await folder.command(command);
      return 'Command ' + result.state + (result.state === 'failed' ? ' with exit code ' + result.exitCode : '') + '.\n' + (outputForModel(result.output) || '(No output)');
    }
    if (approval.kind !== 'write_file' && approval.kind !== 'edit_file') throw new Error('That step is not available on a server.');
    const change = await preview(folder, approval.kind, approval.params);
    if (approval.digest !== changeDigest(change) || approval.detail !== changeDetail(change)) throw new ServerRefused('The file changed after review. Request a new preview.');
    await folder.write(change);
    onChange?.(change);
    return 'Updated ' + String(approval.params.path) + '.';
  } catch (error) {
    if (error instanceof ServerRefused && !signal.aborted) return 'The step did not run. ' + error.message;
    throw error;
  }
}

/** Opening pages may be automatic. Every interaction with a control waits for review. */
async function browseStep(task: FleetTask, browser: FleetBrowser, name: 'browse_page' | 'browser_action', params: Record<string, string | number>,
  signal: AbortSignal, beforeEffect?: () => Promise<void>): Promise<StepOutcome> {
  const ask = task.reviewAfterPage || task.browse !== 'allow';
  if (name === 'browse_page') {
    const checked = checkBrowseUrl(String(params.url));
    if ('error' in checked) return { toolResult: checked.error };
    const page = { url: checked.url, ...(params.new_tab === 'yes' ? { new_tab: 'yes' } : {}) };
    if (!ask) {
      await beforeEffect?.();
      return { toolResult: await runBrowse(task, browser, name, page, signal), pageResult: true };
    }
    return { approval: { id: randomUUID(), kind: name, summary: 'Open a web page' + (page.new_tab ? ' in a new tab' : ''), detail: checked.url,
      params: page, requestedAt: Date.now() } };
  }
  const action = String(params.action) as BrowserAction;
  if (action === 'screenshot') return { toolResult: 'Screenshots require a local Act task and a separate preview on the PC.' };
  const open = browser.page(browserOwner(task));
  if (!open) return { toolResult: 'No page is open in this task. Open one with browse_page first.' };
  let step: Record<string, string | number> = { ...params, site: siteOf(open.url()) };
  if (controlActions.includes(action)) {
    const control = open.control(Number(params.element));
    if (!control) return { toolResult: 'There is no control ' + params.element + ' in the latest reading. Read the page again.' };
    const problem = actionProblem(action, control);
    if (problem) return { toolResult: problem };
    // The approval names the exact control, and the step only runs on that same control.
    step = { ...step, label: controlLine(control), key: controlKey(control, open.url(), action, String(params.text ?? ''), params.submit === 'yes') };
  }
  if (quietBrowserActions.includes(action)) {
    if (!task.reviewAfterPage) return { toolResult: await runBrowse(task, browser, name, step, signal), pageResult: true };
    const summary = action === 'switch_tab' ? 'Switch to tab ' + params.tab
      : action === 'wait' ? 'Wait for the page' : action === 'back' ? 'Go back a page'
      : action === 'close' ? 'Close this tab' : action === 'scroll_up' ? 'Scroll up' : 'Scroll down';
    return { approval: { id: randomUUID(), kind: name, summary, requestedAt: Date.now(), params: step,
      detail: String(step.site) + (action === 'wait' && params.text ? '\n' + params.text : '') } };
  }
  const verb = action === 'type' ? 'Type on ' : action === 'select' ? 'Choose on ' : 'Click on ';
  return { approval: { id: randomUUID(), kind: name, summary: verb + step.site, requestedAt: Date.now(), params: step,
    detail: String(step.label) + (action === 'type' || action === 'select' ? '\n' + String(params.text ?? '') : '') + (params.submit === 'yes' ? '\nThen presses Enter.' : '') } };
}

async function runBrowse(task: FleetTask, browser: FleetBrowser, name: 'browse_page' | 'browser_action', params: Record<string, string | number>, signal: AbortSignal) {
  signal.throwIfAborted();
  const owner = browserOwner(task);
  if (name === 'browse_page') return pageForModel(await browser.open(owner, String(params.url), signal, params.new_tab === 'yes'));
  const action = String(params.action) as BrowserAction;
  if (controlActions.includes(action)) {
    const open = browser.page(owner);
    const control = open?.control(Number(params.element));
    if (!open || !control || params.site !== siteOf(open.url()) || params.label !== controlLine(control) ||
        params.key !== controlKey(control, open.url(), action, String(params.text ?? ''), params.submit === 'yes')) {
      throw new Error('This page needs a new review.');
    }
  } else if (!quietBrowserActions.includes(action)) throw new Error('Unknown page action.');
  else if (task.reviewAfterPage) {
    const open = browser.page(owner);
    if (!open || params.site !== siteOf(open.url())) throw new Error('This page needs a new review.');
  }
  const page = await browser.act(owner, action, typeof params.element === 'number' ? params.element : undefined,
    String(params.text ?? ''), params.submit === 'yes', typeof params.key === 'string' ? params.key : undefined, signal,
    typeof params.tab === 'number' ? params.tab : undefined);
  return page ? pageForModel(page) : 'Closed the last tab.';
}

async function preview(workspace: Workspace | ServerFolder, kind: 'write_file' | 'edit_file', params: Record<string, string | number>) {
  if (workspace instanceof ServerFolder) return kind === 'edit_file' ? workspace.preview(String(params.path), String(params.replace), String(params.find))
    : workspace.preview(String(params.path), String(params.text));
  if (kind === 'edit_file') return previewWrite(workspace, String(params.path), String(params.replace), String(params.find));
  return previewWrite(workspace, String(params.path), String(params.text));
}

async function apply(workspace: Workspace, userData: string, taskId: string, changes: WorkspaceChange[]) {
  await applyChanges(workspace, userData, taskId, randomUUID(), changes);
}

function changeDigest(change: WorkspaceChange) {
  return createHash('sha256').update(JSON.stringify([change.path, change.before, change.after])).digest('hex');
}

function flagged(flags: FleetApprovalFlag[]) {
  return flags.length ? { flags } : {};
}

function approvalFor(kind: 'write_file' | 'edit_file', summary: string, change: WorkspaceChange, params: Record<string, string | number>,
  flags: FleetApprovalFlag[] = []): FleetApproval {
  return { id: randomUUID(), kind, summary, detail: changeDetail(change), digest: changeDigest(change), params, requestedAt: Date.now(), ...flagged(flags) };
}

/** Autonomy values are checked here so a malformed stored value never enables automatic changes. */
export function autonomyOf(value: unknown): FleetAutonomy {
  return value === 'auto' ? 'auto' : 'review';
}
