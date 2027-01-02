import { phoneJson, phoneText } from './privacy';
import type { PhonePulls } from './pulls';
import { SettingsRefusal, type SettingsBridge } from './settings';
import { noteKnock } from './reachability';
import { FileReviews, shareableName, type ReviewFiles } from './files';
import type { ChatBridge } from './chats';
import type { ModelBridge } from './models';
import type { FleetFolderGrant } from '../fleet/service';
import type { LeadCoordinator } from '../fleet/lead-coordinator';
import { projectLeadTimeline } from '../fleet/lead-projection';
import { portErrorMessage } from '../../friendly-error';
import { createServer, type Server, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { basename, relative, resolve, isAbsolute, sep } from 'node:path';
import { Assembler, frame, FrameReader, pieces } from './frames';
import { HandshakeState, hmacSha256, type KeyPair, type Transport } from './noise';
import { AddressGuard, allowedReach, Bucket, normalizeAddress, reachOf } from './policy';
import type { LeadPhoneReview, LeadPhoneView } from './fleet-lead';
import type { LeadPhoneOffer } from './lead-start';
import type { FleetAction, FleetStartInput, FleetTaskView, SharedFleetStart } from './protocol';
import { defaultPort, encodeQr, pairingProofInput, parseRequest, prologue, protocolVersion, ProtocolError,
  type FolderView, type PcModelEvent, type Request, type TaskEvent, type TaskSnapshot, type TaskSummary } from './protocol';

export interface BridgeFolder { id: string; name: string; path: string; workspaceId?: string }
export interface BridgeDevice { id: string; name: string; key: string; added: number; lastSeen?: number }
export interface BridgeConfig { enabled: boolean; port: number; tailnet: boolean; fleetAccess: boolean;
  /** Lets a paired phone apply a finished Fleet lead run to the owner's branch. Off unless the owner turns it on here. */
  approveResults: boolean;
  /** Lets paired phones answer what the settings agent proposes. Off unless the owner turns it on. */
  approveSettings: boolean;
  /** Lets a paired phone allow a waiting push or merge of a pull request. Off unless the owner turns it on. */
  approvePulls: boolean;
  /** Lets paired phones read and add to the chats the owner chose. Off unless the owner turns it on. */
  chatSync: boolean;
  /** Lets paired phones chat with the models in LM Studio and Ollama on this PC. Off unless the owner turns it on. */
  models: boolean; folders: BridgeFolder[]; devices: BridgeDevice[] }

export const defaultBridgeConfig = (): BridgeConfig => ({ enabled: false, port: defaultPort, tailnet: false, fleetAccess: false, approveResults: false, approveSettings: false, approvePulls: false, chatSync: false, models: false, folders: [], devices: [] });

/** What the desktop app offers the phone. Every call must enforce the folder allowlist and the approval gate. */
export interface DeskHost {
  name(): string;
  version(): string;
  inUse?(): boolean;
  tasks(): TaskSummary[];
  snapshot(task: string): TaskSnapshot;
  startTask(folder: BridgeFolder, prompt: string): Promise<TaskSummary>;
  send(task: string, text: string): Promise<void>;
  act(task: string, planRevision?: string): Promise<void>;
  decide(task: string, step: string, approve: boolean, note: string, confirmRisk: boolean): Promise<void>;
  stop(task: string): void;
  /** Fleet tasks, as the phone may see them. Empty when the fleet is not running. */
  fleetTasks(): FleetTaskView[];
  startFleet(input: FleetStartInput): Promise<FleetTaskView>;
  startSharedFleet(input: SharedFleetStart, grant: FleetFolderGrant): Promise<FleetTaskView>;
  controlFleet(task: string, action: FleetAction): void;
  decideFleet?(task: string, approval: string, approve: boolean, confirmRisk: boolean): void;
  steerFleet(task: string, text: string): void;
  answerFleet(task: string, text: string, revision?: string): void;
  chats?: ChatBridge;
  models?: ModelBridge;
  settings?: SettingsBridge;
  pulls?: PhonePulls;
  hasLead?(): boolean;
  /** `label` names a project folder only while it is shared for Fleet. */
  leadRun?(label: (path: string) => string | undefined, picks?: boolean, review?: boolean): { run?: LeadPhoneView };
  canStartLead?(): boolean;
  canSteerLead?(): boolean;
  canUpdateLead?(): boolean;
  canLookLead?(): boolean;
  leadProjects?(folders: BridgeFolder[]): Promise<LeadPhoneOffer>;
  startLead?(input: { goal: string; choice: string; capUsd: number; clear?: string; picture?: Buffer }, grant: FleetFolderGrant, label: (path: string) => string | undefined): Promise<{ run: string }>;
  reviewLead?(run: string, label: (path: string) => string | undefined, allowed: () => boolean): Promise<LeadPhoneReview | { applied: true }>;
  actOnLead?(input: Omit<Extract<Request, { type: 'fleet.lead.act' }>, 'id' | 'type'>, label: (path: string) => string | undefined, allowed?: () => boolean): Promise<void>;
}

export type BridgeLog = (entry: { event: string; device?: string; reach?: string; reason?: string }) => void;

export interface BridgeStatus {
  enabled: boolean; listening: boolean; port: number; tailnet: boolean; fleetAccess: boolean; approveResults: boolean; approveSettings: boolean; approvePulls: boolean; chatSync: boolean; models: boolean; hosts: string[];
  folders: BridgeFolder[]; devices: (Omit<BridgeDevice, 'key'> & { connected: boolean; fingerprint: string })[];
  offer?: { qr: string; expires: number; fingerprint: string }; error?: string;
}

/** True when `path` is the folder or inside it. Case-insensitive on Windows. */
export function insideFolder(path: string, folder: string, windows = process.platform === 'win32') {
  const a = resolve(folder), b = resolve(path);
  const difference = relative(windows ? a.toLowerCase() : a, windows ? b.toLowerCase() : b);
  // Only a real ".." segment means the path leaves the folder; a name such as "..notes" is inside it.
  const leaves = difference === '..' || difference.startsWith('..' + sep);
  return difference === '' || (!leaves && !isAbsolute(difference));
}

export function deviceId(key: Buffer) { return createHash('sha256').update(key).digest().subarray(0, 12).toString('base64url'); }
export function fingerprint(key: Buffer) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g)!.join(' ');
}

type FixtureLeadSnapshot = Readonly<{ coordinator: LeadCoordinator; waitForRead?: () => Promise<void> }>;
type FixtureLeadTimeline = Readonly<{
  deviceKey: string; folderId: string; workspaceId: string;
  // Each immutable selection gets a new object, even after returning to the same job or revision.
  current(): FixtureLeadSnapshot | undefined;
}>;
const unavailableLeadTimeline = Object.freeze({ version: 1, timeline: Object.freeze({ state: 'unavailable' as const }) });

const modelsOff = 'Turn on chatting with this PC’s models on the Phone page on the PC.';

type OrdinaryRequest = Exclude<Request, { type: 'fleet.lead.timeline' }>;

const limits = {
  handshakeMs: 10_000, idleMs: 90_000, sessions: 16, unauthenticatedPerAddress: 4,
  offerMs: 5 * 60_000, offerAttempts: 5, journal: 1000, journalTasks: 50, writeBuffer: 8 * 1024 * 1024, chatWaitMs: 250,
  // LM Studio and Ollama share one graphics card, so more replies at once only make each of them slower.
  modelRuns: 4,
};

interface Offer { id: string; code: string; expires: number; attempts: number }
interface Journal { bytes: number; seq: number; events: { seq: number; data: Buffer }[] }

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
  /** The chat list this phone last got, once it asked to follow chats. */
  chats: string | undefined;
  /** The one reply a model on this PC is writing for this phone. */
  model: { run: string; stop: AbortController } | undefined;
  confirming = false;
  lastRequest = -1;
  timer: NodeJS.Timeout | undefined;
  constructor(readonly socket: Socket, readonly address: string) {}
}

export class DeskBridge {
  #server: Server | undefined;
  #config: BridgeConfig;
  #fleetEpoch = 0;
  readonly #sessions = new Set<Session>();
  readonly #guard: AddressGuard;
  readonly #files?: FileReviews;
  readonly #fixtureTimeline?: { source: FixtureLeadTimeline; revisions: WeakMap<FixtureLeadSnapshot, string> };
  readonly #journals = new Map<string, Journal>();
  #offer: Offer | undefined;
  #error: string | undefined;
  #writes: Promise<void> = Promise.resolve();
  #chatTimer: NodeJS.Timeout | undefined;

  constructor(private readonly options: {
    identity: KeyPair; config: BridgeConfig; host: DeskHost;
    save: (config: BridgeConfig) => Promise<void>; log?: BridgeLog; now?: () => number;
    addresses?: () => string[]; bind?: string; onChange?: () => void; reviewFiles?: ReviewFiles;
    /** Isolated loopback tests only; ordinary startBridge never supplies a source. */
    fixtureLeadTimeline?: FixtureLeadTimeline;
  }) {
    this.#config = structuredClone(options.config);
    this.#guard = new AddressGuard(this.now);
    if (options.reviewFiles) this.#files = new FileReviews(options.reviewFiles, this.now);
    if (options.bind === '127.0.0.1' && options.fixtureLeadTimeline) {
      this.#fixtureTimeline = { source: options.fixtureLeadTimeline, revisions: new WeakMap() };
    }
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
      tailnet: this.#config.tailnet, fleetAccess: this.#config.fleetAccess, approveResults: this.#config.approveResults, approveSettings: this.#config.approveSettings, approvePulls: this.#config.approvePulls, chatSync: this.#config.chatSync, models: this.#config.models, hosts: this.hosts(), folders: structuredClone(this.#config.folders),
      devices: this.#config.devices.map(({ key, ...device }) => ({ ...device, connected: connected.has(device.id), fingerprint: fingerprint(Buffer.from(key, 'base64url')) })),
      ...(offer ? { offer: { qr: this.qr(offer), expires: offer.expires, fingerprint: fingerprint(this.options.identity.publicKey) } } : {}),
      ...(this.#error ? { error: this.#error } : {}),
    };
  }

  private qr(offer: Offer) {
    return encodeQr({ name: this.options.host.name(), key: this.options.identity.publicKey, pairing: offer.id, code: offer.code,
      hosts: this.hosts(), port: this.port ?? this.#config.port, expires: offer.expires });
  }

  // Serialize durable writes. A delayed last-seen update must never restore a revoked phone.
  private persist(pairing?: Session) {
    const write = this.#writes.then(async () => {
      const config = this.config;
      const device = pairing?.pairingDevice;
      if (device) {
        if (!config.enabled || pairing!.socket.destroyed || config.devices.length >= 20 ||
          config.devices.some(other => other.id === device.id)) throw new Error('Pairing unavailable.');
        config.devices.push(device);
      }
      await this.options.save(config);
      if (device) {
        if (pairing!.socket.destroyed || !this.#config.enabled) {
          await this.options.save(this.config);
          throw new Error('Pairing cancelled.');
        }
        this.#config.devices.push(device);
      }
    });
    this.#writes = write.catch(() => undefined);
    return write;
  }

  async update(change: Partial<Pick<BridgeConfig, 'enabled' | 'tailnet' | 'fleetAccess' | 'approveResults' | 'approveSettings' | 'approvePulls' | 'chatSync' | 'models' | 'port'>>) {
    if (change.port !== undefined && (!Number.isInteger(change.port) || change.port < 1024 || change.port > 65535)) throw new Error('Choose a port from 1024 to 65535.');
    const restart = (change.port !== undefined && change.port !== this.#config.port) || (change.enabled !== undefined && change.enabled !== this.#config.enabled);
    if (change.fleetAccess !== undefined && change.fleetAccess !== this.#config.fleetAccess) this.#fleetEpoch++;
    Object.assign(this.#config, change);
    if (change.chatSync === false) this.stopChats();
    if (change.models === false) for (const session of this.#sessions) {
      const run = session.model?.run;
      this.stopModel(session);
      if (run) this.tellModel(session, run, { error: modelsOff, reason: 'turned-off' });
    }
    if (change.tailnet === false) for (const session of this.#sessions) if (reachOf(session.address) === 'tailnet') session.socket.destroy();
    if (restart) await this.close();
    await this.persist();
    if (restart && this.#config.enabled) await this.start();
    this.changed();
  }

  async addFolder(path: string, name: string, workspaceId: string) {
    if (this.#config.folders.some(folder => insideFolder(path, folder.path) && insideFolder(folder.path, path))) throw new Error('This folder is already allowed.');
    if (this.#config.folders.length >= 20) throw new Error('Allow at most 20 folders.');
    const folder = { id: randomBytes(9).toString('base64url'), name: name.slice(0, 80) || 'Folder', path, workspaceId };
    this.#config.folders.push(folder);
    for (const session of this.#sessions) this.#files?.clear(session);
    await this.persist();
    this.changed();
    return folder;
  }

  async removeFolder(id: string) {
    this.#config.folders = this.#config.folders.filter(folder => folder.id !== id);
    for (const session of this.#sessions) this.#files?.clear(session);
    this.clearJournals();
    await this.persist();
    this.changed();
  }

  folder(id: string) { return this.#config.folders.find(folder => folder.id === id); }
  /** True when a task folder is inside an allowed folder. */
  allows(path: string | undefined) { return Boolean(path && this.#config.folders.some(folder => insideFolder(path, folder.path))); }

  async revoke(id: string) {
    this.#config.devices = this.#config.devices.filter(device => device.id !== id);
    for (const session of this.#sessions) if (session.device?.id === id || session.pairingDevice?.id === id) {
      this.#files?.clear(session);
      session.socket.destroy();
    }
    await this.persist();
    this.log({ event: 'revoked', device: id });
    this.changed();
  }

  createOffer() {
    if (!this.#config.enabled || !this.#server?.listening) throw new Error('Turn on phone access first.');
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
      const listen = (host: string) => new Promise<void>((done, fail) => {
        server.once('error', fail);
        server.listen({ port: this.#config.port, host, ipv6Only: false }, () => { server.off('error', fail); done(); });
      });
      // '::' takes phones on both kinds of address, but a PC with IPv6 turned off doesn't have it.
      await listen(this.options.bind ?? '::').catch((error: NodeJS.ErrnoException) => {
        if (this.options.bind || !['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code ?? '')) throw error;
        return listen('0.0.0.0');
      });
      server.on('error', () => undefined);
      this.log({ event: 'listening' });
    } catch (error) {
      this.#server = undefined;
      this.#error = portErrorMessage(error, this.#config.port);
      this.changed();
      throw new Error(this.#error);
    }
    this.changed();
  }

  async close() {
    const server = this.#server;
    this.#server = undefined;
    this.#offer = undefined;
    clearTimeout(this.#chatTimer);
    this.#chatTimer = undefined;
    this.clearJournals();
    for (const session of this.#sessions) {
      this.#files?.clear(session);
      session.socket.destroy();
    }
    if (server) await new Promise<void>(done => server.close(() => done()));
    this.changed();
  }

  private changed() { this.options.onChange?.(); }

  /** Drops saved events but keeps each task's last number. A phone ignores numbers it has already passed. */
  private clearJournals() {
    for (const journal of this.#journals.values()) { journal.events = []; journal.bytes = 0; }
  }

  /** Records a task event and sends it to every phone following that task. */
  publish(task: string, event: TaskEvent) {
    const journal = this.#journals.get(task) ?? { bytes: 0, seq: 0, events: [] };
    if (!journal.events.length) {
      const held = [...this.#journals.values()].filter(item => item.events.length);
      if (held.length >= limits.journalTasks) { held[0].events = []; held[0].bytes = 0; }
      // Move it to the end, so the task that has held events longest goes first.
      this.#journals.delete(task);
      this.#journals.set(task, journal);
    }
    const seq = ++journal.seq;
    const data = phoneJson({ type: 'event', task, seq, ...event });
    journal.events.push({ seq, data });
    journal.bytes += data.length;
    while (journal.events.length > limits.journal || journal.bytes > 4 * 1024 * 1024) {
      journal.bytes -= journal.events.shift()!.data.length;
    }
    for (const session of this.#sessions) if (session.authenticated && session.subscribed.has(task)) this.write(session, data);
  }

  /** Call after a save. Phones that follow chats hear about it shortly after, and only when a synced chat changed. */
  chatsChanged() {
    if (this.#chatTimer || !this.#config.chatSync || ![...this.#sessions].some(session => session.chats !== undefined)) return;
    this.#chatTimer = setTimeout(() => {
      this.#chatTimer = undefined;
      if (!this.#config.chatSync) return;
      const chats = this.options.host.chats?.list() ?? [];
      const text = JSON.stringify(chats);
      for (const session of this.#sessions) {
        if (session.chats === undefined || session.chats === text || !session.authenticated) continue;
        session.chats = text;
        this.write(session, phoneJson({ type: 'event', event: 'chats', chats }));
      }
    }, limits.chatWaitMs);
  }

  private stopChats() {
    for (const session of this.#sessions) {
      if (session.chats === undefined) continue;
      session.chats = undefined;
      this.write(session, phoneJson({ type: 'event', event: 'chats', off: true }));
    }
  }

  private accept(socket: Socket) {
    const address = normalizeAddress(socket.remoteAddress);
    const reach = reachOf(address);
    if (!this.#config.enabled || !allowedReach(reach, this.#config.tailnet)) { this.log({ event: 'refused', reach, reason: 'outside' }); socket.destroy(); return; }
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
      this.#files?.clear(session);
      this.stopModel(session);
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
    if (session.socket.destroyed || !this.#config.enabled) return;
    if (session.confirming) return this.fail(session, 'hello-pending');
    if (!session.transport) return this.handshake(session, message);
    const piece = session.transport.receive.decryptWithAd(Buffer.alloc(0), message);
    const whole = session.assembler.push(piece);
    if (!whole) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(() => this.fail(session, 'idle'), limits.idleMs);
    let request: Request | undefined;
    try {
      if (session.authenticated && !session.requests.take()) throw new ProtocolError('rate-limited', 'Too many requests. Wait a moment.');
      request = parseRequest(whole, session.authenticated && Boolean(this.#fixtureTimeline));
      if (request.id <= session.lastRequest) throw new ProtocolError('bad-request', 'Request numbers must increase.');
      session.lastRequest = request.id;
      if (!session.authenticated) {
        // The first sealed message proves the phone holds the keys for this session, so pairing is only saved now.
        if (request.type !== 'hello') throw new ProtocolError('denied', 'Say hello first.');
        if (request.protocol !== protocolVersion) return this.fail(session, 'unsupported-version');
        session.confirming = true;
        void this.confirm(session, request).catch(() => this.fail(session, 'save-failed'));
        return;
      }
      const current = request;
      if (current.type === 'fleet.lead.timeline') {
        void this.readLeadTimeline(session, current.id).catch(() => this.reply(session, current.id, unavailableLeadTimeline));
        return;
      }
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
    noteKnock(this.now());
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
        } else {
          session.pairingOffer = offer.id;
          if (!device) {
            session.pairingDevice = { id: deviceId(phoneKey), name: name || 'Phone', key: phoneKey.toString('base64url'), added: this.now() };
            device = session.pairingDevice;
          }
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
    if (session.pairingOffer) {
      const offer = this.#offer;
      if (!offer || offer.expires <= this.now() || offer.id !== session.pairingOffer) return this.fail(session, 'pairing-expired');
      this.#offer = undefined;
      this.changed();
    }
    if (!session.device) return this.fail(session, 'revoked');
    session.device.lastSeen = this.now();
    await this.persist(session);
    if (!this.#config.enabled || session.socket.destroyed ||
      !this.#config.devices.some(item => item.key === session.device!.key)) return this.fail(session, 'revoked');
    if (session.pairingDevice) this.log({ event: 'paired', device: session.device.id });
    session.pairingDevice = undefined;
    session.confirming = false;
    session.authenticated = true;
    this.log({ event: 'connected', device: session.device.id });
    this.changed();
    try { this.reply(session, hello.id, await this.handle(session, hello)); }
    catch (error) { this.replyError(session, hello.id, error); }
  }

  /** A phone must see one exact, unambiguous label for an owner-pinned folder. */
  private pinnedFolder(folder: BridgeFolder) {
    const { id, name, workspaceId } = folder;
    return Boolean(workspaceId && /^\d+:\d+$/.test(workspaceId))
      && name === basename(folder.path) && phoneText(name) === name && name.trim() === name
      && name.length > 0 && name.length <= 80 && !/[\p{Cf}\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)
      && !this.#config.folders.some(other => other !== folder && (other.id === id || other.name.normalize().toLowerCase() === name.normalize().toLowerCase()));
  }

  private sharedForFleet(folder: BridgeFolder) {
    return this.#config.fleetAccess && this.pinnedFolder(folder);
  }

  /** The owner's setting, for a phone that is still paired and connected. */
  private mayApprove(session: Session) { return this.#config.approveResults && this.#config.fleetAccess && this.present(session); }
  private mayAllowPulls(session: Session) { return this.#config.approvePulls && this.#config.fleetAccess && this.present(session); }
  private mayAnswerSettings(session: Session) { return this.#config.approveSettings && this.present(session); }

  private present(session: Session) {
    return Boolean(session.authenticated) && !session.socket.destroyed && this.#sessions.has(session)
      && this.#config.devices.some(device => device.key === session.device?.key);
  }

  /** The label of the shared folder that is exactly this project. A shared parent folder is not enough. */
  private leadFolder(path: string) {
    return this.#config.folders.find(folder => folder.path === path && this.sharedForFleet(folder))?.name;
  }

  /** Permission to start work in this folder, for as long as both the phone and the folder keep theirs. */
  private grant(session: Session, id: string, name: string): FleetFolderGrant {
    const folder = this.folder(id);
    if (!folder?.workspaceId || name !== folder.name || !this.sharedForFleet(folder)) {
      throw new ProtocolError('denied', 'Choose a current Fleet folder shared by the PC.');
    }
    if (!session.starts.take()) throw new ProtocolError('rate-limited', 'Too many new tasks. Wait a minute.');
    const epoch = this.#fleetEpoch;
    const { path, workspaceId } = folder;
    return { path, workspaceId,
      current: () => this.#config.enabled && this.#fleetEpoch === epoch && this.sharedForFleet(folder)
        && this.folder(id) === folder && folder.path === path && folder.workspaceId === workspaceId && folder.name === name
        && Boolean(session.authenticated) && !session.socket.destroyed && this.#sessions.has(session)
        && this.#config.devices.some(device => device.key === session.device?.key) };
  }

  private browsable(folder: BridgeFolder) {
    return this.#files && this.pinnedFolder(folder) && shareableName(folder.name);
  }

  private chats() {
    const { chats } = this.options.host;
    if (!chats) throw new ProtocolError('unsupported', 'Update Orbit on the PC to sync chats.');
    return chats;
  }

  private models() {
    const { models } = this.options.host;
    if (!models) throw new ProtocolError('unsupported', 'Update Orbit on the PC to chat with its models.');
    return models;
  }

  private stopModel(session: Session) {
    session.model?.stop.abort();
    session.model = undefined;
  }

  /**
   * Not filtered like task events: these are the model's words about the phone's own text. The model can't read
   * anything on this PC, and hiding key-like words would damage the code it writes.
   */
  private tellModel(session: Session, run: string, event: PcModelEvent) {
    this.write(session, Buffer.from(JSON.stringify({ type: 'event', event: 'model', run, ...event }), 'utf8'));
  }

  private async startModel(session: Session, { run, server, model, system, messages }: Extract<Request, { type: 'models.chat' }>) {
    const models = this.models();
    if (session.model) throw new ProtocolError('busy', 'The PC is still writing your last reply.');
    if ([...this.#sessions].filter(other => other.model).length >= limits.modelRuns) throw new ProtocolError('busy', 'The models on the PC are busy. Try again in a moment.');
    // Claimed before the first wait, so two requests at once can't both start.
    const current = session.model = { run, stop: new AbortController() };
    const { signal } = current.stop;
    const free = () => { if (session.model === current) session.model = undefined; };
    let write: Awaited<ReturnType<ModelBridge['open']>>;
    try { write = await models.open({ server, model, messages, ...(system === undefined ? {} : { system }) }); }
    catch (error) { free(); throw error; }
    // The phone gets the answer to its request first, then the words.
    setImmediate(() => void (signal.aborted ? Promise.resolve() : write(signal, event => {
      if (signal.aborted) return;
      if ('done' in event || 'error' in event) free();
      this.tellModel(session, run, event);
    })).finally(free));
    return {};
  }

  private folders(): FolderView[] {
    return this.#config.folders.map(folder => ({ id: folder.id, name: folder.name,
      ...(this.sharedForFleet(folder) ? { fleet: true as const } : {}),
      ...(this.browsable(folder) ? { browse: true as const } : {}) }));
  }

  private leadTimelineScope(session: Session, source: FixtureLeadTimeline) {
    const device = session.device;
    const folder = this.folder(source.folderId);
    return this.#config.enabled && session.address === '127.0.0.1' && session.authenticated &&
      !session.socket.destroyed && this.#sessions.has(session) && device?.key === source.deviceKey &&
      this.#config.devices.includes(device) && folder?.workspaceId === source.workspaceId && this.sharedForFleet(folder)
      ? folder : undefined;
  }

  private async readLeadTimeline(session: Session, requestId: number) {
    const fixture = this.#fixtureTimeline;
    if (!fixture) return this.reply(session, requestId, unavailableLeadTimeline);
    const { source, revisions } = fixture;
    const folder = this.leadTimelineScope(session, source);
    if (!folder) return this.reply(session, requestId, unavailableLeadTimeline);
    const device = session.device;
    const { path, workspaceId, name } = folder;
    const epoch = this.#fleetEpoch;
    const snapshot = source.current();
    if (!snapshot || snapshot.coordinator.run.plan.folder !== path) return this.reply(session, requestId, unavailableLeadTimeline);
    const timeline = projectLeadTimeline(snapshot.coordinator);
    if (timeline.state !== 'ready') return this.reply(session, requestId, unavailableLeadTimeline);
    let revision = revisions.get(snapshot);
    if (!revision) {
      revision = randomBytes(16).toString('hex');
      revisions.set(snapshot, revision);
    }
    await snapshot.waitForRead?.();

    // No Promise handoff between the last check and enqueuing the sealed response.
    if (source.current() !== snapshot || this.#fleetEpoch !== epoch || session.device !== device ||
        session.lastRequest !== requestId || this.leadTimelineScope(session, source) !== folder ||
        folder.path !== path || folder.workspaceId !== workspaceId || folder.name !== name) {
      return this.reply(session, requestId, unavailableLeadTimeline);
    }
    this.reply(session, requestId, { version: 1, revision, timeline });
  }

  private async handle(session: Session, request: OrdinaryRequest): Promise<unknown> {
    const host = this.options.host;
    if (request.type.startsWith('fleet.') && !this.#config.fleetAccess) {
      throw new ProtocolError('fleet-disabled', 'Enable fleet access on the PC.');
    }
    if (request.type.startsWith('chats.') && request.type !== 'chats.unfollow' && !this.#config.chatSync) {
      throw new ProtocolError('denied', 'Turn on chat sync on the Phone page on the PC.');
    }
    if (request.type.startsWith('models.') && request.type !== 'models.stop' && !this.#config.models) throw new ProtocolError('denied', modelsOff);
    switch (request.type) {
      case 'hello':
        if (request.protocol !== protocolVersion) throw new ProtocolError('unsupported', 'Update Orbit on this phone or PC so both speak the same version.');
        return { protocol: protocolVersion, fleetReadPage: true, ...(host.chats ? { chatSync: true } : {}), ...(host.models ? { pcModels: true } : {}), ...(host.settings && this.#config.approveSettings ? { settingsApprovals: true } : {}), ...(host.decideFleet ? { fleetDecide: true } : {}), ...(host.pulls ? { pullRequests: true } : {}),
          ...(host.hasLead?.() ? { fleetLead: true, fleetLeadPicks: true } : {}),
          ...(host.canStartLead?.() ? { fleetLeadStart: true } : {}),
          ...(host.canSteerLead?.() ? { fleetLeadSteer: true } : {}),
          ...(host.canUpdateLead?.() ? { fleetLeadUpdate: true } : {}),
          ...(host.canLookLead?.() ? { fleetLeadPicture: true } : {}),
          ...(this.#files ? { fileReview: true } : {}),
          ...(this.#fixtureTimeline && this.leadTimelineScope(session, this.#fixtureTimeline.source) ? { fleetLeadTimeline: true } : {}),
          desk: { name: host.name(), version: host.version() }, device: { id: session.device!.id, name: session.device!.name }, folders: this.folders() };
      case 'ping': return host.inUse?.() ? { inUse: true } : {};
      case 'folders.list': return this.folders();
      case 'files.list': case 'files.preview': {
        if (!this.#files) throw new ProtocolError('unsupported', 'File review is unavailable on this PC.');
        const folder = this.folder(request.folder);
        const device = session.device;
        if (!folder || !device) throw new ProtocolError('denied', 'Choose a current shared folder.');
        const { path, workspaceId } = folder;
        return this.#files.start(session, request, folder, fingerprint(Buffer.from(device.key, 'base64url')), () =>
          this.#config.enabled && session.authenticated && !session.socket.destroyed && this.#sessions.has(session)
          && this.#config.devices.includes(device) && this.folder(request.folder) === folder && !!this.browsable(folder)
          && folder.name === request.folderName && folder.workspaceId === workspaceId && folder.path === path);
      }
      case 'files.poll': case 'files.cancel':
        if (!this.#files) throw new ProtocolError('unsupported', 'File review is unavailable on this PC.');
        return this.#files.result(session, request);
      case 'settings.proposal.get': {
        const proposal = this.settings(session).proposal();
        return proposal ? { proposal } : {};
      }
      case 'settings.proposal.decide':
        try { await this.settings(session).answer(request.proposal, request.approve, request.confirmRisk === true, () => this.mayAnswerSettings(session)); }
        catch (error) { throw error instanceof SettingsRefusal ? new ProtocolError('denied', error.message) : error; }
        this.log({ event: request.approve ? 'approved' : 'rejected', device: session.device!.id });
        return {};
      case 'chats.follow': {
        const chats = this.chats().list();
        session.chats = JSON.stringify(chats);
        return { chats };
      }
      case 'chats.unfollow': session.chats = undefined; return {};
      case 'chats.get': return this.chats().get(request.chat);
      case 'chats.put': {
        const { chat, base, title, messages } = request;
        const saved = await this.chats().put({ chat, title, messages, ...(base === undefined ? {} : { base }) });
        this.chatsChanged();
        return saved;
      }
      case 'models.list': return this.models().list();
      case 'models.chat': return this.startModel(session, request);
      case 'models.stop': if (session.model?.run === request.run) this.stopModel(session); return {};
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
      case 'task.act': host.snapshot(request.task); await host.act(request.task, request.planRevision); return {};
      case 'step.decide':
        host.snapshot(request.task);
        await host.decide(request.task, request.step, request.approve, request.note ?? '', request.confirmRisk === true);
        this.log({ event: request.approve ? 'approved' : 'rejected', device: session.device!.id });
        return {};
      case 'task.stop': host.snapshot(request.task); host.stop(request.task); return {};
      case 'fleet.list': return host.fleetTasks();
      case 'fleet.startCappedText': case 'fleet.start': {
        if (!session.starts.take()) throw new ProtocolError('rate-limited', 'Too many new tasks. Wait a minute.');
        return host.startFleet({ goal: request.goal, title: request.title, model: request.model, provider: request.provider,
          ...(request.type === 'fleet.startCappedText' ? { spendCapUsd: request.spendCapUsd } : request.readPage ? { readPage: request.readPage } : {}) });
      }
      case 'fleet.startShared': {
        const grant = this.grant(session, request.folder, request.folderName);
        return host.startSharedFleet({ goal: request.goal, model: request.model, provider: request.provider, title: request.title,
          maxTurns: request.maxTurns, budgetHours: request.budgetHours, spendCapUsd: request.spendCapUsd }, grant);
      }
      case 'fleet.lead.projects':
        if (!host.leadProjects) throw new ProtocolError('unsupported', 'Update Orbit on the PC to start a goal from your phone.');
        return host.leadProjects(this.#config.folders.filter(folder => this.sharedForFleet(folder)));
      case 'fleet.lead.start': {
        if (!host.startLead) throw new ProtocolError('unsupported', 'Update Orbit on the PC to start a goal from your phone.');
        const grant = this.grant(session, request.folder, request.folderName);
        return host.startLead({ goal: request.goal, choice: request.choice, capUsd: request.capUsd, ...(request.clear === undefined ? {} : { clear: request.clear }), ...(request.picture ? { picture: request.picture } : {}) }, grant, path => this.leadFolder(path));
      }
      case 'fleet.lead.get':
        if (!host.leadRun) throw new ProtocolError('unsupported', 'Update Orbit on the PC to use the Fleet lead.');
        return host.leadRun(path => this.leadFolder(path), request.picks, this.mayApprove(session));
      case 'fleet.lead.review':
        if (!host.reviewLead) throw new ProtocolError('unsupported', 'Update Orbit on the PC to use the Fleet lead.');
        return host.reviewLead(request.run, path => this.leadFolder(path), () => this.mayApprove(session));
      case 'fleet.lead.act': {
        if (!host.actOnLead) throw new ProtocolError('unsupported', 'Update Orbit on the PC to use the Fleet lead.');
        const { id: _id, type: _type, ...input } = request;
        const { action } = input;
        await host.actOnLead(input, path => this.leadFolder(path), () => this.mayApprove(session));
        if (action === 'approve' || action === 'decline' || action === 'apply') this.log({ event: action !== 'decline' ? 'approved' : 'rejected', device: session.device!.id });
        return {};
      }
      case 'fleet.pulls.get': return { works: this.pulls().list(path => this.leadFolder(path)), ...(this.mayAllowPulls(session) ? { mayAllow: true } : {}) };
      case 'fleet.pulls.review': return this.pulls().review(request.work, path => this.leadFolder(path), () => this.mayAllowPulls(session));
      case 'fleet.pulls.allow':
        await this.pulls().allow(request.work, request.review, path => this.leadFolder(path), () => this.mayAllowPulls(session));
        this.log({ event: 'approved', device: session.device!.id });
        return {};
      case 'fleet.control': host.controlFleet(request.task, request.action); return {};
      case 'fleet.decide':
        if (!host.decideFleet) throw new ProtocolError('unsupported', 'Update Orbit on the PC to answer an agent.');
        host.decideFleet(request.task, request.approval, request.approve, request.confirmRisk === true);
        this.log({ event: request.approve ? 'approved' : 'rejected', device: session.device!.id });
        return {};
      case 'fleet.steer': host.steerFleet(request.task, request.text); return {};
      case 'fleet.answer': host.answerFleet(request.task, request.text, request.questionRevision); return {};
    }
  }

  private pulls() {
    const { pulls } = this.options.host;
    if (!pulls) throw new ProtocolError('unsupported', 'Update Orbit on the PC to see its pull requests.');
    return pulls;
  }

  private settings(session: Session) {
    const { settings } = this.options.host;
    if (!settings) throw new ProtocolError('unsupported', 'Update Orbit on the PC to answer settings changes.');
    if (!this.mayAnswerSettings(session)) throw new ProtocolError('denied', 'Allow answering settings changes on the Phone page on the PC.');
    return settings;
  }

  private reply(session: Session, id: number, result: unknown) {
    this.write(session, phoneJson({ type: 'reply', re: id, ok: true, result }));
  }

  private replyError(session: Session, id: number | undefined, error: unknown) {
    const known = error instanceof ProtocolError ? error
      : new ProtocolError('failed', 'Orbit could not complete this request.');
    this.write(session, phoneJson({ type: 'reply', re: id ?? null, ok: false, error: { code: known.code, message: known.message } }));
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
