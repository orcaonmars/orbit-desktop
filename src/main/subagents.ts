import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Connection, Message, ToolCall, ToolName, ToolStep, Thread } from '../shared';
import { toolDefinitions, validateTool } from './tools';
import type { Workspace } from './workspace';

/**
 * Sub-agents are Markdown files with a small frontmatter block:
 *
 *   ---
 *   name: reviewer
 *   description: Reviews a change for bugs
 *   ---
 *   Instructions for the sub-agent.
 *
 * A sub-agent answers one task. It can never change files or run commands. When the task's own
 * settings allow reads without review, it may list, read and search the task folder itself;
 * otherwise the main agent passes it the context it needs.
 */

export interface SubAgent {
  name: string;
  description: string;
  body: string;
  source: 'personal' | 'workspace';
}

/** The task a delegated request was made in. Approving it later runs it only in that same task. */
export interface DelegationContext {
  workspace?: string;
  workspaceId?: string;
  mode: Thread['mode'];
  connectionId?: string;
}

/** What the task looks like when the owner decides: its context, and whether delegation is now off. */
export interface DelegationDecision extends DelegationContext { denied: boolean }

export function delegationContext(thread: Thread, connectionId: string | undefined): DelegationContext {
  return { workspace: thread.workspace, workspaceId: thread.workspaceId, mode: thread.mode, connectionId };
}

// Nothing persisted in history can start a delegated request. Approval consumes
// the original agent, prompt and model exactly once. Keys stay in protected storage.
const pending = new WeakMap<ToolStep, { agent: SubAgent; connection: Connection; task: string; context: DelegationContext }>();

export function stageDelegation(step: ToolStep, agent: SubAgent, connection: Connection, context: DelegationContext) {
  if (step.name !== 'delegate' || step.params.agent !== agent.name || typeof step.params.task !== 'string') {
    throw new Error('Choose a configured sub-agent to ask.');
  }
  step.params.model = connection.model;
  step.params.provider = connection.name;
  pending.set(step, { agent: { ...agent }, connection: { ...connection }, task: step.params.task, context: { ...context } });
}

export function consumeDelegation(step: ToolStep, current: DelegationDecision) {
  const request = pending.get(step);
  pending.delete(step);
  if (!request || request.task !== step.params.task || request.agent.name !== step.params.agent ||
      request.connection.model !== step.params.model || request.connection.name !== step.params.provider) {
    throw new Error('This request changed. Ask the sub-agent again.');
  }
  if (current.denied) throw new Error('Asking a sub-agent is turned off in Task controls.');
  const { context } = request;
  if (context.workspace !== current.workspace || context.workspaceId !== current.workspaceId ||
      context.mode !== current.mode || context.connectionId !== current.connectionId) {
    throw new Error('The task changed since this request. Ask the sub-agent again.');
  }
  return request;
}

/** Stop waiting even if a provider or late file read doesn't settle promptly. */
function untilAborted<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void Promise.resolve().then(() => {
      signal.throwIfAborted();
      return start();
    }).then(value => {
      if (signal.aborted) abort(); else resolve(value);
    }, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function validCallId(call: ToolCall) {
  return typeof call.id === 'string' && call.id.length > 0 && call.id.length <= 128 && !/[\u0000-\u001f\u007f]/.test(call.id)
    && typeof call.arguments === 'string' && call.arguments.length <= 24_000;
}

export const subAgentFolder = '.orbit/agents';
export const subAgentLimit = 16;
export const subAgentBytes = 24_000;
export const subAgentTaskLimit = 20_000;
export const subAgentAnswerLimit = 20_000;

const namePattern = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Reads one sub-agent file. Returns undefined when the file is not a valid sub-agent. */
export function parseSubAgent(fileName: string, text: string, source: SubAgent['source']): SubAgent | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.replace(/^﻿/, ''));
  if (!match) return undefined;
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator > 0) fields[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
  }
  const name = (fields.name ?? path.basename(fileName, path.extname(fileName))).toLowerCase();
  const description = (fields.description ?? '').slice(0, 300);
  const body = match[2].trim();
  if (!namePattern.test(name) || !description || !body) return undefined;
  return { name, description, body: body.slice(0, subAgentBytes), source };
}

/** Sub-agents from plugins, the owner's folder and the project folder. Later ones win: project, then personal, then plugin. */
export async function loadSubAgents(dataFolder: string, scope?: Workspace, plugins: readonly SubAgent[] = []): Promise<SubAgent[]> {
  const found = new Map<string, SubAgent>();
  for (const agent of plugins) found.set(agent.name, agent);
  for (const agent of await personalAgents(path.join(dataFolder, 'agents'))) found.set(agent.name, agent);
  if (scope) {
    let entries: { path: string; kind: string }[] = [];
    try { entries = await scope.list(subAgentFolder, subAgentLimit); } catch { entries = []; }
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.path.toLowerCase().endsWith('.md')) continue;
      try {
        const agent = parseSubAgent(path.basename(entry.path), await scope.text(entry.path, subAgentBytes), 'workspace');
        if (agent) found.set(agent.name, agent);
      } catch { /* A blocked or oversized file is left out. */ }
    }
  }
  return [...found.values()].slice(0, subAgentLimit);
}

async function personalAgents(folder: string): Promise<SubAgent[]> {
  let names: string[];
  try { names = (await readdir(folder)).filter(name => name.toLowerCase().endsWith('.md')).slice(0, subAgentLimit); }
  catch { return []; }
  const found: SubAgent[] = [];
  for (const name of names) {
    try {
      const location = path.join(folder, name);
      const stat = await lstat(location);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > subAgentBytes) continue;
      const agent = parseSubAgent(name, await readFile(location, 'utf8'), 'personal');
      if (agent) found.push(agent);
    } catch { /* An unreadable file is left out. */ }
  }
  return found;
}

/** The part of the system prompt that tells the main agent which sub-agents exist. */
export function subAgentNote(agents: readonly SubAgent[], reads = false) {
  if (!agents.length) return undefined;
  const list = agents.map(agent => `- ${agent.name}: ${agent.description}`).join('\n');
  const tools = reads ? 'Each one can list, read and search the task folder but cannot change anything, so name the files that matter'
    : 'Each one answers as a plain model call with no tools, so give it all the context it needs';
  return `Sub-agents you can hand a task to with the delegate tool. ${tools}:\n${list}`;
}

/** Model calls a sub-agent may make: up to this many rounds of reads, then one answer without tools. */
export const subAgentRounds = 6;
const subAgentReadLimit = 12_000;
export const subAgentContextLimit = 48_000;
const subAgentReadsPerTurn = 8;
export const activeReviewerLimit = 4;
let activeReviewers = 0;
export const subAgentReadTools = ['list_files', 'read_file', 'search_files'] as const satisfies readonly ToolName[];

type Ask = (messages: Message[], tools?: ReturnType<typeof toolDefinitions>) => Promise<{ content: string; calls: ToolCall[] }>;
type Read = (name: ToolName, params: ToolStep['params']) => Promise<string>;

/**
 * Runs one sub-agent task. With read tools it may look around the task folder for a few rounds;
 * each call is checked like any other tool call, and only the reads named here can run.
 */
export async function subAgentAnswer(ask: Ask, task: string, reads: readonly ToolName[], read: Read, signal: AbortSignal) {
  signal.throwIfAborted();
  if (activeReviewers >= activeReviewerLimit) throw new Error('All reviewer slots are busy. Wait for a reviewer to finish.');
  activeReviewers++;
  try { return await reviewAnswer(ask, task, reads, read, signal); }
  finally { activeReviewers--; }
}

async function reviewAnswer(ask: Ask, task: string, reads: readonly ToolName[], read: Read, signal: AbortSignal) {
  const messages: Message[] = [{ id: 'task', role: 'user', text: task.slice(0, subAgentTaskLimit) }];
  const permitted = subAgentReadTools.filter(name => reads.includes(name));
  const tools = permitted.length ? toolDefinitions('plan', 3).filter(tool => permitted.some(name => name === tool.function.name)) : undefined;
  let remaining = subAgentContextLimit;
  for (let round = 0; ; round++) {
    const final = !tools || !remaining || round >= subAgentRounds;
    const result = await untilAborted(signal, () => ask(messages, final ? undefined : tools));
    if (final || !result.calls.length) return result.content.trim().slice(0, subAgentAnswerLimit);
    const ids = new Set<string>();
    const requests: { call: ToolCall; checked?: ReturnType<typeof validateTool>; problem?: string }[] = [];
    for (const raw of result.calls.slice(0, subAgentReadsPerTurn)) {
      if (!validCallId(raw) || ids.has(raw.id)) continue;
      ids.add(raw.id);
      try {
        const checked = validateTool(raw.name, JSON.parse(raw.arguments), permitted);
        const args = JSON.stringify(checked.params);
        if (args.length > remaining) {
          requests.push({ call: { ...raw, arguments: '{}' }, problem: 'The read budget is used up.' });
          continue;
        }
        remaining -= args.length;
        requests.push({ call: { ...raw, arguments: args }, checked });
      } catch (error) {
        // Balance every retained ID without carrying malformed arguments into a future request.
        const name = typeof raw.name === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(raw.name) ? raw.name : 'unavailable_read';
        requests.push({ call: { id: raw.id, name, arguments: '{}' },
          problem: error instanceof Error ? error.message : 'The tool failed.' });
      }
    }
    if (!requests.length) throw new Error('The reviewer returned no usable read requests.');
    const narration = result.content.slice(0, Math.min(remaining, 2_000));
    remaining -= narration.length;
    messages.push({ id: 'answer-' + round, role: 'assistant', text: narration, toolCalls: requests.map(item => item.call) });
    for (const [index, { call, checked, problem }] of requests.entries()) {
      signal.throwIfAborted();
      let output: string;
      try {
        output = problem ?? (remaining && checked ? await untilAborted(signal, () => read(checked.name as ToolName, checked.params)) : 'The read budget is used up.');
      } catch (error) {
        signal.throwIfAborted();
        output = error instanceof Error ? error.message : 'The tool failed.';
      }
      const allowed = Math.min(remaining, subAgentReadLimit);
      const marker = '\n[Read shortened by Pagoda]';
      const text = allowed ? output.length <= allowed ? output : output.slice(0, Math.max(0, allowed - marker.length)) + marker.slice(0, allowed)
        : '[Read budget is used up]';
      remaining = Math.max(0, remaining - text.length);
      messages.push({ id: 'read-' + round + '-' + index, role: 'tool', text, toolId: call.id });
    }
  }
}
