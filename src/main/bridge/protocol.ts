import { fleetLimits } from '../../fleet-types';
import { pageProposal } from '../page-scope';
import { isLocalProvider, type LocalProviderKind } from '../../shared';

/** Pagoda Desk phone protocol, version 1. See docs/PROTOCOL.md. */
export const protocolVersion = 1;
export const prologue = Buffer.from('orbit-desk/1', 'ascii');
export const defaultPort = 18813;
export const qrPrefix = 'orbit-desk:1:';

export type TaskState = 'working' | 'waiting' | 'finished' | 'idle';

export interface FolderView { id: string; name: string; fleet?: true; browse?: true }
export interface TaskSummary {
  id: string; title: string; folder: string; mode: 'plan' | 'act';
  state: TaskState; updated: number; pending: number;
}
export interface StepView {
  id: string;
  kind: string;
  status: string;
  /** Short plain description: the command, or the file paths. */
  title: string;
  command?: string;
  risks?: string[];
  /** Unified diff of a proposed change, shortened past 60,000 characters. */
  diff?: string;
  diffTruncated?: boolean;
  output?: string;
  exitCode?: number;
}
/** A fleet task as a phone sees it. Keys, workspace paths and provider details are left out. */
export interface FleetTaskView {
  id: string;
  title: string;
  goal: string;
  provider: string;
  model: string;
  status: string;
  health: string;
  healthNote: string;
  turns: number;
  maxTurns: number;
  updated: number;
  /** The time left in the task's budget, in words, such as "2 h 10 min left". Absent when it has none. */
  budget?: string;
  /** The question the task is waiting on, when it is waiting for an answer. Older desktops leave it out. */
  question?: string;
  /** Echo only when submitting an answer to this exact question. */
  questionRevision?: string;
  /** A running agent asks for permission. Without `step` the phone can only decline, and the PC shows the whole request. */
  approval?: { id: string; step?: StepView };
  /** Present for a task from a Fleet goal plan. Stopping any running plan task stops the whole plan. */
  plan?: { id: string; number: number; total: number };
}
/** A chat both sides chose to sync. `revision` names its exact words and title. */
export interface ChatSummary { id: string; title: string; updated: number; revision: string; count: number }
export interface ChatMessageView {
  id: string; role: 'user' | 'assistant'; text: string;
  /** The reply ended early. */
  stopped?: true;
  model?: string;
  /** The PC hid something that looks like a key, so a phone that has this message keeps its own text. */
  hidden?: true;
}
export interface ChatView { id: string; title: string; updated: number; revision: string; messages: ChatMessageView[] }
export interface ChatPut { chat: string; base?: string; title: string; messages: ChatMessageView[] }
/** A conflict saves nothing: read the chat again and combine the two first. */
export type ChatPutResult = { revision: string; conflict?: true };
export const chatSyncLimits = { chats: 50, messages: 2000, text: 200_000, title: 100, bytes: 3_000_000 } as const;

/** A model that runs on the PC itself, through LM Studio or Ollama. */
export interface PcModel { server: LocalProviderKind; model: string }
export interface PcModelList { running: LocalProviderKind[]; models: PcModel[] }
export interface PcModelChat extends PcModel { system?: string; messages: { role: 'user' | 'assistant'; text: string }[] }
/** One reply is any number of `delta` and `thinking` events, then exactly one `done` or `error`. */
export type PcModelEvent = { delta: string } | { thinking: string } | { done: true; cutOff?: true } | { error: string; reason?: PcModelProblem };
/** Why a reply ended, so the phone can say it in its own language. `error` has the English sentence. */
export type PcModelProblem = 'not-running' | 'not-loaded' | 'slow' | 'cut-off' | 'rejected' | 'turned-off' | 'failed';
export const pcModelLimits = { messages: 1000, text: 1_000_000, system: 100_000, bytes: 3_000_000 } as const;

type FleetText = { goal: string; title?: string; model: string; provider: string };
export type FleetStartInput = FleetText & ({ readPage?: string; spendCapUsd?: never } | { readPage?: never; spendCapUsd: number });
export interface SharedFleetStart {
  goal: string; model: string; provider: string; title?: string; maxTurns?: number; budgetHours?: number; spendCapUsd?: number;
}
export type FleetAction = 'pause' | 'resume' | 'stop';

export interface MessageView { id: string; role: 'user' | 'assistant' | 'tool'; text: string; status: string }
export interface TaskSnapshot extends TaskSummary {
  messages: MessageView[];
  steps: StepView[];
  todos?: { text: string; state: string }[];
  /** Messages that wait for the task's next step, oldest first. */
  queued?: string[];
  planReady: boolean;
  /** Present while a plan is ready: send it with task.act to start exactly this plan. */
  planRevision?: string;
}

export type TaskEvent =
  | { event: 'text'; message: string; delta: string }
  | { event: 'thinking'; message: string; delta: string }
  | { event: 'reply'; message: string; status: string }
  | { event: 'step'; step: StepView }
  | { event: 'output'; delta: string }
  | { event: 'task'; task: TaskSummary; planReady: boolean; planRevision?: string; todos?: { text: string; state: string }[] }
  | { event: 'error'; message: string };

export type Request =
  | { id: number; type: 'hello'; protocol: number; app?: string }
  | { id: number; type: 'ping' }
  | { id: number; type: 'folders.list' }
  | { id: number; type: 'files.list'; folder: string; folderName: string; directory?: string }
  | { id: number; type: 'files.preview'; folder: string; folderName: string; file: string }
  | { id: number; type: 'files.poll' | 'files.cancel'; ticket: string }
  | { id: number; type: 'chats.follow' | 'chats.unfollow' }
  | { id: number; type: 'chats.get'; chat: string }
  | ({ id: number; type: 'chats.put' } & ChatPut)
  | { id: number; type: 'models.list' }
  | ({ id: number; type: 'models.chat'; run: string } & PcModelChat)
  | { id: number; type: 'models.stop'; run: string }
  | { id: number; type: 'tasks.list' }
  | { id: number; type: 'task.start'; folder: string; prompt: string }
  | { id: number; type: 'task.send'; task: string; text: string }
  | { id: number; type: 'task.act'; task: string; planRevision?: string }
  | { id: number; type: 'task.get'; task: string }
  | { id: number; type: 'task.subscribe'; task: string; after: number }
  | { id: number; type: 'task.unsubscribe'; task: string }
  | { id: number; type: 'step.decide'; task: string; step: string; approve: boolean; note?: string; confirmRisk?: boolean }
  | { id: number; type: 'task.stop'; task: string }
  | { id: number; type: 'settings.proposal.get' }
  | { id: number; type: 'fleet.pulls.get' }
  | { id: number; type: 'fleet.pulls.review'; work: string }
  | { id: number; type: 'fleet.pulls.allow'; work: string; review: string }
  | { id: number; type: 'settings.proposal.decide'; proposal: string; approve: boolean; confirmRisk?: boolean }
  | { id: number; type: 'fleet.list' }
  | { id: number; type: 'fleet.lead.timeline' }
  | { id: number; type: 'fleet.lead.get'; picks?: true }
  | { id: number; type: 'fleet.lead.review'; run: string }
  | { id: number; type: 'fleet.lead.projects' }
  | { id: number; type: 'fleet.lead.start'; folder: string; folderName: string; goal: string; choice: string; capUsd: number; clear?: string; picture?: Buffer }
  | { id: number; type: 'fleet.lead.act'; run: string; action: 'approve' | 'decline' | 'stop' | 'continue' | 'assign' | 'raise' | 'apply' | 'send-back' | 'steer' | 'retry' | 'update'; review?: string; file?: string; line?: number; output?: true; revision?: string; note?: string; picks?: true; task?: number; model?: number | null; raise?: { addMicros: number; runCapMicros?: number } }
  | ({ id: number; type: 'fleet.start'; readPage?: string } & FleetText)
  | ({ id: number; type: 'fleet.startCappedText'; spendCapUsd: number } & FleetText)
  | ({ id: number; type: 'fleet.startShared'; folder: string; folderName: string } & SharedFleetStart)
  | { id: number; type: 'fleet.control'; task: string; action: FleetAction }
  | { id: number; type: 'fleet.decide'; task: string; approval: string; approve: boolean; confirmRisk?: boolean }
  | { id: number; type: 'fleet.steer'; task: string; text: string }
  | { id: number; type: 'fleet.answer'; task: string; text: string; questionRevision?: string };

/** The longest guidance the phone may send at once, the same as on the desktop. */
export const steerTextLimit = 2000;
/** The longest answer the fleet keeps, and the longest question a phone is shown. */
export const fleetAnswerLimit = 4000;
export const fleetQuestionLimit = 1000;

export class ProtocolError extends Error {
  constructor(readonly code: 'bad-request' | 'not-found' | 'denied' | 'busy' | 'rate-limited' | 'unsupported' | 'fleet-disabled' | 'failed', message: string) { super(message); }
}

/** The largest screenshot a phone can send, before it is written as text. */
export const pictureLimit = 2_500_000;
function picture(value: unknown) {
  // Two thirds of a message at most, so the rest of the request always fits.
  if (typeof value !== 'string' || !value || value.length > Math.ceil(pictureLimit / 3) * 4 || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new ProtocolError('bad-request', 'The screenshot is missing or too large.');
  return Buffer.from(value, 'base64');
}

function text(value: unknown, limit: number, name: string, blank = false) {
  if (typeof value !== 'string' || value.length > limit || (!blank && !value.trim())) throw new ProtocolError('bad-request', 'The ' + name + ' is missing or too long.');
  return value;
}
const id = (value: unknown, name: string) => {
  const result = text(value, 128, name);
  if (!/^[A-Za-z0-9_-]+$/.test(result)) throw new ProtocolError('bad-request', 'The ' + name + ' is invalid.');
  return result;
};

function requiredSpendCap(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < fleetLimits.minSpendCapUsd || value > fleetLimits.maxSpendCapUsd) {
    throw new ProtocolError('bad-request', 'Choose a valid spending cap.');
  }
  return value;
}

function reference(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) {
    throw new ProtocolError('bad-request', 'Choose a current item.');
  }
  return value;
}

function chatMessages(value: unknown): ChatMessageView[] {
  const wrong = () => new ProtocolError('bad-request', 'The chat is damaged or too long.');
  if (!Array.isArray(value) || value.length > chatSyncLimits.messages) throw wrong();
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw wrong();
    const { id: key, role, text: words, stopped, model } = item as Record<string, unknown>;
    const message = id(key, 'message');
    if (seen.has(message) || message === '__proto__' || (role !== 'user' && role !== 'assistant') || (stopped !== undefined && stopped !== true)) throw wrong();
    seen.add(message);
    return { id: message, role, text: text(words, chatSyncLimits.text, 'message'), ...(stopped ? { stopped } : {}),
      ...(model === undefined ? {} : { model: text(model, 256, 'model') }) };
  });
}

function modelMessages(value: unknown): PcModelChat['messages'] {
  const wrong = () => new ProtocolError('bad-request', 'The chat is damaged or too long.');
  if (!Array.isArray(value) || !value.length || value.length > pcModelLimits.messages) throw wrong();
  let size = 0;
  const messages = value.map((item): PcModelChat['messages'][number] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw wrong();
    const { role, text: words, ...rest } = item as Record<string, unknown>;
    if ((role !== 'user' && role !== 'assistant') || Object.keys(rest).length) throw wrong();
    const said = text(words, pcModelLimits.text, 'message');
    size += Buffer.byteLength(said);
    return { role, text: said };
  });
  if (size > pcModelLimits.bytes || messages.at(-1)!.role !== 'user') throw wrong();
  return messages;
}

/** The loopback-only fixture has its own strict request shape and is not enabled by default. */
export function parseRequest(raw: Buffer, fixtureLeadTimeline = false): Request {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new ProtocolError('bad-request', 'The request is not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProtocolError('bad-request', 'The request is not an object.');
  const input = value as Record<string, unknown>;
  if (!Number.isSafeInteger(input.id) || (input.id as number) < 0) throw new ProtocolError('bad-request', 'The request id is invalid.');
  const base = { id: input.id as number };
  switch (input.type) {
    case 'hello':
      if (!Number.isSafeInteger(input.protocol)) throw new ProtocolError('bad-request', 'The protocol version is missing.');
      return { ...base, type: 'hello', protocol: input.protocol as number, ...(input.app === undefined ? {} : { app: text(input.app, 80, 'app name') }) };
    case 'ping': case 'folders.list': case 'tasks.list':
      return { ...base, type: input.type };
    case 'models.list':
      return { ...base, type: input.type };
    case 'models.chat':
      if (Object.keys(input).some(key => !['id', 'type', 'run', 'server', 'model', 'system', 'messages'].includes(key))) throw new ProtocolError('bad-request', 'Send one chat with words only.');
      if (!isLocalProvider(input.server)) throw new ProtocolError('bad-request', 'Choose a model on the PC.');
      return { ...base, type: input.type, run: id(input.run, 'run'), server: input.server, model: text(input.model, 256, 'model'),
        ...(input.system === undefined ? {} : { system: text(input.system, pcModelLimits.system, 'instructions') }), messages: modelMessages(input.messages) };
    case 'models.stop':
      return { ...base, type: input.type, run: id(input.run, 'run') };
    case 'chats.follow': case 'chats.unfollow':
      return { ...base, type: input.type };
    case 'chats.get':
      return { ...base, type: 'chats.get', chat: id(input.chat, 'chat') };
    case 'chats.put': {
      if (Object.keys(input).some(key => !['id', 'type', 'chat', 'base', 'title', 'messages'].includes(key))) throw new ProtocolError('bad-request', 'Send one chat.');
      const title = text(input.title, chatSyncLimits.title, 'title').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim();
      if (!title || (input.base !== undefined && !/^[a-f0-9]{32}$/.test(String(input.base)))) throw new ProtocolError('bad-request', 'Read the chat again first.');
      return { ...base, type: 'chats.put', chat: id(input.chat, 'chat'), title, messages: chatMessages(input.messages),
        ...(input.base === undefined ? {} : { base: String(input.base) }) };
    }
    case 'files.list': case 'files.preview': {
      const allowed = ['id', 'type', 'folder', 'folderName', input.type === 'files.preview' ? 'file' : 'directory'];
      if (Object.keys(input).some(key => !allowed.includes(key))) throw new ProtocolError('bad-request', 'Choose one shared item.');
      const selected = { ...base, folder: id(input.folder, 'folder'), folderName: text(input.folderName, 80, 'folder name') };
      return input.type === 'files.preview'
        ? { ...selected, type: input.type, file: reference(input.file) }
        : { ...selected, type: input.type, ...(input.directory === undefined ? {} : { directory: reference(input.directory) }) };
    }
    case 'files.poll': case 'files.cancel':
      if (Object.keys(input).some(key => !['id', 'type', 'ticket'].includes(key))) throw new ProtocolError('bad-request', 'Check one request.');
      return { ...base, type: input.type, ticket: reference(input.ticket) };
    case 'fleet.list':
      return { ...base, type: 'fleet.list' };
    case 'fleet.lead.get':
      return { ...base, type: 'fleet.lead.get', ...(input.picks === true ? { picks: true as const } : {}) };
    case 'fleet.lead.review':
      if (Object.keys(input).some(key => !['id', 'type', 'run'].includes(key))) throw new ProtocolError('bad-request', 'Check one request.');
      return { ...base, type: 'fleet.lead.review', run: id(input.run, 'run') };
    case 'fleet.lead.projects':
      if (Object.keys(input).some(key => key !== 'id' && key !== 'type')) throw new ProtocolError('bad-request', 'Check one request.');
      return { ...base, type: input.type };
    case 'fleet.lead.start':
      if (Object.keys(input).some(key => !['id', 'type', 'folder', 'folderName', 'goal', 'choice', 'capUsd', 'clear', 'picture'].includes(key))) throw new ProtocolError('bad-request', 'Choose a shared project without extra permissions.');
      return { ...base, type: input.type, folder: id(input.folder, 'folder'), folderName: text(input.folderName, 80, 'folder name'),
        // Line breaks and double spaces are taken out later, so there is some room here.
        goal: text(input.goal, 4000, 'goal'), choice: id(input.choice, 'model choice'), capUsd: requiredSpendCap(input.capUsd),
        ...(input.clear === undefined ? {} : { clear: id(input.clear, 'last run') }), ...(input.picture === undefined ? {} : { picture: picture(input.picture) }) };
    case 'fleet.lead.act': {
      const { action } = input;
      const only = (...names: string[]) => { if (Object.keys(input).some(key => !['id', 'type', 'run', 'action', ...names].includes(key))) throw new ProtocolError('bad-request', 'Choose one action for this run.'); };
      if (action === 'apply') {
        only('review');
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action, review: id(input.review, 'review') };
      }
      if (action === 'send-back') {
        const { task, line, output } = input;
        const place = input.file === undefined;
        if (place) only('task', 'note', 'output'); else only('file', 'line', 'note');
        if (place ? !(Number.isInteger(task) && (task as number) >= 1 && (task as number) <= 12) || (output !== undefined && output !== true)
          : line !== undefined && !(Number.isInteger(line) && (line as number) >= 1 && (line as number) <= 1_000_000)) throw new ProtocolError('bad-request', 'Choose a task or a line, and write a note.');
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action, note: text(input.note, 500, 'note'),
          ...(place ? { task: task as number, ...(output ? { output: true as const } : {}) } : { file: text(input.file, 300, 'file'), ...(line === undefined ? {} : { line: line as number }) }) };
      }
      if (action === 'update') {
        only();
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action };
      }
      if (action === 'steer' || action === 'retry') {
        const { task } = input;
        if (action === 'steer') only('task', 'note'); else only('note');
        if (task !== undefined && !(Number.isInteger(task) && (task as number) >= 1 && (task as number) <= 12)) throw new ProtocolError('bad-request', 'Choose a task from this run.');
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action, ...(task === undefined ? {} : { task: task as number }),
          ...(action === 'retry' && input.note === undefined ? {} : { note: text(input.note, 500, 'note') }) };
      }
      if (Object.keys(input).some(key => !['id', 'type', 'run', 'action', 'revision', 'note', 'picks', 'task', 'model', 'addMicros', 'runCapMicros'].includes(key))) throw new ProtocolError('bad-request', 'Choose one action for this run.');
      const count = (value: unknown, from: number, to = 12): value is number => typeof value === 'number' && Number.isInteger(value) && value >= from && value <= to;
      const { addMicros, runCapMicros } = input;
      if (action === 'raise') {
        const most = 1_000_000_000;
        if (!count(input.task, 1) || !count(addMicros, 1, most) || (runCapMicros !== undefined && !count(runCapMicros, 1, most))
          || ['revision', 'note', 'picks', 'model'].some(key => input[key] !== undefined)) throw new ProtocolError('bad-request', 'Choose a task and the amounts it showed.');
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action, task: input.task, raise: { addMicros, ...(runCapMicros === undefined ? {} : { runCapMicros }) } };
      }
      if (addMicros !== undefined || runCapMicros !== undefined) throw new ProtocolError('bad-request', 'Choose one action for this run.');
      if (action === 'assign') {
        const { task, model } = input;
        if (!count(task, 1) || (model !== null && !count(model, 0)) || input.note !== undefined || input.picks !== undefined) throw new ProtocolError('bad-request', 'Choose a task and a model from this run.');
        return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action, task, model: model as number | null,
          ...(input.revision === undefined ? {} : { revision: id(input.revision, 'plan revision') }) };
      }
      if (input.task !== undefined || input.model !== undefined || (input.picks !== undefined && (input.picks !== true || action !== 'approve'))) throw new ProtocolError('bad-request', 'Choose one action for this run.');
      if (action !== 'approve' && action !== 'decline' && action !== 'stop' && action !== 'continue') throw new ProtocolError('bad-request', 'Choose approve, decline, stop or continue.');
      const decision = action === 'approve' || action === 'decline';
      if (decision !== (input.revision !== undefined) || (input.note !== undefined && action !== 'decline')) throw new ProtocolError('bad-request', 'Review the current plan first.');
      return { ...base, type: 'fleet.lead.act', run: id(input.run, 'run'), action,
        ...(input.picks ? { picks: true as const } : {}), ...(decision ? { revision: id(input.revision, 'plan revision') } : {}), ...(input.note === undefined ? {} : { note: text(input.note, 500, 'note') }) };
    }
    case 'fleet.lead.timeline':
      if (!fixtureLeadTimeline) throw new ProtocolError('unsupported', 'This request type is not supported.');
      if (Object.keys(input).some(key => key !== 'id' && key !== 'type')) throw new ProtocolError('bad-request', 'Check one request.');
      return { ...base, type: input.type };
    case 'fleet.startCappedText': {
      const allowed = ['id', 'type', 'goal', 'title', 'model', 'provider', 'spendCapUsd'];
      if (Object.keys(input).some(key => !allowed.includes(key))) throw new ProtocolError('bad-request', 'Choose a valid spending cap.');
      return { ...base, type: input.type, goal: text(input.goal, fleetLimits.maxGoalLength, 'goal'),
        model: text(input.model, 256, 'model'), provider: input.provider === undefined ? 'any' : text(input.provider, 32, 'provider'),
        ...(input.title === undefined ? {} : { title: text(input.title, fleetLimits.maxTitleLength, 'title', true) }),
        spendCapUsd: requiredSpendCap(input.spendCapUsd) };
    }
    case 'fleet.start': {
      // Older PCs ignore extra fields here. A phone requesting a cap must use the distinct text-only verb.
      if (input.spendCapUsd !== undefined) throw new ProtocolError('bad-request', 'Choose a valid spending cap.');
      const model = text(input.model, 256, 'model');
      const provider = input.provider === undefined ? 'any' : text(input.provider, 32, 'provider');
      let readPage: string | undefined;
      if (input.readPage !== undefined && (input.folder !== undefined || input.folderName !== undefined)) {
        throw new ProtocolError('bad-request', 'Read a public page without choosing a folder.');
      }
      try { readPage = pageProposal({ ...input, model, provider }); }
      catch { throw new ProtocolError('bad-request', 'Choose one public https page and a built-in provider, without a folder.'); }
      return { ...base, type: 'fleet.start', goal: text(input.goal, 8000, 'goal'), model, provider,
        ...(readPage ? { readPage } : {}),
        ...(input.title === undefined ? {} : { title: text(input.title, 120, 'title', true) }) };
    }
    case 'fleet.startShared': {
      const allowed = ['id', 'type', 'goal', 'model', 'provider', 'title', 'folder', 'folderName', 'maxTurns', 'budgetHours', 'spendCapUsd'];
      if (Object.keys(input).some(key => !allowed.includes(key))) throw new ProtocolError('bad-request', 'Choose a shared folder without extra permissions.');
      const { maxTurns, budgetHours, spendCapUsd } = input;
      if (maxTurns !== undefined && (typeof maxTurns !== 'number' || !Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > fleetLimits.maxTurns)) {
        throw new ProtocolError('bad-request', 'Choose a valid turn limit.');
      }
      if (budgetHours !== undefined && (typeof budgetHours !== 'number' || !Number.isFinite(budgetHours)
          || budgetHours < fleetLimits.minBudgetHours || budgetHours > fleetLimits.maxBudgetHours)) {
        throw new ProtocolError('bad-request', 'Choose a valid time budget.');
      }
      return { ...base, type: 'fleet.startShared', folder: id(input.folder, 'folder'), folderName: text(input.folderName, 80, 'folder name'),
        goal: text(input.goal, fleetLimits.maxGoalLength, 'goal'), model: text(input.model, 256, 'model'),
        provider: input.provider === undefined ? 'any' : text(input.provider, 32, 'provider'),
        ...(input.title === undefined ? {} : { title: text(input.title, fleetLimits.maxTitleLength, 'title', true) }),
        ...(maxTurns !== undefined ? { maxTurns } : {}), ...(budgetHours !== undefined ? { budgetHours } : {}),
        ...(spendCapUsd !== undefined ? { spendCapUsd: requiredSpendCap(spendCapUsd) } : {}) };
    }
    case 'fleet.control': {
      if (input.action !== 'pause' && input.action !== 'resume' && input.action !== 'stop') throw new ProtocolError('bad-request', 'Choose pause, resume or stop.');
      return { ...base, type: 'fleet.control', task: id(input.task, 'task'), action: input.action };
    }
    case 'fleet.pulls.get': case 'fleet.pulls.review': case 'fleet.pulls.allow': {
      const fields = input.type === 'fleet.pulls.get' ? [] : input.type === 'fleet.pulls.review' ? ['work'] : ['work', 'review'];
      if (Object.keys(input).some(key => !['id', 'type', ...fields].includes(key))) throw new ProtocolError('bad-request', 'This request takes no other fields.');
      if (input.type === 'fleet.pulls.get') return { ...base, type: input.type };
      return input.type === 'fleet.pulls.review' ? { ...base, type: input.type, work: id(input.work, 'work') } : { ...base, type: 'fleet.pulls.allow', work: id(input.work, 'work'), review: id(input.review, 'review') };
    }
    case 'settings.proposal.get':
      if (Object.keys(input).some(key => key !== 'id' && key !== 'type')) throw new ProtocolError('bad-request', 'This request takes no other fields.');
      return { ...base, type: 'settings.proposal.get' };
    case 'settings.proposal.decide': {
      if (Object.keys(input).some(key => !['id', 'type', 'proposal', 'approve', 'confirmRisk'].includes(key))) throw new ProtocolError('bad-request', 'Answer one settings change.');
      if (typeof input.approve !== 'boolean') throw new ProtocolError('bad-request', 'Choose approve or decline.');
      if (input.confirmRisk !== undefined && typeof input.confirmRisk !== 'boolean') throw new ProtocolError('bad-request', 'The risk confirmation is invalid.');
      return { ...base, type: 'settings.proposal.decide', proposal: id(input.proposal, 'proposal'), approve: input.approve,
        ...(input.confirmRisk === undefined ? {} : { confirmRisk: input.confirmRisk }) };
    }
    case 'fleet.decide': {
      if (Object.keys(input).some(key => !['id', 'type', 'task', 'approval', 'approve', 'confirmRisk'].includes(key))) throw new ProtocolError('bad-request', 'Answer one request.');
      if (typeof input.approve !== 'boolean') throw new ProtocolError('bad-request', 'Choose approve or reject.');
      if (input.confirmRisk !== undefined && typeof input.confirmRisk !== 'boolean') throw new ProtocolError('bad-request', 'The risk confirmation is invalid.');
      return { ...base, type: 'fleet.decide', task: id(input.task, 'task'), approval: id(input.approval, 'approval'), approve: input.approve,
        ...(input.confirmRisk === undefined ? {} : { confirmRisk: input.confirmRisk }) };
    }
    case 'fleet.steer':
      return { ...base, type: 'fleet.steer', task: id(input.task, 'task'), text: text(input.text, steerTextLimit, 'guidance') };
    case 'fleet.answer':
      return { ...base, type: 'fleet.answer', task: id(input.task, 'task'), text: text(input.text, fleetAnswerLimit, 'answer'),
        ...(input.questionRevision === undefined ? {} : { questionRevision: id(input.questionRevision, 'question revision') }) };
    case 'task.start':
      return { ...base, type: 'task.start', folder: id(input.folder, 'folder'), prompt: text(input.prompt, 64_000, 'prompt') };
    case 'task.send':
      return { ...base, type: 'task.send', task: id(input.task, 'task'), text: text(input.text, 64_000, 'message') };
    case 'task.act':
      return { ...base, type: 'task.act', task: id(input.task, 'task'),
        ...(input.planRevision === undefined ? {} : { planRevision: id(input.planRevision, 'plan revision') }) };
    case 'task.get': case 'task.stop': case 'task.unsubscribe':
      return { ...base, type: input.type, task: id(input.task, 'task') };
    case 'task.subscribe':
      if (!Number.isSafeInteger(input.after) || (input.after as number) < 0) throw new ProtocolError('bad-request', 'The sequence number is invalid.');
      return { ...base, type: 'task.subscribe', task: id(input.task, 'task'), after: input.after as number };
    case 'step.decide': {
      if (typeof input.approve !== 'boolean') throw new ProtocolError('bad-request', 'Choose approve or reject.');
      if (input.confirmRisk !== undefined && typeof input.confirmRisk !== 'boolean') throw new ProtocolError('bad-request', 'The risk confirmation is invalid.');
      return { ...base, type: 'step.decide', task: id(input.task, 'task'), step: id(input.step, 'step'), approve: input.approve,
        ...(input.note === undefined ? {} : { note: text(input.note, 2000, 'note', true) }),
        ...(input.confirmRisk === undefined ? {} : { confirmRisk: input.confirmRisk }) };
    }
    default:
      throw new ProtocolError('unsupported', 'This request type is not supported.');
  }
}

export function encodeQr(offer: { name: string; key: Buffer; pairing: string; code: string; hosts: string[]; port: number; expires: number }) {
  const body = { v: protocolVersion, n: offer.name, k: offer.key.toString('base64url'), i: offer.pairing, c: offer.code,
    h: offer.hosts, p: offer.port, x: offer.expires };
  return qrPrefix + Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
}

export function decodeQr(value: string) {
  const start = value.indexOf(qrPrefix);
  if (start < 0) throw new Error('This is not a Pagoda Desk pairing code.');
  const data = JSON.parse(Buffer.from(value.slice(start + qrPrefix.length).trim(), 'base64url').toString('utf8')) as Record<string, unknown>;
  if (data.v !== protocolVersion || typeof data.k !== 'string' || typeof data.i !== 'string' || typeof data.c !== 'string'
    || !Array.isArray(data.h) || typeof data.p !== 'number') throw new Error('This pairing code is damaged.');
  return { name: String(data.n ?? ''), key: Buffer.from(data.k, 'base64url'), pairing: data.i, code: data.c,
    hosts: data.h.map(String), port: data.p, expires: Number(data.x) };
}

/** The pairing proof binds the one-time code to both static keys and the pairing id. */
export function pairingProofInput(pairing: string, phoneKey: Buffer, deskKey: Buffer) {
  return Buffer.concat([Buffer.from('orbit-desk-pair-1\0' + pairing + '\0', 'utf8'), phoneKey, deskKey]);
}
