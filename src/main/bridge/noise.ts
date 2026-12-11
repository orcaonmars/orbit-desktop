import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from 'node:crypto';

/**
 * Noise_IK_25519_AESGCM_SHA256 (Noise Protocol Framework, revision 34), built only on Node's
 * built-in X25519, AES-256-GCM, SHA-256 and HMAC. The handshake state machine follows the
 * specification section by section and is checked against the published cacophony test vector
 * in test/bridge-noise.test.ts, so it stays byte-compatible with any other conforming Noise library.
 */
export const protocolName = 'Noise_IK_25519_AESGCM_SHA256';
const DHLEN = 32;
const HASHLEN = 32;
const TAGLEN = 16;
export const maxNoiseMessage = 65535;

export interface KeyPair { privateKey: Buffer; publicKey: Buffer }

const pkcs8Prefix = Buffer.from('302e020100300506032b656e04220420', 'hex');
const spkiPrefix = Buffer.from('302a300506032b656e032100', 'hex');

export function publicKeyFor(privateKey: Buffer): Buffer {
  if (privateKey.length !== DHLEN) throw new Error('An X25519 private key is 32 bytes.');
  const key = createPublicKey(createPrivateKey({ key: Buffer.concat([pkcs8Prefix, privateKey]), format: 'der', type: 'pkcs8' }));
  return key.export({ format: 'der', type: 'spki' }).subarray(spkiPrefix.length);
}

export function generateKeyPair(): KeyPair {
  const pair = generateKeyPairSync('x25519');
  const privateKey = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(pkcs8Prefix.length);
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(spkiPrefix.length);
  return { privateKey: Buffer.from(privateKey), publicKey: Buffer.from(publicKey) };
}

export function dh(privateKey: Buffer, publicKey: Buffer): Buffer {
  if (publicKey.length !== DHLEN) throw new Error('An X25519 public key is 32 bytes.');
  const secret = diffieHellman({
    privateKey: createPrivateKey({ key: Buffer.concat([pkcs8Prefix, privateKey]), format: 'der', type: 'pkcs8' }),
    publicKey: createPublicKey({ key: Buffer.concat([spkiPrefix, publicKey]), format: 'der', type: 'spki' }),
  });
  // A low-order peer key gives an all-zero secret; refuse it rather than continue with a known key.
  if (secret.every(byte => byte === 0)) throw new Error('The peer key is invalid.');
  return secret;
}

function sha256(...parts: Buffer[]) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
}
function hmac(key: Buffer, ...parts: Buffer[]) {
  const mac = createHmac('sha256', key);
  for (const part of parts) mac.update(part);
  return mac.digest();
}
/** HKDF as defined by Noise: two or three outputs of HASHLEN bytes. */
function hkdf(chainingKey: Buffer, input: Buffer, outputs: 2 | 3) {
  const temp = hmac(chainingKey, input);
  const first = hmac(temp, Buffer.from([1]));
  const second = hmac(temp, first, Buffer.from([2]));
  if (outputs === 2) return [first, second];
  return [first, second, hmac(temp, second, Buffer.from([3]))];
}

function nonceBytes(n: bigint) {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(n, 4);
  return nonce;
}

export class CipherState {
  #key: Buffer | undefined;
  #n = 0n;
  constructor(key?: Buffer) { this.#key = key; }
  hasKey() { return this.#key !== undefined; }
  get nonce() { return this.#n; }

  encryptWithAd(ad: Buffer, plaintext: Buffer): Buffer {
    if (!this.#key) return Buffer.from(plaintext);
    if (this.#n >= 0xffffffffffffffffn) throw new Error('The channel used all of its nonces.');
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonceBytes(this.#n), { authTagLength: TAGLEN });
    cipher.setAAD(ad);
    const out = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    this.#n++;
    return out;
  }

  decryptWithAd(ad: Buffer, ciphertext: Buffer): Buffer {
    if (!this.#key) return Buffer.from(ciphertext);
    if (ciphertext.length < TAGLEN) throw new Error('The message is damaged.');
    if (this.#n >= 0xffffffffffffffffn) throw new Error('The channel used all of its nonces.');
    const decipher = createDecipheriv('aes-256-gcm', this.#key, nonceBytes(this.#n), { authTagLength: TAGLEN });
    decipher.setAAD(ad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAGLEN));
    let out: Buffer;
    try { out = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - TAGLEN)), decipher.final()]); }
    catch { throw new Error('The message is damaged.'); }
    // The nonce only moves on after a successful decryption, as the specification requires.
    this.#n++;
    return out;
  }
}

class SymmetricState {
  ck: Buffer;
  h: Buffer;
  cipher = new CipherState();
  constructor(name: string) {
    const bytes = Buffer.from(name, 'ascii');
    this.h = bytes.length <= HASHLEN ? Buffer.concat([bytes, Buffer.alloc(HASHLEN - bytes.length)]) : sha256(bytes);
    this.ck = Buffer.from(this.h);
  }
  mixKey(input: Buffer) {
    const [ck, temp] = hkdf(this.ck, input, 2);
    this.ck = ck;
    this.cipher = new CipherState(temp.subarray(0, 32));
  }
  mixHash(data: Buffer) { this.h = sha256(this.h, data); }
  encryptAndHash(plaintext: Buffer) {
    const ciphertext = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }
  decryptAndHash(ciphertext: Buffer) {
    const plaintext = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }
  split(): [CipherState, CipherState] {
    const [first, second] = hkdf(this.ck, Buffer.alloc(0), 2);
    return [new CipherState(first.subarray(0, 32)), new CipherState(second.subarray(0, 32))];
  }
}

export interface Transport { send: CipherState; receive: CipherState; handshakeHash: Buffer; remoteStatic: Buffer }

/**
 * IK pattern:
 *   <- s
 *   ...
 *   -> e, es, s, ss
 *   <- e, ee, se
 */
export class HandshakeState {
  readonly #symmetric: SymmetricState;
  readonly #initiator: boolean;
  readonly #s: KeyPair;
  #e: KeyPair | undefined;
  #rs: Buffer | undefined;
  #re: Buffer | undefined;
  #step = 0;
  readonly #ephemeral: () => KeyPair;

  constructor(options: { initiator: boolean; prologue: Buffer; s: KeyPair; rs?: Buffer; ephemeral?: () => KeyPair }) {
    this.#initiator = options.initiator;
    this.#s = options.s;
    this.#rs = options.rs;
    this.#ephemeral = options.ephemeral ?? generateKeyPair;
    if (this.#initiator && (!this.#rs || this.#rs.length !== DHLEN)) throw new Error('The initiator needs the responder key.');
    this.#symmetric = new SymmetricState(protocolName);
    this.#symmetric.mixHash(options.prologue);
    // Pre-message: the responder's static key is known to both sides.
    this.#symmetric.mixHash(this.#initiator ? this.#rs! : this.#s.publicKey);
  }

  get remoteStatic() { return this.#rs; }
  /** The handshake hash so far; after the first message it is a unique binding to this exchange. */
  get hash() { return Buffer.from(this.#symmetric.h); }

  /** Initiator: build message one. */
  writeMessageOne(payload: Buffer) {
    if (!this.#initiator || this.#step !== 0) throw new Error('Unexpected handshake step.');
    const e = this.#e = this.#ephemeral();
    this.#symmetric.mixHash(e.publicKey);
    this.#symmetric.mixKey(dh(e.privateKey, this.#rs!));
    const encryptedStatic = this.#symmetric.encryptAndHash(this.#s.publicKey);
    this.#symmetric.mixKey(dh(this.#s.privateKey, this.#rs!));
    const body = this.#symmetric.encryptAndHash(payload);
    this.#step = 1;
    return checkSize(Buffer.concat([e.publicKey, encryptedStatic, body]));
  }

  /** Responder: read message one, learning the initiator's static key. */
  readMessageOne(message: Buffer) {
    if (this.#initiator || this.#step !== 0) throw new Error('Unexpected handshake step.');
    if (message.length < DHLEN + DHLEN + TAGLEN + TAGLEN || message.length > maxNoiseMessage) throw new Error('The handshake is damaged.');
    this.#re = message.subarray(0, DHLEN);
    this.#symmetric.mixHash(this.#re);
    this.#symmetric.mixKey(dh(this.#s.privateKey, this.#re));
    this.#rs = this.#symmetric.decryptAndHash(message.subarray(DHLEN, DHLEN * 2 + TAGLEN));
    this.#symmetric.mixKey(dh(this.#s.privateKey, this.#rs));
    const payload = this.#symmetric.decryptAndHash(message.subarray(DHLEN * 2 + TAGLEN));
    this.#step = 1;
    return payload;
  }

  /** Responder: build message two and finish. Returns the transport keys. */
  writeMessageTwo(payload: Buffer): { message: Buffer; transport: Transport } {
    if (this.#initiator || this.#step !== 1) throw new Error('Unexpected handshake step.');
    const e = this.#e = this.#ephemeral();
    this.#symmetric.mixHash(e.publicKey);
    this.#symmetric.mixKey(dh(e.privateKey, this.#re!));
    this.#symmetric.mixKey(dh(e.privateKey, this.#rs!));
    const body = this.#symmetric.encryptAndHash(payload);
    const message = checkSize(Buffer.concat([e.publicKey, body]));
    const [initiatorToResponder, responderToInitiator] = this.#symmetric.split();
    this.#step = 2;
    return { message, transport: { send: responderToInitiator, receive: initiatorToResponder, handshakeHash: this.hash, remoteStatic: this.#rs! } };
  }

  /** Initiator: read message two and finish. */
  readMessageTwo(message: Buffer): { payload: Buffer; transport: Transport } {
    if (!this.#initiator || this.#step !== 1) throw new Error('Unexpected handshake step.');
    if (message.length < DHLEN + TAGLEN || message.length > maxNoiseMessage) throw new Error('The handshake is damaged.');
    this.#re = message.subarray(0, DHLEN);
    this.#symmetric.mixHash(this.#re);
    this.#symmetric.mixKey(dh(this.#e!.privateKey, this.#re));
    this.#symmetric.mixKey(dh(this.#s.privateKey, this.#re));
    const payload = this.#symmetric.decryptAndHash(message.subarray(DHLEN));
    const [initiatorToResponder, responderToInitiator] = this.#symmetric.split();
    this.#step = 2;
    return { payload, transport: { send: initiatorToResponder, receive: responderToInitiator, handshakeHash: this.hash, remoteStatic: this.#rs! } };
  }
}

function checkSize(message: Buffer) {
  if (message.length > maxNoiseMessage) throw new Error('The handshake payload is too large.');
  return message;
}

export function randomToken(bytes: number) { return randomBytes(bytes); }
export { hmac as hmacSha256, sha256 };
