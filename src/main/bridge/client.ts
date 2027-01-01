import { connect, type Socket } from 'node:net';
import { Assembler, frame, FrameReader, pieces } from './frames';
import { HandshakeState, hmacSha256, type KeyPair, type Transport } from './noise';
import { pairingProofInput, prologue, protocolVersion } from './protocol';
import { deviceId } from './server';

/**
 * The phone side of the protocol, in TypeScript. Tests drive the desk with it, and it is the
 * reference the Android client follows. It is not shipped in the desktop UI.
 */
export class DeskClient {
  #socket: Socket | undefined;
  #transport: Transport | undefined;
  #next = 1;
  readonly #waiting = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>();
  readonly events: Record<string, unknown>[] = [];
  #listeners = new Set<(event: Record<string, unknown>) => void>();
  welcome: Record<string, unknown> = {};

  constructor(private readonly options: { host: string; port: number; deskKey: Buffer; identity: KeyPair; device?: string;
    pair?: { id: string; code: string } }) {}

  async connect(): Promise<Record<string, unknown>> {
    const socket = this.#socket = connect({ host: this.options.host, port: this.options.port });
    socket.on('error', () => undefined);
    await new Promise<void>((done, fail) => { socket.once('connect', done); socket.once('error', fail); });
    const handshake = new HandshakeState({ initiator: true, prologue, s: this.options.identity, rs: this.options.deskKey });
    const pair = this.options.pair && { id: this.options.pair.id };
    socket.write(frame(handshake.writeMessageOne(Buffer.from(JSON.stringify({ v: protocolVersion, device: this.options.device ?? 'Test phone', ...(pair ? { pair } : {}) })))));
    const reader = new FrameReader();
    const assembler = new Assembler();
    const welcome = await new Promise<Record<string, unknown>>((done, fail) => {
      socket.once('close', () => fail(new Error('closed')));
      socket.on('data', chunk => {
        try {
          for (const message of reader.push(chunk)) {
            if (!this.#transport) {
              const result = handshake.readMessageTwo(message);
              const reply = JSON.parse(result.payload.toString('utf8'));
              if (reply.v !== protocolVersion || (!reply.error && reply.device !== deviceId(this.options.identity.publicKey))) {
                throw new Error('Unexpected handshake reply.');
              }
              if (reply.error) { done(reply); socket.end(); return; }
              this.#transport = result.transport;
              done(reply);
              continue;
            }
            const whole = assembler.push(this.#transport.receive.decryptWithAd(Buffer.alloc(0), message));
            if (whole) this.dispatch(JSON.parse(whole.toString('utf8')));
          }
        } catch (error) { fail(error as Error); socket.destroy(); }
      });
    });
    socket.on('close', () => { for (const waiter of this.#waiting.values()) waiter.fail(new Error('closed')); this.#waiting.clear(); });
    this.welcome = welcome;
    return welcome;
  }

  private dispatch(message: Record<string, unknown>) {
    if (message.type === 'reply') {
      const waiter = this.#waiting.get(message.re as number);
      this.#waiting.delete(message.re as number);
      if (!waiter) return;
      if (message.ok) waiter.done(message.result);
      else { const error = message.error as { code: string; message: string }; waiter.fail(Object.assign(new Error(error.message), { code: error.code })); }
      return;
    }
    this.events.push(message);
    for (const listener of this.#listeners) listener(message);
  }

  /** Sends raw bytes as one sealed application message (tests use it for malformed input). */
  sendRaw(data: Buffer) {
    for (const piece of pieces(data)) this.#socket!.write(frame(this.#transport!.send.encryptWithAd(Buffer.alloc(0), piece)));
  }

  /** Writes bytes straight onto the socket, outside the encryption (tests use it to tamper). */
  writeRaw(data: Buffer) { this.#socket!.write(data); }

  request<T = unknown>(type: string, fields: Record<string, unknown> = {}): Promise<T> {
    if (!this.#transport || this.closed) return Promise.reject(new Error('closed'));
    const id = this.#next++;
    // Only the authenticated transport can carry a proof. Reconnects and later requests never need one.
    const { pair, identity, deskKey } = this.options;
    if (pair && type === 'hello' && id === 1) {
      const proof = hmacSha256(Buffer.from(pair.code, 'utf8'), pairingProofInput(pair.id, identity.publicKey, deskKey));
      fields = { ...fields, pairingProof: proof.toString('base64url') };
    }
    const promise = new Promise<T>((done, fail) => this.#waiting.set(id, { done: done as (value: unknown) => void, fail }));
    this.sendRaw(Buffer.from(JSON.stringify({ id, type, ...fields }), 'utf8'));
    return promise;
  }

  waitFor(match: (event: Record<string, unknown>) => boolean, timeout = 3000) {
    const found = this.events.find(match);
    if (found) return Promise.resolve(found);
    return new Promise<Record<string, unknown>>((done, fail) => {
      const timer = setTimeout(() => { this.#listeners.delete(listener); fail(new Error('timed out')); }, timeout);
      const listener = (event: Record<string, unknown>) => { if (match(event)) { clearTimeout(timer); this.#listeners.delete(listener); done(event); } };
      this.#listeners.add(listener);
    });
  }

  get closed() { return !this.#socket || this.#socket.destroyed || this.#socket.readyState === 'closed'; }
  closedSoon(timeout = 2000) {
    if (this.closed) return Promise.resolve(true);
    return new Promise<boolean>(done => {
      const timer = setTimeout(() => done(false), timeout);
      this.#socket!.once('close', () => { clearTimeout(timer); done(true); });
    });
  }
  close() { this.#socket?.destroy(); }
}
