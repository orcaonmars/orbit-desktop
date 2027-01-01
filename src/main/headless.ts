import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { join, resolve } from 'node:path';
import type { FleetSnapshot, FleetTask } from '../fleet-types';
import { isKeylessProvider } from '../shared';
import { pageProposal, publicPage, matchesPageReview } from './page-scope';

export interface HeadlessArgs {
  goal: string;
  model?: string;
  provider?: string;
  folder?: string;
  turns?: number;
  hours?: number;
  output?: string;
  auto: boolean;
  readPage?: string;
  allowOrigin?: string;
  interactive?: boolean;
}

export const headlessHelp = [
  'Usage: Orbit --task "<goal>" --model <model> [options]',
  '',
  'Runs one Fleet task without opening a window. It uses keys from Settings > Fleet keys, then saved model connections if needed. LM Studio, Ollama and a signed-in ChatGPT CLI need no key.',
  '',
  '  --model <name>       Model to use, as the provider lists it (optional for codex)',
  '  --provider <name>    openai, anthropic, google, openrouter, mistral, groq, deepseek, custom, lmstudio, ollama, codex or any (default any)',
  '  --folder <path>      Folder the task may read; changes wait for approval unless --auto',
  '  --auto               Apply changes in the folder without asking; every command still waits for approval',
  '  --read-page <url>    Read one public https page, without a folder or interactive controls',
  '  --allow-origin <url> Confirm its exact https origin once. Requires --read-page and a specific --provider.',
  '  --interactive        Answer task questions in an attached terminal, never approvals',
  '  --turns <n>          Turn limit (default 40)',
  '  --hours <n>          Time budget in hours',
  '  --output <file>      Also write the result to this file',
  '',
  'Exit codes: 0 done, 2 waiting for you (an approval, a question or the time budget), 1 failed.',
].join('\n');

const valueFlags = ['model', 'provider', 'folder', 'turns', 'hours', 'output', 'read-page', 'allow-origin'] as const;

/**
 * Reads `--task` and its options from the command line. Undefined when Orbit should open normally.
 * Both `--name value` and `--name=value` work.
 */
export function parseHeadlessArgs(argv: readonly string[], cwd = process.cwd()): HeadlessArgs | { error: string } | undefined {
  const index = argv.findIndex(arg => arg === '--task' || arg.startsWith('--task='));
  if (index < 0) return undefined;
  const values: Record<string, string> = {};
  let auto = false;
  let interactive = false;
  for (let i = index; i < argv.length; i++) {
    const arg = argv[i];
    const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg);
    if (!match) continue;
    const [, name, inline] = match;
    if (name === 'auto' || name === 'interactive') {
      if (inline !== undefined || (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--'))) {
        return { error: '--' + name + ' does not take a value.' };
      }
      if (name === 'auto') auto = true;
      else interactive = true;
      continue;
    }
    if (name !== 'task' && !(valueFlags as readonly string[]).includes(name)) continue;
    const value = inline ?? argv[i + 1];
    if (inline === undefined) i++;
    if (value === undefined || (inline === undefined && value.startsWith('--'))) return { error: `--${name} needs a value.\n\n${headlessHelp}` };
    if (values[name] !== undefined) return { error: 'Give --' + name + ' only once.' };
    values[name] = value;
  }
  const goal = values.task?.trim();
  if (!goal) return { error: 'Describe the task after --task.\n\n' + headlessHelp };
  if (values.provider?.trim().toLowerCase() === 'codex' && !values.model) values.model = 'default';
  if (!values.model?.trim()) return { error: 'Choose a model with --model.\n\n' + headlessHelp };
  const number = (name: 'turns' | 'hours') => {
    if (values[name] === undefined) return undefined;
    const value = Number(values[name]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} needs a positive number.`);
    return value;
  };
  try {
    const page = scopedPage({ readPage: values['read-page'], allowOrigin: values['allow-origin'], provider: values.provider?.trim().toLowerCase(),
      model: values.model, folder: values.folder, auto });
    const turns = number('turns');
    const hours = number('hours');
    if (auto && !values.folder) return { error: '--auto needs a --folder to work in.' };
    return {
      goal, model: values.model.trim(), auto, ...page,
      ...(interactive ? { interactive: true } : {}),
      ...(values.provider ? { provider: values.provider.trim().toLowerCase() } : {}),
      ...(values.folder ? { folder: resolve(cwd, values.folder) } : {}),
      ...(turns ? { turns: Math.floor(turns) } : {}),
      ...(hours ? { hours } : {}),
      ...(values.output ? { output: resolve(cwd, values.output) } : {}),
    };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function scopedPage(args: Omit<HeadlessArgs, 'goal'>) {
  if (args.readPage === undefined && args.allowOrigin === undefined) return;
  const readPage = pageProposal({ ...args, workspace: args.folder, autonomy: args.auto ? 'auto' : 'review' });
  if (!readPage || args.allowOrigin !== publicPage(readPage).origin) {
    throw new Error('Give --read-page and its exact --allow-origin, for example https://example.com without a path.');
  }
  return { readPage, allowOrigin: args.allowOrigin };
}

/** The part of the fleet a headless run uses. */
export interface HeadlessFleet {
  start(): Promise<void>;
  dispose(): Promise<void>;
  snapshot(): FleetSnapshot;
  createTask(input: Record<string, unknown>): Promise<FleetTask>;
  approve?(id: string, approvalId: string, approved: boolean): void;
  useSavedKey(connectionId: string): Promise<void>;
  answer?(id: string, text: string, revision: string): void;
}

export interface HeadlessDeps {
  userData: string;
  makeFleet(directory: string): HeadlessFleet;
  write(text: string): void;
  error(text: string): void;
  pollMs?: number;
  terminal?: { input: NodeJS.ReadableStream & { isTTY?: boolean; isRaw?: boolean; setRawMode?(raw: boolean): unknown }; output: NodeJS.WritableStream & { isTTY?: boolean } };
}

/** Never let model output issue terminal control sequences or spoof a separate prompt. */
function terminalText(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/[\p{Cf}\x00-\x08\x0B-\x1F\x7F-\x9F\u2028\u2029]/gu, ' ');
}

/** Drain typeahead while an opted-in terminal is idle. Each visible question gets
 * its own line decoder, so an earlier paste or partial line cannot answer it. */
function openTerminal(terminal: HeadlessDeps['terminal']) {
  const input: NonNullable<HeadlessDeps['terminal']>['input'] = terminal?.input ?? process.stdin;
  const output = terminal?.output ?? process.stderr;
  if (input.isTTY !== true || output.isTTY !== true || !input.setRawMode) return;
  const wasRaw = input.isRaw === true;
  try { input.setRawMode(true); } catch { return; }
  let active: { stream: PassThrough; cancel(): void } | undefined;
  let closed = false;
  function end() { closed = true; active?.cancel(); }
  function receive(data: Buffer | string) {
    if (active) active.stream.write(data);
    else if (data.includes('\x03') || data.includes('\x04')) end();
  }
  input.on('data', receive).once('end', end).once('error', end);
  return {
    get closed() { return closed; },
    async ask(question: string): Promise<string | undefined> {
      if (closed || terminalText(question) !== question.replace(/\r\n/g, '\n')) return;
      const stream = new PassThrough();
      const prompt = createInterface({ input: stream, output, terminal: true, historySize: 0 });
      try {
        return await new Promise<string | undefined>(resolve => {
          const cancel = () => resolve(undefined);
          prompt.once('close', cancel);
          prompt.once('SIGINT', cancel);
          prompt.once('error', cancel);
          prompt.question('Fleet question: ' + JSON.stringify(question) + '\nReply to task (no secrets; Enter to stop): ', resolve);
          active = { stream, cancel };
        });
      } finally { active = undefined; prompt.close(); stream.destroy(); }
    },
    close() {
      input.off('data', receive).off('end', end).off('error', end);
      input.pause();
      try { input.setRawMode?.(wasRaw); } catch { /* The console was closed. */ }
    },
  };
}

/** Whether a task needs nothing more from Orbit: finished, or waiting for the owner. */
export function headlessOutcome(task: FleetTask): { code: 0 | 1 | 2; note: string } | undefined {
  if (task.status === 'done') return { code: 0, note: '' };
  if (task.approval?.kind === 'browse_page' || task.approval?.kind === 'browser_action') {
    return { code: 2, note: task.error || 'Another browser step needs a new review. Start it on the PC.' };
  }
  if (task.approval?.kind === 'run_command') {
    const command = (task.approval.detail || task.approval.summary).split(/\r?\n/)[0].slice(0, 200);
    return { code: 2, note: 'The task stopped before a command that needs your approval: ' + command + '. Fleet asks before every command, even with --auto. Start the task in Task fleet to approve it.' };
  }
  if (task.approval) return { code: 2, note: 'The task is waiting for approval: ' + task.approval.summary + '. Run it with --auto to apply changes in the folder, or start it in Task fleet.' };
  if (task.question) return { code: 2, note: 'The task asked: ' + task.question };
  if (task.status === 'paused' && task.healthNote) return { code: 2, note: task.healthNote };
  if (task.status === 'needs-attention' || task.status === 'stopped') return { code: 1, note: task.error || task.healthNote || 'The task stopped.' };
  return undefined;
}

/** The task's answer: the text of its last finished turn, then its checkpoint notes. */
export function headlessResult(task: FleetTask) {
  const last = [...task.turns].reverse().find(turn => turn.status === 'done' && answerOf(turn.text));
  return (last ? answerOf(last.text) : task.checkpoint.trim()) || '(The task finished without a written result.)';
}

/** A turn's text without the fleet's own markers: the STATUS line and the CHECKPOINT notes. */
function answerOf(text: string) {
  const checkpoint = /^\s*\**\s*CHECKPOINT\s*\**\s*:/im.exec(text);
  return (checkpoint ? text.slice(0, checkpoint.index) : text).replace(/^\s*\**\s*STATUS\s*:.*$/gim, '').trim();
}

/**
 * Runs one task to an end. The key pool is copied into a temporary folder, so the run never writes
 * the open app's fleet files, and the task itself is not kept.
 */
export async function runHeadless(args: HeadlessArgs, deps: HeadlessDeps): Promise<number> {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-task-'));
  let fleet: HeadlessFleet | undefined;
  let terminal: ReturnType<typeof openTerminal>;
  try {
    const page = scopedPage(args);
    if (!page && args.interactive) terminal = openTerminal(deps.terminal);
    await mkdir(join(directory, 'fleet'), { recursive: true });
    // A profile with no fleet keys yet can still run on the keys saved in Settings.
    await copyFile(join(deps.userData, 'fleet', 'pool.json'), join(directory, 'fleet', 'pool.json')).catch(() => undefined);
    fleet = deps.makeFleet(directory);
    await fleet.start();
    const provider = args.provider ?? 'any';
    const fits = (kind: string) => provider === 'any' || kind === provider;
    // Explicit keyless providers must never fall back to a pooled credential.
    const ready = () => isKeylessProvider(provider) || fleet!.snapshot().keys.some(key => key.enabled && fits(key.provider));
    if (!ready()) {
      // Link the Settings keys into this run's own copy of the pool; the app's pool is not changed.
      for (const saved of (fleet.snapshot().savedKeys ?? []).filter(item => fits(item.provider))) await fleet.useSavedKey(saved.connectionId);
    }
    if (!ready()) {
      deps.error(provider === 'any'
        ? 'No key is ready. Save a key in Settings, or add one there under Fleet keys.\n'
        : `No ${provider} key is ready. Save one in Settings, or add one there under Fleet keys.\n`);
      return 1;
    }
    const task = await fleet.createTask({
      goal: args.goal, model: args.model, provider: args.provider ?? 'any',
      ...(page ? { readPage: page.readPage } : {}),
      ...(args.turns ? { maxTurns: args.turns } : {}),
      ...(args.hours ? { budgetHours: args.hours } : {}),
      ...(args.folder ? { workspace: args.folder, autonomy: args.auto ? 'auto' : 'review' } : {}),
      // Typing --auto with a folder is the confirmation the desktop asks for with a checkbox.
      ...(args.folder && args.auto ? { confirmedWorkspace: args.folder } : {}),
    });
    // Consume the two explicit flags only for this job's initial, exact read. Never decide later actions.
    if (page) {
      if (!fleet.approve || !task.approval || task.provider !== args.provider || task.model !== args.model ||
          !matchesPageReview(task, task.approval, page.readPage)) throw new Error('The task did not match the page you approved.');
      fleet.approve(task.id, task.approval.id, true);
    }
    const asked = new Set<string>();
    deps.error(terminalText(`Running "${task.title}" with ${args.model}…`).replace(/\n/g, ' ') + '\n');
    for (;;) {
      await new Promise(done => setTimeout(done, deps.pollMs ?? 500));
      if (terminal?.closed) { deps.error('Interactive input closed. No reply was sent.\n'); return 2; }
      const current = fleet.snapshot().tasks.find(item => item.id === task.id);
      if (!current) { deps.error('The task left the fleet.\n'); return 1; }
      const outcome = headlessOutcome(current);
      if (!outcome) continue;
      const revision = current.questionRevision;
      if (terminal && current.status === 'needs-attention' && !current.approval && current.question
          && revision && !asked.has(revision) && fleet.answer) {
        asked.add(revision);
        const answer = await terminal.ask(current.question);
        if (answer?.trim() && answer.length <= 4000) {
          try { fleet.answer(current.id, answer, revision); }
          catch {
            deps.error('The question changed. Your reply was not sent.\n');
            return 2;
          }
          continue;
        }
        if (answer && answer.length > 4000) deps.error('Your reply was over 4000 characters and was not sent.\n');
      }
      const result = headlessResult(current);
      if (outcome.code !== 1) deps.write(terminalText(result) + '\n');
      if (args.output) await writeFile(args.output, result + '\n', 'utf8');
      if (outcome.note) deps.error(terminalText(outcome.note) + '\n');
      return outcome.code;
    }
  } catch (error) {
    deps.error(terminalText(error instanceof Error ? error.message : 'The task could not start.') + '\n');
    return 1;
  } finally {
    terminal?.close();
    await fleet?.dispose().catch(() => undefined);
    await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
