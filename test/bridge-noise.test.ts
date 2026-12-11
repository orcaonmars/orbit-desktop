import { describe, expect, it } from 'vitest';
import vector from './fixtures/noise-ik-vector.json';
import { generateKeyPair, HandshakeState, publicKeyFor, type KeyPair } from '../src/main/bridge/noise';

const hex = (value: string) => Buffer.from(value, 'hex');
const pair = (value: string): KeyPair => ({ privateKey: hex(value), publicKey: publicKeyFor(hex(value)) });

describe('Noise IK', () => {
  it('matches the published Noise_IK_25519_AESGCM_SHA256 test vector byte for byte', () => {
    const initiator = new HandshakeState({ initiator: true, prologue: hex(vector.init_prologue), s: pair(vector.init_static),
      rs: hex(vector.init_remote_static), ephemeral: () => pair(vector.init_ephemeral) });
    const responder = new HandshakeState({ initiator: false, prologue: hex(vector.resp_prologue), s: pair(vector.resp_static),
      ephemeral: () => pair(vector.resp_ephemeral) });
    const [first, second, ...rest] = vector.messages;
    const one = initiator.writeMessageOne(hex(first.payload));
    expect(one.toString('hex')).toBe(first.ciphertext);
    expect(responder.readMessageOne(one).toString('hex')).toBe(first.payload);
    const reply = responder.writeMessageTwo(hex(second.payload));
    expect(reply.message.toString('hex')).toBe(second.ciphertext);
    const done = initiator.readMessageTwo(reply.message);
    expect(done.payload.toString('hex')).toBe(second.payload);
    expect(done.transport.handshakeHash.toString('hex')).toBe(vector.handshake_hash);
    expect(reply.transport.handshakeHash.toString('hex')).toBe(vector.handshake_hash);
    expect(reply.transport.remoteStatic.equals(publicKeyFor(hex(vector.init_static)))).toBe(true);
    rest.forEach((message, index) => {
      const [sender, receiver] = index % 2 === 0 ? [done.transport, reply.transport] : [reply.transport, done.transport];
      const sealed = sender.send.encryptWithAd(Buffer.alloc(0), hex(message.payload));
      expect(sealed.toString('hex')).toBe(message.ciphertext);
      expect(receiver.receive.decryptWithAd(Buffer.alloc(0), sealed).toString('hex')).toBe(message.payload);
    });
  });

  it('rejects a responder key that is not the one the phone expects', () => {
    const pc = generateKeyPair();
    const impostor = generateKeyPair();
    const phone = new HandshakeState({ initiator: true, prologue: Buffer.from('p'), s: generateKeyPair(), rs: pc.publicKey });
    const responder = new HandshakeState({ initiator: false, prologue: Buffer.from('p'), s: impostor });
    expect(() => responder.readMessageOne(phone.writeMessageOne(Buffer.from('hi')))).toThrow();
  });

  it('rejects a replayed or reordered transport message', () => {
    const pc = generateKeyPair();
    const phone = new HandshakeState({ initiator: true, prologue: Buffer.alloc(0), s: generateKeyPair(), rs: pc.publicKey });
    const desk = new HandshakeState({ initiator: false, prologue: Buffer.alloc(0), s: pc });
    desk.readMessageOne(phone.writeMessageOne(Buffer.alloc(0)));
    const reply = desk.writeMessageTwo(Buffer.alloc(0));
    const client = phone.readMessageTwo(reply.message).transport;
    const a = client.send.encryptWithAd(Buffer.alloc(0), Buffer.from('a'));
    const b = client.send.encryptWithAd(Buffer.alloc(0), Buffer.from('b'));
    expect(() => reply.transport.receive.decryptWithAd(Buffer.alloc(0), b)).toThrow();
    expect(reply.transport.receive.decryptWithAd(Buffer.alloc(0), a).toString()).toBe('a');
    expect(() => reply.transport.receive.decryptWithAd(Buffer.alloc(0), a)).toThrow();
  });

  it('rejects a low-order peer key', () => {
    const phone = new HandshakeState({ initiator: true, prologue: Buffer.alloc(0), s: generateKeyPair(), rs: Buffer.alloc(32) });
    expect(() => phone.writeMessageOne(Buffer.alloc(0))).toThrow();
  });
});
