import { setTimeout as wait } from 'node:timers/promises';
import type { FleetAgentNote, FleetApproval, FleetTask } from '../../fleet-types';
import { gitIn } from '../git';
import { linkOnTheWay } from '../links';
import { RpcConnection, acpLimits, AgentError, AgentReplyError, acpVersion, isObject, type AgentCommand } from './acp';
import { oneLine, choices, reviewRequest, type AgentReview } from './agent-request';

/** What Fleet does for an agent while it runs. */
export interface AgentHooks {
  /** Waits for a person. `signal` ends when the agent takes the request back. */
  ask(approval: FleetApproval, blocked: () => string | undefined, signal: AbortSignal): Promise<boolean>;
  note(note: Omit<FleetAgentNote, 'at'>): void;
  /** The last thing the agent said it is doing. */
  latest(text: string): void;
  /** Guidance the owner added since the last message, if any. */
  guidance(): string | undefined;
  /** Offer pending notes to a running turn. Only an acknowledged batch leaves the queue. Unsubscribe before the next turn. */
  onGuidance(send: (text: string) => Promise<boolean>): () => Promise<void>;
}
/** The answer to one request. Without `review` it is a no, and `reason` is there when Orbit's own rules said it. */
export interface GateAnswer { review?: AgentReview; reason?: string }
export interface AgentEnd { text: string; /** Why this isn't a finished task, in plain words. */ problem?: string }

const textLimit = 20_000, knownCalls = 50;
/** Lead reports are strict: preserve an oversize sentinel rather than accepting a truncated record. */
export const programText = (text: string, lead?: boolean) => lead ? text.slice(0, textLimit + 1) : text.slice(-textLimit);
const callParts = ['title', 'kind', 'content', 'locations', 'rawInput'];
type Json = Record<string, unknown>;

/** The reply, or the reason of the stop once the agent had its chance to end well. */
export async function untilStopped(reply: Promise<unknown>, signal: AbortSignal, stop: () => Promise<void>) {
  let abort!: () => void;
  const aborted = new Promise<true>(done => { abort = () => done(true); });
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    const result = await Promise.race([reply.then(value => ({ value })), aborted]);
    if (result !== true) return result.value;
    await stop();
    throw signal.reason;
  } finally { signal.removeEventListener('abort', abort); }
}

export function firstMessage(task: FleetTask, guidance?: string) {
  return [
    'You are carrying out one task in the current folder. It is a Git worktree made for this task. Work only inside it.',
    'Do not switch branches, commit, push or change Git settings. Orbit saves the files after the owner reviews them. Do not ask for credentials.',
    'Goal:\n' + task.goal,
    ...(task.turns.length ? ['An earlier session already worked in this folder and ended. Look at the files before you change anything.'] : []),
    ...(task.steered?.length ? ['Guidance from the owner, oldest first:\n' + task.steered.map(item => '- ' + item).join('\n')] : []),
    ...(guidance ? [guidance] : []),
  ].join('\n\n');
}

/**
 * Where every permission request of a running agent goes through: Orbit's rules first, then a person, one card at a time.
 * `read` gives the tool call once it is its turn. `open` says whether the agent is still at work on the task.
 */
export function permissionGate(task: FleetTask, hooks: AgentHooks, signal: AbortSignal, open: () => boolean) {
  let queue: Promise<unknown> = Promise.resolve(), asked = 0;
  const decide = async (read: () => Json | undefined | Promise<Json | undefined>, options: unknown, gone: AbortSignal): Promise<GateAnswer> => {
    const over = () => gone.aborted || signal.aborted || !open();
    if (over()) return {};
    let title = '';
    try {
      const call = await read();
      title = typeof call?.title === 'string' ? oneLine(call.title, 200) : '';
      if (!call) throw new Error('The request can’t be read.');
      const review = await reviewRequest(task, call, options);
      let yes = Boolean(review.allowed);
      if (review.approval) yes = await hooks.ask(review.approval, review.blocked, gone);
      else hooks.note({ title: review.title, answer: 'rule' });
      return yes && !over() ? { review } : {};
    } catch (error) {
      if (over()) return {};
      const reason = oneLine(error instanceof Error ? error.message : '', 300);
      hooks.note({ title, answer: 'refused', reason });
      return { reason };
    }
  };
  return (read: () => Json | undefined | Promise<Json | undefined>, options: unknown, gone: AbortSignal): Promise<GateAnswer> => {
    // An agent that never stops asking gets a plain no, without another line in the task.
    if (++asked > acpLimits.asks) return Promise.resolve({});
    const answer = queue.then(() => decide(read, options, gone));
    queue = answer;
    return answer;
  };
}

/**
 * Runs one agent on one task from start to end. When this settles, the agent and everything it started is gone. What the
 * agent says about its work is only text: `agentChanges` looks at the files.
 */
export async function runAgent({ task, command, signal, alive, hooks, version }: { task: FleetTask; command: AgentCommand; signal: AbortSignal; alive: () => void; hooks: AgentHooks; version: string }): Promise<AgentEnd> {
  const { name } = task.agent!, directory = task.workspace!;
  const calls = new Map<string, Json>();
  let session: string | undefined, working = false, text = '';
  const gate = permissionGate(task, hooks, signal, () => working);

  /** The tool call with what the agent said earlier. An update only has what changed. */
  const merged = (update: unknown): Json | undefined => {
    if (!isObject(update) || typeof update.toolCallId !== 'string') return;
    const found = Object.fromEntries(Object.entries(update).filter(([key, value]) => callParts.includes(key) && value !== undefined && value !== null));
    const call = { ...calls.get(update.toolCallId), ...found };
    calls.delete(update.toolCallId);
    calls.set(update.toolCallId, call);
    if (calls.size > knownCalls) calls.delete(calls.keys().next().value!);
    return call;
  };
  const refused = (options: unknown): Json => {
    // A cancelled task answers this way, whatever a person would have said.
    const reject = signal.aborted ? undefined : choices(options).reject;
    return { outcome: reject === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: reject } };
  };
  signal.throwIfAborted();
  const agent = new RpcConnection(command, directory, {
    name, alive,
    notification(method, params) {
      if (method !== 'session/update' || params.sessionId !== session || !working || !isObject(params.update)) return;
      const { update } = params;
      if (update.sessionUpdate === 'agent_message_chunk' && isObject(update.content) && update.content.type === 'text' && typeof update.content.text === 'string') {
        text = programText(text + update.content.text, task.group?.lead);
        hooks.latest(oneLine(text.slice(-300)));
      } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const call = merged(update);
        if (typeof update.title === 'string' && call) hooks.latest(oneLine(update.title));
      }
    },
    request(method, params, gone) {
      if (method !== 'session/request_permission') return;
      if (params.sessionId !== session) return Promise.resolve(refused(params.options));
      return gate(() => merged(params.toolCall), params.options, gone)
        .then(({ review }) => review ? { outcome: { outcome: 'selected', optionId: review.allow } } : refused(params.options));
    },
  });
  try {
    const hello = await agent.request('initialize', { protocolVersion: acpVersion, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'orbit-desktop', title: 'Orbit Desktop', version } }, signal, acpLimits.startMs);
    if (!isObject(hello) || hello.protocolVersion !== acpVersion) throw new AgentError(`${name} speaks another version of the Agent Client Protocol. Update ${name} or Orbit.`);
    const opened = await agent.request('session/new', { cwd: directory, mcpServers: [] }, signal, acpLimits.startMs);
    if (!isObject(opened) || typeof opened.sessionId !== 'string' || !opened.sessionId) throw new AgentError(`${name} did not open a session.`);
    session = opened.sessionId;
    let message = firstMessage(task, hooks.guidance());
    for (;;) {
      working = true;
      const turn = agent.request('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: message }] });
      const reply = await untilStopped(turn, signal, async () => {
        // Ask first, so it can finish what it is writing. Then it ends either way.
        agent.notify('session/cancel', { sessionId: session! });
        await Promise.race([turn.catch(() => {}), wait(acpLimits.graceMs)]);
      });
      working = false;
      const stop = isObject(reply) ? reply.stopReason : undefined;
      const problem = stop === 'end_turn' ? undefined : stop === 'refusal' ? `${name} declined to continue.`
        : stop === 'max_tokens' || stop === 'max_turn_requests' ? `${name} reached its own limit before it finished.`
        : stop === 'cancelled' ? `${name} stopped before it finished.` : `${name} ended in a way Orbit doesn’t know.`;
      const more = problem ? undefined : hooks.guidance();
      if (!more) return { text: task.group?.lead ? text : text.trim(), ...(problem ? { problem } : {}) };
      text = task.group?.lead ? '' : text + '\n\n';
      message = more;
    }
  } catch (error) {
    if (error instanceof AgentReplyError) {
      throw new AgentError(error.code === -32000 ? `${name} needs you to sign in. Start ${name} in a terminal, sign in there, then choose Resume.`
        : `${name} answered with error ${error.code}. Start ${name} in a terminal to check it, then choose Resume.`);
    }
    throw error;
  } finally {
    working = false;
    await agent.end();
  }
}

/** The files that really changed since `start`, by Git, whatever the agent says. `link` is a link that leads out of the copy. */
export async function agentChanges(root: string, start: string) {
  const git = gitIn(root), list = (output: string) => output.split('\0').filter(Boolean);
  const paths = [...new Set([...list(await git(['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', start, '--'])),
    ...list(await git(['ls-files', '--others', '--exclude-standard', '-z']))])].sort();
  return { paths, link: await linkOnTheWay(root, paths) };
}
export const headOf = async (root: string) => (await gitIn(root)(['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
