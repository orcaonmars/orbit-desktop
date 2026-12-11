/** Orbit Desk phone protocol, version 1. See docs/PROTOCOL.md. */
export const protocolVersion = 1;
export const prologue = Buffer.from('orbit-desk/1', 'ascii');
export const defaultPort = 18813;
export const qrPrefix = 'orbit-desk:1:';

export type TaskState = 'working' | 'waiting' | 'finished' | 'idle';

export interface FolderView { id: string; name: string }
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
export interface MessageView { id: string; role: 'user' | 'assistant' | 'tool'; text: string; status: string }
export interface TaskSnapshot extends TaskSummary {
  messages: MessageView[];
  steps: StepView[];
  todos?: { text: string; state: string }[];
  planReady: boolean;
}

export type TaskEvent =
  | { event: 'text'; message: string; delta: string }
  | { event: 'thinking'; message: string; delta: string }
  | { event: 'reply'; message: string; status: string }
  | { event: 'step'; step: StepView }
  | { event: 'output'; delta: string }
  | { event: 'task'; task: TaskSummary; planReady: boolean; todos?: { text: string; state: string }[] }
  | { event: 'error'; message: string };

export type Request =
  | { id: number; type: 'hello'; protocol: number; app?: string }
  | { id: number; type: 'ping' }
  | { id: number; type: 'folders.list' }
  | { id: number; type: 'tasks.list' }
  | { id: number; type: 'task.start'; folder: string; prompt: string }
  | { id: number; type: 'task.send'; task: string; text: string }
  | { id: number; type: 'task.act'; task: string }
  | { id: number; type: 'task.get'; task: string }
  | { id: number; type: 'task.subscribe'; task: string; after: number }
  | { id: number; type: 'task.unsubscribe'; task: string }
  | { id: number; type: 'step.decide'; task: string; step: string; approve: boolean; note?: string; confirmRisk?: boolean }
  | { id: number; type: 'task.stop'; task: string };

export class ProtocolError extends Error {
  constructor(readonly code: 'bad-request' | 'not-found' | 'denied' | 'busy' | 'rate-limited' | 'unsupported' | 'failed', message: string) { super(message); }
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

/** Parses one request from the phone. Unknown fields are ignored; wrong types are refused. */
export function parseRequest(raw: Buffer): Request {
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
    case 'task.start':
      return { ...base, type: 'task.start', folder: id(input.folder, 'folder'), prompt: text(input.prompt, 64_000, 'prompt') };
    case 'task.send':
      return { ...base, type: 'task.send', task: id(input.task, 'task'), text: text(input.text, 64_000, 'message') };
    case 'task.act': case 'task.get': case 'task.stop': case 'task.unsubscribe':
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
  if (start < 0) throw new Error('This is not an Orbit Desk pairing code.');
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
