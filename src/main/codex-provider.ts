import { randomUUID } from 'node:crypto';
import type { CodexStatus, ToolCall } from '../shared';
import { installedCli, runCli, stopped, type InstalledCli } from './installed-cli';

const unavailable = 'Install the Codex CLI and restart Orbit, then sign in from Settings.';
const signIn = 'Sign in with ChatGPT in Settings before using this connection.';
const failed = 'The Codex CLI could not finish this reply. Check your sign-in, model and plan limits.';
const unreadable = 'The Codex CLI sent an unreadable reply. Update the CLI and try again.';

/** Only the CLI handles authentication. Never return its raw output (even for errors). */
export async function codexSignIn(cli: InstalledCli, signal: AbortSignal): Promise<CodexStatus> {
  let summary = '';
  const collect = (text: string) => { summary = (summary + text).slice(-4096); };
  const result = await runCli(cli, ['login', 'status'], AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    { stdout: collect, stderr: collect });
  if (/logged in (?:using|with) (?:an? )?api key/i.test(summary)) return 'other-login';
  if (/not logged in|not signed in/i.test(summary)) return 'signed-out';
  if (result === 0 && /^\s*logged in (?:using|with) chatgpt\b/im.test(summary)) return 'signed-in';
  return 'unknown';
}

export async function codexStatus(signal = new AbortController().signal): Promise<CodexStatus> {
  const cli = await installedCli('codex');
  return cli ? codexSignIn(cli, signal) : 'missing';
}

let login: Promise<CodexStatus> | undefined;
const shutdown = new AbortController();
export function stopCli() { shutdown.abort(); }

export function codexLogin() {
  // Multiple windows or repeated clicks must not start competing browser login flows.
  return login ??= (async (): Promise<CodexStatus> => {
    const cli = await installedCli('codex');
    if (!cli) return 'missing';
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(5 * 60_000)]);
    const code = await runCli(cli, ['login'], signal);
    if (code !== 0) throw new Error('Sign-in did not finish. Try again, or run codex login in a terminal.');
    return codexSignIn(cli, signal);
  })().finally(() => { login = undefined; });
}

type Tool = { function: { name: string; description: string; parameters: object } };
type Event = {
  type?: unknown;
  item?: { id?: string; type?: string; text?: string };
  usage?: { input_tokens?: number; output_tokens?: number };
};

export async function streamCodex(model: string, turns: object[], signal: AbortSignal, emit: (text: string) => void,
  system?: string, tools: Tool[] = []) {
  if (signal.aborted) throw stopped(signal);
  const cli = await installedCli('codex');
  if (!cli) throw new Error(unavailable);
  const active = AbortSignal.any([signal, shutdown.signal]);
  if (await codexSignIn(cli, active) !== 'signed-in') throw new Error(signIn);
  // Exec's tool events describe operations already started, not approval requests.
  // Don't grant the CLI a workspace or native executors. Instead ask for one Orbit
  // proposal and return it to the same validator/permission gates as other providers.
  const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
    '--sandbox', 'read-only', '-c', 'features.shell_tool=false', '-c', 'features.apps=false',
    '-c', 'features.plugins=false', '-c', 'features.multi_agent=false', '-c', 'web_search="disabled"'];
  if (model && model !== 'default') {
    if (!/^[a-z0-9][a-z0-9._:/-]{0,255}$/i.test(model)) throw new Error('Enter a valid model ID, or use default.');
    args.push('--model', model);
  }
  const input = [
    'Answer the latest user message in the following Orbit conversation. Do not use built-in tools or access this computer.',
    system,
    tools.length ? 'For an action, return exactly one fenced orbit-tool JSON block with keys name and arguments (an object). '
      + 'Orbit validates and approves it separately. Wait for its result. Allowed tools: ' + JSON.stringify(tools.map(t => t.function))
      : 'Reply with text only. No tools are available.',
    JSON.stringify(turns),
  ].filter(Boolean).join('\n\n');
  const calls: ToolCall[] = [];
  let content = '', pending = '', ended = false, tokens: number | undefined;
  let partial = '';
  const append = (text: string) => {
    if (!text) return;
    if (content.length + text.length > 1_000_000) throw new Error('The streamed reply exceeded the size limit.');
    content += text;
    emit(text);
  };
  const event = (line: string) => {
    if (!line.trim()) return;
    if (line.length > 2_000_000) throw new Error(unreadable);
    let value: Event;
    try { value = JSON.parse(line) as Event; } catch { throw new Error(unreadable); }
    if (!value || typeof value.type !== 'string' || ended) throw new Error(unreadable);
    if (value.type === 'error' || value.type === 'turn.failed') throw new Error(failed);
    if (value.type === 'turn.completed') {
      const { input_tokens: sent, output_tokens: received } = value.usage ?? {};
      if (typeof sent === 'number' && typeof received === 'number' && sent >= 0 && received >= 0
        && Number.isSafeInteger(sent + received)) tokens = sent + received;
      ended = true;
      return;
    }
    if (!value.type.startsWith('item.')) return;
    const item = value.item;
    if (!item || typeof item.type !== 'string') throw new Error(unreadable);
    if (['command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'collab_tool_call'].includes(item.type)) {
      throw new Error('The CLI tried to use its own tools. Only Orbit tool proposals are supported.');
    }
    if (item.type !== 'agent_message') return;
    if (value.type !== 'item.completed' && (tools.length || value.type !== 'item.updated')) return;
    if (typeof item.text !== 'string' || !item.text.startsWith(partial)) throw new Error(unreadable);
    let text = item.text;
    if (tools.length) {
      const proposal = /^```orbit-tool[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m.exec(text);
      if (proposal) {
        if (calls.length || (text.match(/^```orbit-tool\b/gm)?.length ?? 0) !== 1) throw new Error(unreadable);
        let call: { name?: unknown; arguments?: unknown };
        try { call = JSON.parse(proposal[1]); } catch { throw new Error(unreadable); }
        if (!call || Object.keys(call).some(key => key !== 'name' && key !== 'arguments') ||
          !tools.some(tool => tool.function.name === call.name) || typeof call.name !== 'string'
          || !call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments)
          || proposal[1].length > 262_144) throw new Error(unreadable);
        calls.push({ id: randomUUID(), name: call.name, arguments: JSON.stringify(call.arguments) });
        text = text.replace(proposal[0], '').trim();
      }
    }
    if (text && !partial && content) append('\n\n');
    append(text.slice(partial.length));
    partial = value.type === 'item.completed' ? '' : text;
  };
  const code = await runCli(cli, [...args, '-'], active, { input, stdout: chunk => {
    pending += chunk;
    let end: number;
    while ((end = pending.indexOf('\n')) !== -1) {
      event(pending.slice(0, end));
      pending = pending.slice(end + 1);
    }
    if (pending.length > 2_000_000) throw new Error(unreadable);
  } });
  if (active.aborted) throw stopped(active);
  if (code !== 0) throw new Error(failed);
  event(pending);
  if (!ended || partial) throw new Error('The CLI stream ended before the reply finished.');
  return { content, calls, tokens };
}
