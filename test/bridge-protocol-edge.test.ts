import { describe, expect, it } from 'vitest';
import { Assembler, FrameReader, frame, maxAssembled, maxPiece, pieces } from '../src/main/bridge/frames';
import { maxNoiseMessage } from '../src/main/bridge/noise';
import { decodeQr, encodeQr, pairingProofInput, parseRequest, ProtocolError, qrPrefix } from '../src/main/bridge/protocol';

const request = (value: unknown) => parseRequest(Buffer.from(JSON.stringify(value), 'utf8'));
function refused(value: unknown) {
  try { request(value); } catch (error) { return error instanceof ProtocolError ? error.code : 'other'; }
  return 'accepted';
}

describe('frame edges', () => {
  it('frames a message of exactly the largest size and refuses one byte more', () => {
    const framed = frame(Buffer.alloc(maxNoiseMessage, 7));
    expect(framed.readUInt16BE(0)).toBe(maxNoiseMessage);
    expect(() => frame(Buffer.alloc(maxNoiseMessage + 1))).toThrow(/too large/);
  });

  it('reads frames delivered one byte at a time and keeps the rest pending', () => {
    const reader = new FrameReader();
    const bytes = Buffer.concat([frame(Buffer.from('one')), frame(Buffer.from('été', 'utf8')), Buffer.from([0, 9, 1])]);
    const out: string[] = [];
    for (const byte of bytes) out.push(...reader.push(Buffer.from([byte])).map(item => item.toString('utf8')));
    expect(out).toEqual(['one', 'été']);
    expect(reader.pending).toBe(3);
  });

  it('refuses an empty frame even after good ones in the same chunk', () => {
    const reader = new FrameReader();
    expect(() => reader.push(Buffer.concat([frame(Buffer.from('ok')), Buffer.from([0, 0])]))).toThrow(/Empty frame/);
  });

  it('returns copies that later chunks cannot change', () => {
    const reader = new FrameReader();
    const chunk = frame(Buffer.from('abc'));
    const [first] = reader.push(chunk);
    chunk.fill(0);
    expect(first.toString()).toBe('abc');
  });

  it('splits an empty message into one final piece', () => {
    const [only, ...rest] = pieces(Buffer.alloc(0));
    expect(rest).toEqual([]);
    expect([...only]).toEqual([0]);
    expect(new Assembler().push(only)).toEqual(Buffer.alloc(0));
  });

  it('splits at exact piece boundaries without an empty trailing piece', () => {
    const message = Buffer.alloc(maxPiece * 2, 1);
    const parts = pieces(message);
    expect(parts.map(part => part[0])).toEqual([1, 0]);
    expect(parts.every(part => part.length === maxPiece + 1)).toBe(true);
    const assembler = new Assembler();
    expect(assembler.push(parts[0])).toBeUndefined();
    expect(assembler.push(parts[1])?.equals(message)).toBe(true);
  });

  it('refuses a message just over the assembled limit', () => {
    expect(() => pieces(Buffer.alloc(maxAssembled + 1))).toThrow(/too large/);
    expect(pieces(Buffer.alloc(maxAssembled)).at(-1)?.[0]).toBe(0);
  });

  it.each([[Buffer.alloc(0)], [Buffer.from([2, 1])], [Buffer.from([1])]])('refuses a damaged piece %#', piece => {
    expect(() => new Assembler().push(piece)).toThrow(/damaged/);
  });

  it('refuses more than 256 pieces for one message', () => {
    const assembler = new Assembler();
    for (let index = 0; index < 256; index++) assembler.push(Buffer.from([1, 0]));
    expect(() => assembler.push(Buffer.from([0, 0]))).toThrow(/damaged/);
  });

  it('starts fresh after a whole message', () => {
    const assembler = new Assembler();
    assembler.push(Buffer.from([1, 65]));
    expect(assembler.push(Buffer.from([0, 66]))?.toString()).toBe('AB');
    expect(assembler.push(Buffer.from([0, 67]))?.toString()).toBe('C');
  });
});

describe('request parsing edges', () => {
  it('refuses bytes that are not UTF-8 and JSON that is not an object', () => {
    expect(() => parseRequest(Buffer.from([0x7b, 0xff, 0x7d]))).toThrow(/not valid JSON/);
    expect(refused([1, 2])).toBe('bad-request');
    expect(refused('ping')).toBe('bad-request');
  });

  it.each([-1, 1.5, '1', Number.MAX_SAFE_INTEGER + 2])('refuses request id %s', id => {
    expect(refused({ id, type: 'ping' })).toBe('bad-request');
  });

  it('reports unknown request types as unsupported', () => {
    expect(refused({ id: 1, type: 'task.delete', task: 'a' })).toBe('unsupported');
    expect(refused({ id: 1 })).toBe('unsupported');
  });

  it('ignores unknown fields', () => {
    expect(request({ id: 0, type: 'ping', extra: { deep: true } })).toEqual({ id: 0, type: 'ping' });
  });

  it.each(['a b', 'a/b', '..', 'é', 'x'.repeat(129), ''])('refuses task id %j', task => {
    expect(refused({ id: 1, type: 'task.get', task })).toBe('bad-request');
  });

  it('accepts a 128 character id and a prompt at the length limit', () => {
    expect(request({ id: 1, type: 'task.get', task: 'a'.repeat(128) })).toMatchObject({ task: 'a'.repeat(128) });
    expect(refused({ id: 1, type: 'task.start', folder: 'f', prompt: 'p'.repeat(64_000) })).toBe('accepted');
    expect(refused({ id: 1, type: 'task.start', folder: 'f', prompt: 'p'.repeat(64_001) })).toBe('bad-request');
    expect(refused({ id: 1, type: 'task.send', task: 't', text: '   ' })).toBe('bad-request');
  });

  it('defaults the fleet provider and allows a blank title', () => {
    expect(request({ id: 2, type: 'fleet.start', goal: 'Fix tests', model: 'm' })).toEqual({ id: 2, type: 'fleet.start', goal: 'Fix tests', model: 'm', provider: 'any' });
    expect(request({ id: 2, type: 'fleet.start', goal: 'g', model: 'm', title: '' })).toMatchObject({ title: '' });
    expect(refused({ id: 2, type: 'fleet.start', goal: 'g', model: 'm', provider: 'p'.repeat(33) })).toBe('bad-request');
  });

  it('checks fleet actions, subscriptions and decisions', () => {
    expect(refused({ id: 1, type: 'fleet.control', task: 't', action: 'delete' })).toBe('bad-request');
    expect(refused({ id: 1, type: 'task.subscribe', task: 't', after: -1 })).toBe('bad-request');
    expect(request({ id: 1, type: 'task.subscribe', task: 't', after: 0 })).toMatchObject({ after: 0 });
    expect(refused({ id: 1, type: 'step.decide', task: 't', step: 's', approve: 'yes' })).toBe('bad-request');
    expect(refused({ id: 1, type: 'step.decide', task: 't', step: 's', approve: true, confirmRisk: 1 })).toBe('bad-request');
    expect(request({ id: 1, type: 'step.decide', task: 't', step: 's', approve: false, note: '' }))
      .toEqual({ id: 1, type: 'step.decide', task: 't', step: 's', approve: false, note: '' });
  });

  it('requires a numeric protocol in hello and limits the app name', () => {
    expect(refused({ id: 1, type: 'hello' })).toBe('bad-request');
    expect(request({ id: 1, type: 'hello', protocol: 1 })).toEqual({ id: 1, type: 'hello', protocol: 1 });
    expect(refused({ id: 1, type: 'hello', protocol: 1, app: 'a'.repeat(81) })).toBe('bad-request');
  });
});

describe('what a phone can send', () => {
  const capped = (spendCapUsd: unknown) => ({ id: 3, type: 'fleet.startCappedText', goal: 'Fix tests', model: 'm', spendCapUsd });
  it('takes a spending cap only as a number from US$0.01 to US$1000', () => {
    for (const cap of [0.01, 5, 1000]) expect(request(capped(cap))).toMatchObject({ spendCapUsd: cap });
    for (const cap of ['5', '1000', null, true, 0, 0.009, 1000.01, -1, [5], { usd: 5 }]) expect(refused(capped(cap)), JSON.stringify(cap)).toBe('bad-request');
    const shared = { id: 4, type: 'fleet.startShared', folder: 'f1', folderName: 'Project', goal: 'g', model: 'm' };
    expect(request({ ...shared, spendCapUsd: 2 })).toMatchObject({ spendCapUsd: 2 });
    for (const cap of ['2', 0, 5000]) expect(refused({ ...shared, spendCapUsd: cap })).toBe('bad-request');
    expect(refused({ id: 5, type: 'fleet.start', goal: 'g', model: 'm', spendCapUsd: 5 })).toBe('bad-request');
  });

  it('refuses text that is not UTF-8, and JSON that is not one object', () => {
    const title = (bytes: number[]) => Buffer.concat([Buffer.from('{"id":1,"type":"chats.put","chat":"g","title":"Garden'), Buffer.from(bytes), Buffer.from('","messages":[]}')]);
    expect(parseRequest(title([0xc3, 0xa9]))).toMatchObject({ title: 'Gardené' });
    expect(() => parseRequest(title([0xff]))).toThrow(ProtocolError);
    for (const raw of [Buffer.from([0x7b, 0xff, 0x7d]), Buffer.from('[1]'), Buffer.from('null'), Buffer.from('"hello"'), Buffer.from('{"id":1')]) {
      expect(() => parseRequest(raw)).toThrow(ProtocolError);
    }
  });

  it('refuses a chat with a broken message, a repeated id or one named __proto__', () => {
    const put = (messages: unknown) => ({ id: 6, type: 'chats.put', chat: 'garden', title: 'Garden', messages });
    const one = { id: 'u1', role: 'user', text: 'Hi' };
    expect(request(put([one]))).toMatchObject({ messages: [one] });
    for (const messages of [[null], [[one]], ['text'], [one, one], [{ ...one, id: '__proto__' }], [{ ...one, role: 'system' }], [{ ...one, stopped: false }], 'messages']) {
      expect(refused(put(messages)), JSON.stringify(messages)).toBe('bad-request');
    }
  });

  it('raises a cap only by a whole amount from 1 to 1,000,000,000 millionths', () => {
    const raise = (fields: object) => ({ id: 8, type: 'fleet.lead.act', run: 'r1', action: 'raise', task: 2, addMicros: 5, ...fields });
    expect(request(raise({}))).toMatchObject({ task: 2, raise: { addMicros: 5 } });
    expect(request(raise({ addMicros: 1_000_000_000, runCapMicros: 1_000_000_000 }))).toMatchObject({ raise: { addMicros: 1_000_000_000, runCapMicros: 1_000_000_000 } });
    for (const fields of [{ addMicros: 0 }, { addMicros: 1_000_000_001 }, { addMicros: 1.5 }, { addMicros: '5' }, { runCapMicros: 0 }, { runCapMicros: 1_000_000_001 },
      { task: 0 }, { task: 13 }, { note: 'more' }, { picks: true }, { model: 1 }, { revision: 'r' }]) expect(refused(raise(fields)), JSON.stringify(fields)).toBe('bad-request');
    // Other actions take no amounts.
    expect(refused({ id: 9, type: 'fleet.lead.act', run: 'r1', action: 'stop', addMicros: 5 })).toBe('bad-request');
    expect(refused({ id: 9, type: 'fleet.lead.act', run: 'r1', action: 'stop', picks: true })).toBe('bad-request');
    expect(request({ id: 9, type: 'fleet.lead.act', run: 'r1', action: 'approve', revision: 'v1', picks: true })).toMatchObject({ picks: true });
  });

  it('sends back a file line from 1 to 1,000,000', () => {
    const back = (line: unknown) => ({ id: 10, type: 'fleet.lead.act', run: 'r1', action: 'send-back', file: 'src/a.ts', line, note: 'Fix this' });
    for (const line of [1, 1_000_000]) expect(request(back(line))).toMatchObject({ line });
    for (const line of [0, 1_000_001, 2.5]) expect(refused(back(line)), String(line)).toBe('bad-request');
  });

  it('answers an approval only with true or false, and a risk only when it is confirmed in words', () => {
    for (const type of ['fleet.decide', 'step.decide']) {
      const ask = (fields: object) => ({ id: 11, type, task: 't1', ...(type === 'fleet.decide' ? { approval: 'a1' } : { step: 's1' }), approve: true, ...fields });
      expect(request(ask({}))).toMatchObject({ type, approve: true });
      expect(request(ask({}))).not.toHaveProperty('confirmRisk');
      expect(request(ask({ approve: false, confirmRisk: true }))).toMatchObject({ approve: false, confirmRisk: true });
      for (const fields of [{ approve: 'true' }, { approve: 1 }, { approve: null }, { confirmRisk: 'yes' }, { confirmRisk: 1 }, { confirmRisk: null }]) {
        expect(refused(ask(fields)), type + ' ' + JSON.stringify(fields)).toBe('bad-request');
      }
    }
    expect(refused({ id: 12, type: 'fleet.decide', task: 't1', approval: 'a1', approve: true, always: true })).toBe('bad-request');
  });

  it('starts work in a shared folder with a turn limit and time budget in range', () => {
    const shared = (fields: object) => ({ id: 13, type: 'fleet.startShared', folder: 'f1', folderName: 'Project', goal: 'g', model: 'm', ...fields });
    expect(request(shared({ maxTurns: 1, budgetHours: 0.25 }))).toMatchObject({ maxTurns: 1, budgetHours: 0.25 });
    for (const fields of [{ maxTurns: 0 }, { maxTurns: 1.5 }, { maxTurns: '3' }, { maxTurns: 1e6 }, { budgetHours: 0 }, { budgetHours: '1' }, { budgetHours: 1e6 }, { readPage: 'https://example.com' }]) {
      expect(refused(shared(fields)), JSON.stringify(fields)).toBe('bad-request');
    }
  });

  it('sends back only tasks 1 to 12', () => {
    const back = (task: unknown) => ({ id: 7, type: 'fleet.lead.act', run: 'r1', action: 'send-back', task, note: 'Again' });
    for (const task of [1, 12]) expect(request(back(task))).toMatchObject({ task });
    for (const task of [0, 13, 1.5, '1']) expect(refused(back(task)), String(task)).toBe('bad-request');
  });
});

describe('pairing code edges', () => {
  const offer = { name: '桌面 PC', key: Buffer.alloc(32, 9), pairing: 'p1', code: '123456', hosts: ['192.168.0.2', 'fe80::1'], port: 18813, expires: 99 };

  it('round-trips unicode names and finds the code inside surrounding text', () => {
    const encoded = encodeQr(offer);
    expect(encoded.startsWith(qrPrefix)).toBe(true);
    const decoded = decodeQr('scan: ' + encoded + '  ');
    expect(decoded).toEqual({ ...offer, key: offer.key });
    expect(decoded.key.equals(offer.key)).toBe(true);
  });

  it('refuses codes from other apps and damaged bodies', () => {
    expect(() => decodeQr('otherapp:1:abc')).toThrow(/not an Orbit Desk/);
    const body = (value: unknown) => qrPrefix + Buffer.from(JSON.stringify(value)).toString('base64url');
    expect(() => decodeQr(body({ v: 2, k: '', i: '', c: '', h: [], p: 1 }))).toThrow(/damaged/);
    expect(() => decodeQr(body({ v: 1, k: '', i: '', c: '', h: 'host', p: 1 }))).toThrow(/damaged/);
    const good = { v: 1, k: 'a', i: 'p', c: '1', h: [], p: 1 };
    expect(decodeQr(body(good))).toMatchObject({ pairing: 'p', code: '1', port: 1 });
    for (const [field, value] of [['k', 5], ['i', null], ['c', 123456], ['p', '18813'], ['h', undefined]] as const) {
      expect(() => decodeQr(body({ ...good, [field]: value })), field).toThrow(/damaged/);
    }
  });

  it('binds the proof to the pairing id and the order of the keys', () => {
    const a = Buffer.alloc(32, 1);
    const b = Buffer.alloc(32, 2);
    const input = pairingProofInput('pair', a, b);
    expect(input.subarray(0, 23).toString('utf8')).toBe('orbit-desk-pair-1\0pair\0');
    expect(input.length).toBe(23 + 64);
    expect(input.equals(pairingProofInput('pair', b, a))).toBe(false);
    expect(input.equals(pairingProofInput('pair2', a, b))).toBe(false);
  });
});
