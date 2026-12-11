import { createServer, type Server, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { relative, resolve, isAbsolute } from 'node:path';
import { Assembler, frame, FrameReader, pieces } from './frames';
import { HandshakeState, hmacSha256, type KeyPair, type Transport } from './noise';
import { AddressGuard, allowedReach, Bucket, normalizeAddress, reachOf } from './policy';
import { defaultPort, encodeQr, pairingProofInput, parseRequest, prologue, protocolVersion, ProtocolError,
  type FolderView, type Request, type TaskEvent, type TaskSnapshot, type TaskSummary } from './protocol';

export interface BridgeFolder { id: string; name: string; path: string }
export interface BridgeDevice { id: string; name: string; key: string; added: number; lastSeen?: number }
export interface BridgeConfig { enabled: boolean; port: number; tailnet: boolean; folders: BridgeFolder[]; devices: BridgeDevice[] }

export const defaultBridgeConfig = (): BridgeConfig => ({ enabled: false, port: defaultPort, tailnet: false, folders: [], devices: [] });

/** What the desktop app offers the phone. Every call must enforce the folder allowlist and the approval gate. */
export interface DeskHost {
  name(): string;
  version(): string;
  tasks(): TaskSummary[];
  snapshot(task: string): TaskSnapshot;
  startTask(folder: BridgeFolder, prompt: string): Promise<TaskSummary>;
  send(task: string, text: string): Promise<void>;
  act(task: string): Promise<void>;
  decide(task: string, step: string, approve: boolean, note: string, confirmRisk: boolean): Promise<void>;
  stop(task: string): void;
}

export type BridgeLog = (entry: { event: string; device?: string; reach?: string; reason?: string }) => void;

export interface BridgeStatus {
  enabled: boolean; listening: boolean; port: number; tailnet: boolean; hosts: string[];
  folders: BridgeFolder[]; devices: (Omit<BridgeDevice, 'key'> & { connected: boolean; fingerprint: string })[];
  offer?: { qr: string; expires: number }; error?: string;
}

/** True when `path` is the folder or inside it. Case-insensitive on Windows. */
export function insideFolder(path: string, folder: string, windows = process.platform === 'win32') {
  const a = resolve(folder), b = resolve(path);
  const difference = relative(windows ? a.toLowerCase() : a, windows ? b.toLowerCase() : b);
  return difference === '' || (!difference.startsWith('..') && !isAbsolute(difference));
}

export function deviceId(key: Buffer) { return createHash('sha256').update(key).digest().subarray(0, 12).toString('base64url'); }
export function fingerprint(key: Buffer) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g)!.join(' ');
}

const limits = {
  handshakeMs: 10_000, idleMs: 90_000, sessions: 16, unauthenticatedPerAddress: 4,
  offerMs: 5 * 60_000, offerAttempts: 5, journal: 1000, journalTasks: 50, writeBuffer: 8 * 1024 * 1024,
};

interface Offer { id: string; code: string; expires: number; attempts: number }
interface Journal { seq: number; events: { seq: number; data: Buffer }[] }

class Session {
  readonly reader = new FrameReader();
  readonly assembler = new Assembler();
  readonly requests = new Bucket(40, 20);
  readonly starts = new Bucket(6, 0.1);
  readonly subscribed = new Set<string>();
  handshake: HandshakeState | undefined;
  transport: Transport | undefined;
  device: BridgeDevice | undefined;
  pairingDevice: BridgeDevice | undefined;
  pairingOffer: string | undefined;
  authenticated = false;
  timer: NodeJS.Timeout | undefined;
  constructor(readonly socket: Socket, readonly address: string) {}
}

export class DeskBridge {
  #server: Server | undefined;
  #config: BridgeConfig;
  readonly #sessions = new Set<Session>();
  readonly #guard: AddressGuard;
  readonly #journals = new Map<string, Journal>();
  #offer: Offer | undefined;
  #error: string | undefined;

  constructor(private readonly options: {
    identity: KeyPair; config: BridgeConfig; host: DeskHost;
    save: (config: BridgeConfig) => Promise<void>; log?: BridgeLog; now?: () => number;
    addresses?: () => string[]; bind?: string; onChange?: () => void;
  }) {
    this.#config = structuredClone(options.config);
    this.#guard = new AddressGuard(this.now);
  }

  private now = () => (this.options.now ?? Date.now)();
  private log(entry: Parameters<BridgeLog>[0]) { this.options.log?.(entry); }
  get config() { return structuredClone(this.#config); }
  get port() { const address = this.#server?.address(); return address && typeof address === 'object' ? address.port : undefined; }

  hosts() {
    const all = this.options.addresses?.() ?? Object.values(networkInterfaces()).flat()
      .filter(item => item && !item.internal && item.family === 'IPv4').map(item => item!.address);
    return all.filter(address => { const reach = reachOf(address); return reach === 'lan' || (this.#config.tailnet && reach === 'tailnet'); }).slice(0, 6);
  }

  status(): BridgeStatus {
    const connected = new Set([...this.#sessions].filter(session => session.authenticated).map(session => session.device?.id));
    const offer = this.#offer && this.#offer.expires > this.now() ? this.#offer : undefined;
    return {
      enabled: this.#config.enabled, listening: Boolean(this.#server?.listening), port: this.port ?? this.#config.port,
      tailnet: this.#config.tailnet, hosts: this.hosts(), folders: structuredClone(this.#config.folders),
      devices: this.#config.devices.map(({ key, ...device }) => ({ ...device, connected: connected.has(device.id), fingerprint: fingerprint(Buffer.from(key, 'base64url')) })),
      ...(offer ? { offer: { qr: this.qr(offer), expires: offer.expires } } : {}),
      ...(this.#error ? { error: this.#error } : {}),
    };
  }

  private qr(offer: Offer) {
    return encodeQr({ name: this.options.host.name(), key: this.options.identity.publicKey, pairing: offer.id, code: offer.code,
      hosts: this.hosts(), port: this.port ?? this.#config.port, expires: offer.expires });
  }

  async update(change: Partial<Pick<BridgeConfig, 'enabled' | 'tailnet' | 'port'>>) {
    if (change.port !== undefined && (!Number.isInteger(change.port) || change.port < 1024 || change.port > 65535)) throw new Error('Choose a port from 1024 to 65535.');
    const restart = (change.port !== undefined && change.port !== this.#config.port) || (change.enabled !== undefined && change.enabled !== this.#config.enabled);
    Object.assign(this.#config, change);
    if (change.tailnet === false) for (const session of this.#sessions) if (reachOf(session.address) === 'tailnet') session.socket.destroy();
    await this.options.save(this.config);
    if (restart) { await this.close(); if (this.#config.enabled) await this.start(); }
    this.changed();
  }

  async addFolder(path: string, name: string) {
    if (this.#config.folders.some(folder => insideFolder(path, folder.path) && insideFolder(folder.path, path))) throw new Error('This folder is already allowed.');
    if (this.#config.folders.length >= 20) throw new Error('Allow at most 20 folders.');
    const folder = { id: randomBytes(9).toString('base64url'), name: name.slice(0, 80) || 'Folder', path };
    this.#config.folders.push(folder);
    await this.options.save(this.config);
    this.changed();
    return folder;
  }

  async removeFolder(id: string) {
    this.#config.folders = this.#config.folders.filter(folder => folder.id !== id);
    await this.options.save(this.config);
    this.changed();
  }

  folder(id: string) { return this.#config.folders.find(folder => folder.id === id); }
  /** True when a task folder is inside an allowed folder. */
  allows(path: string | undefined) { return Boolean(path && this.#config.folders.some(folder => insideFolder(path, folder.path))); }

  async revoke(id: string) {
    this.#config.devices = this.#config.devices.filter(device => device.id !== id);
    for (const session of this.#sessions) if (session.device?.id === id || session.pairingDevice?.id === id) session.socket.destroy();
    await this.options.save(this.config);
    this.log({ event: 'revoked', device: id });
    this.changed();
  }

  createOffer() {
    if (!this.#server?.listening) throw new Error('Turn on phone access first.');
    this.#offer = { id: randomBytes(12).toString('base64url'), code: randomBytes(16).toString('base64url'), expires: this.now() + limits.offerMs, attempts: 0 };
    this.log({ event: 'pairing-offered' });
    this.changed();
    return { qr: this.qr(this.#offer), expires: this.#offer.expires };
  }

  cancelOffer() { this.#offer = undefined; this.changed(); }

  async start() {
    if (this.#server) return;
    this.#error = undefined;
    const server = createServer({ noDelay: true }, socket => this.accept(socket));
    server.maxConnections = limits.sessions * 2;
    this.#server = server;
    try {
      await new Promise<void>((done, fail) => {
        server.once('error', fail);
        server.listen({ port: this.#config.port, host: this.options.bind ?? '::', ipv6Only: false }, () => { server.off('error', fail); done(); });
      });
      server.on('error', () => undefined);
      this.log({ event: 'listening' });
    } catch (error) {
      this.#server = undefined;
      this.#error = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Port ' + this.#config.port + ' is in use. Choose another port.' : 'Orbit could not open the phone port.';
      this.changed();
      throw new Error(this.#error);
    }
    this.changed();
  }

  async close() {
    const server = this.#server;
    this.#server = undefined;
    this.#offer = undefined;
    for (const session of this.#sessions) session.socket.destroy();
    if (server) await new Promise<void>(done => server.close(() => done()));
    this.changed();
  }

  private changed() { this.options.onChange?.(); }

  /** Records a task event and sends it to every phone following that task. */
  publish(task: string, event: TaskEvent) {
    let journal = this.#journals.get(task);
    if (!journal) {
      if (this.#journals.size >= limits.journalTasks) this.#journals.delete(this.#journals.keys().next().value!);
      this.#journals.set(task, journal = { seq: 0, events: [] });
    }
    const seq = ++journal.seq;
    const data = Buffer.from(JSON.stringify({ type: 'event', task, seq, ...event }), 'utf8');
    journal.events.push({ seq, data });
    if (journal.events.length > limits.journal) journal.events.splice(0, journal.events.length - limits.journal);
    for (const session of this.#sessions) if (session.authenticated && session.subscribed.has(task)) this.write(session, data);
  }

  private accept(socket: Socket) {
    const address = normalizeAddress(socket.remoteAddress);
    const reach = reachOf(address);
    if (!allowedReach(reach, this.#config.tailnet)) { this.log({ event: 'refused', reach, reason: 'outside' }); socket.destroy(); return; }
    const pending = [...this.#sessions].filter(item => !item.authenticated && item.address === address).length;
    if (this.#sessions.size >= limits.sessions || pending >= limits.unauthenticatedPerAddress || !this.#guard.admit(address)) {
      this.log({ event: 'refused', reach, reason: 'limit' });
      socket.destroy();
      return;
    }
    const session = new Session(socket, address);
    this.#sessions.add(session);
    session.timer = setTimeout(() => socket.destroy(), limits.handshakeMs);
    socket.on('data', chunk => {
      try {
        for (const message of session.reader.push(chunk)) this.receive(session, message);
        if (session.reader.pending > 70_000) throw new Error('Frame too large.');
      } catch { this.fail(session, 'damaged'); }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(session.timer);
      this.#sessions.delete(session);
      if (session.authenticated) { this.log({ event: 'disconnected', device: session.device?.id }); this.changed(); }
    });
  }

  private fail(session: Session, reason: string) {
    if (!session.authenticated) this.#guard.fail(session.address);
    this.log({ event: 'closed', device: session.device?.id, reason });
    session.socket.destroy();
  }

  private receive(session: Session, message: Buffer) {
    if (!session.transport) return this.handshake(session, message);
    const piece = session.transport.receive.decryptWithAd(Buffer.alloc(0), message);
    const whole = session.assembler.push(piece);
    if (!whole) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(() => this.fail(session, 'idle'), limits.idleMs);
    let request: Request | undefined;
    try {
      request = parseRequest(whole);
      if (!session.authenticated) {
        // The first sealed message proves the phone holds the keys for this session, so pairing is only saved now.
        if (request.type !== 'hello') throw new ProtocolError('denied', 'Say hello first.');
        void this.confirm(session, request);
        return;
      }
      if (!session.requests.take()) throw new ProtocolError('rate-limited', 'Too many requests. Wait a moment.');
      const current = request;
      void this.handle(session, current).then(result => this.reply(session, current.id, result),
        error => this.replyError(session, current.id, error));
    } catch (error) {
      if (!session.authenticated) return this.fail(session, 'no-hello');
      this.replyError(session, request?.id ?? readId(whole), error);
    }
  }

  private handshake(session: Session, message: Buffer) {
    if (session.handshake) throw new Error('Unexpected handshake frame.');
    const handshake = session.handshake = new HandshakeState({ initiator: false, prologue, s: this.options.identity });
    const payload = parseJson(handshake.readMessageOne(message));
    const phoneKey = handshake.remoteStatic!;
    const name = typeof payload.device === 'string' ? payload.device.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 60) : '';
    let device = this.#config.devices.find(item => item.key === phoneKey.toString('base64url'));
    let refusal: string | undefined;
    if (payload.v !== protocolVersion) refusal = 'unsupported-version';
    else if (payload.pair && typeof payload.pair === 'object') {
      const pair = payload.pair as Record<string, unknown>;
      const offer = this.#offer;
      if (!offer || offer.expires <= this.now() || offer.id !== pair.id || typeof pair.proof !== 'string') refusal = 'pairing-expired';
      else {
        const expected = hmacSha256(Buffer.from(offer.code, 'utf8'), pairingProofInput(offer.id, phoneKey, this.options.identity.publicKey));
        const received = Buffer.from(pair.proof, 'base64url');
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
          offer.attempts++;
          if (offer.attempts >= limits.offerAttempts) this.#offer = undefined;
          refusal = 'pairing-failed';
        } else if (!device) {
          session.pairingDevice = { id: deviceId(phoneKey), name: name || 'Phone', key: phoneKey.toString('base64url'), added: this.now() };
          session.pairingOffer = offer.id;
          device = session.pairingDevice;
        }
      }
    } else if (!device) refusal = 'not-paired';
    const reply = refusal ? { v: protocolVersion, error: refusal } : { v: protocolVersion, name: this.options.host.name(), device: device!.id };
    const { message: answer, transport } = handshake.writeMessageTwo(Buffer.from(JSON.stringify(reply), 'utf8'));
    session.socket.write(frame(answer));
    if (refusal) {
      this.log({ event: 'refused', reason: refusal });
      this.#guard.fail(session.address);
      session.socket.end();
      setTimeout(() => session.socket.destroy(), 1000).unref();
      return;
    }
    session.device = device;
    session.transport = transport;
  }

  private async confirm(session: Session, hello: Extract<Request, { type: 'hello' }>) {
    if (session.pairingDevice) {
      const offer = this.#offer;
      if (!offer || offer.expires <= this.now() || offer.id !== session.pairingOffer) return this.fail(session, 'pairing-expired');
      this.#offer = undefined;
      this.#config.devices = [...this.#config.devices.filter(item => item.id !== session.pairingDevice!.id), session.pairingDevice];
      session.device = session.pairingDevice;
      session.pairingDevice = undefined;
      this.log({ event: 'paired', device: session.device.id });
    }
    if (!session.device || !this.#config.devices.some(item => item.id === session.device!.id)) return this.fail(session, 'revoked');
    session.authenticated = true;
    session.device.lastSeen = this.now();
    const saved = this.#config.devices.find(item => item.id === session.device!.id);
    if (saved) saved.lastSeen = session.device.lastSeen;
    await this.options.save(this.config).catch(() => undefined);
    this.log({ event: 'connected', device: session.device.id });
    this.changed();
    try { this.reply(session, hello.id, await this.handle(session, hello)); }
    catch (error) { this.replyError(session, hello.id, error); }
  }

  private folders(): FolderView[] { return this.#config.folders.map(({ id, name }) => ({ id, name })); }

  private async handle(session: Session, request: Request): Promise<unknown> {
    const host = this.options.host;
    switch (request.type) {
      case 'hello':
        if (request.protocol !== protocolVersion) throw new ProtocolError('unsupported', 'Update Orbit on this phone or PC so both speak the same version.');
        return { protocol: protocolVersion, desk: { name: host.name(), version: host.version() }, device: { id: session.device!.id, name: session.device!.name }, folders: this.folders() };
      case 'ping': return {};
      case 'folders.list': return this.folders();
      case 'tasks.list': return host.tasks();
      case 'task.start': {
        const folder = this.folder(request.folder);
        if (!folder) throw new ProtocolError('denied', 'This folder is not shared with your phone.');
        if (!session.starts.take()) throw new ProtocolError('rate-limited', 'Too many new tasks. Wait a minute.');
        const task = await host.startTask(folder, request.prompt);
        session.subscribed.add(task.id);
        // The agent may already have streamed; the task is new, so send its whole journal.
        const early = this.#journals.get(task.id)?.events ?? [];
        queueMicrotask(() => { for (const event of early) this.write(session, event.data); });
        return { task, seq: 0 };
      }
      case 'task.get': {
        const snapshot = host.snapshot(request.task);
        session.subscribed.add(request.task);
        return { task: snapshot, seq: this.#journals.get(request.task)?.seq ?? 0 };
      }
      case 'task.subscribe': {
        host.snapshot(request.task);
        const journal = this.#journals.get(request.task);
        session.subscribed.add(request.task);
        if (!journal) return { reset: request.after > 0, seq: 0 };
        const oldest = journal.events[0]?.seq ?? journal.seq + 1;
        if (request.after > journal.seq || request.after < oldest - 1) return { reset: true, seq: journal.seq };
        const missed = journal.events.filter(event => event.seq > request.after);
        queueMicrotask(() => { for (const event of missed) this.write(session, event.data); });
        return { reset: false, seq: journal.seq };
      }
      case 'task.unsubscribe': session.subscribed.delete(request.task); return {};
      case 'task.send': host.snapshot(request.task); await host.send(request.task, request.text); return {};
      case 'task.act': host.snapshot(request.task); await host.act(request.task); return {};
      case 'step.decide':
        host.snapshot(request.task);
        await host.decide(request.task, request.step, request.approve, request.note ?? '', request.confirmRisk === true);
        this.log({ event: request.approve ? 'approved' : 'rejected', device: session.device!.id });
        return {};
      case 'task.stop': host.snapshot(request.task); host.stop(request.task); return {};
    }
  }

  private reply(session: Session, id: number, result: unknown) {
    this.write(session, Buffer.from(JSON.stringify({ type: 'reply', re: id, ok: true, result }), 'utf8'));
  }

  private replyError(session: Session, id: number | undefined, error: unknown) {
    const known = error instanceof ProtocolError ? error
      : new ProtocolError('failed', error instanceof Error && !('code' in error) ? error.message : 'Orbit could not complete this request.');
    this.write(session, Buffer.from(JSON.stringify({ type: 'reply', re: id ?? null, ok: false, error: { code: known.code, message: known.message } }), 'utf8'));
  }

  private write(session: Session, data: Buffer) {
    if (!session.transport || session.socket.destroyed) return;
    if (session.socket.writableLength > limits.writeBuffer) { this.fail(session, 'slow'); return; }
    try { for (const piece of pieces(data)) session.socket.write(frame(session.transport.send.encryptWithAd(Buffer.alloc(0), piece))); }
    catch { this.fail(session, 'write'); }
  }
}

function parseJson(bytes: Buffer): Record<string, unknown> {
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid payload.');
  return value as Record<string, unknown>;
}

function readId(bytes: Buffer) {
  try { const id = (JSON.parse(bytes.toString('utf8')) as { id?: unknown }).id; return Number.isSafeInteger(id) ? id as number : undefined; }
  catch { return undefined; }
}
