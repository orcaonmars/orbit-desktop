import { deviceId } from '../src/main/bridge/server';
import { PhoneStream, phoneJson } from '../src/main/bridge/privacy';
import { describe, expect, it } from 'vitest';
import { Assembler, frame, FrameReader, maxPiece, pieces } from '../src/main/bridge/frames';
import { parseBridgeConfig, qrPath } from '../src/main/bridge/store';
import { decodeQr, encodeQr, parseRequest } from '../src/main/bridge/protocol';
import { Bucket } from '../src/main/bridge/policy';

describe('framing', () => {
  it('refuses text from a socket without changing a partial frame', () => {
    const reader = new FrameReader();
    const bytes = frame(Buffer.from([0xff, 0x00]));
    expect(reader.push(bytes.subarray(0, 1))).toEqual([]);
    expect(() => reader.push('text')).toThrow(/binary/);
    expect(reader.pending).toBe(1);
    expect(reader.push(bytes.subarray(1))).toEqual([Buffer.from([0xff, 0x00])]);
  });

  it('reads frames split across socket chunks', () => {
    const reader = new FrameReader();
    const bytes = Buffer.concat([frame(Buffer.from('one')), frame(Buffer.from('second'))]);
    expect(reader.push(bytes.subarray(0, 4))).toEqual([]);
    expect(reader.push(bytes.subarray(4)).map(item => item.toString())).toEqual(['one', 'second']);
    expect(() => reader.push(Buffer.from([0, 0]))).toThrow();
  });

  it('splits and joins large messages and refuses oversized ones', () => {
    const message = Buffer.alloc(maxPiece * 2 + 10, 7);
    const parts = pieces(message);
    expect(parts.map(part => part[0])).toEqual([1, 1, 0]);
    const assembler = new Assembler();
    expect(assembler.push(parts[0]!)).toBeUndefined();
    expect(assembler.push(parts[1]!)).toBeUndefined();
    expect(assembler.push(parts[2]!)!.equals(message)).toBe(true);
    expect(pieces(Buffer.alloc(0))).toHaveLength(1);
    expect(() => pieces(Buffer.alloc(5 * 1024 * 1024))).toThrow();
    const greedy = new Assembler();
    expect(() => { for (let index = 0; index < 100; index++) greedy.push(Buffer.concat([Buffer.from([1]), Buffer.alloc(maxPiece)])); }).toThrow('too large');
  });
});

describe('saved settings and codes', () => {
  it('drops malformed saved phones and folders', () => {
    const valid = Buffer.alloc(32, 1);
    const device = { id: deviceId(valid), key: valid.toString('base64url'), name: 'Phone' };
    const config = parseBridgeConfig(JSON.stringify({ enabled: true, port: 80, tailnet: 'yes',
      folders: [{ id: 'a', name: 'A', path: process.platform === 'win32' ? 'C:\\a' : '/a' }, { id: 'b', path: 'relative' }, { id: '../x', path: '/x' }],
      devices: [device, device, { ...device, id: 'wrong' }, { id: 'd', key: 'A'.repeat(43), name: 'Pixel' }, { id: 'e', key: 'short' }] }));
    expect(config).toMatchObject({ enabled: true, port: 18813, tailnet: false });
    expect(config.folders.map(folder => folder.id)).toEqual(['a']);
    expect(config.devices.map(device => device.id)).toEqual([device.id]);
    expect(parseBridgeConfig('not json').enabled).toBe(false);
  });

  it('keeps credentials out of snapshots and split stream events', () => {
    const secret = ['sk', 'demo'.repeat(12)].join('-');
    const phone = new PhoneStream();
    expect(phone.push(secret.slice(0, 5)) + phone.push(secret.slice(5), true)).toBe('[hidden]');
    const view = JSON.parse(phoneJson({ steps: [{ title: 'Authorization: Bearer ' + secret }] }).toString());
    expect(view.steps[0].title).toBe('Authorization: Bearer [hidden]');
    expect(() => new Assembler().push(Buffer.of(1))).toThrow();
  });

  it('keeps the credential label until a long value ends across arbitrary chunk boundaries', () => {
    for (const prefix of ['Bearer ', 'password = ', 'access_token: ', '"apiKey": "', 'auth-token\n=\t']) {
      const text = 'start ' + prefix + 'x'.repeat(256) + ' end';
      const stream = new PhoneStream();
      const visible = [...text].map(char => stream.push(char)).join('') + stream.push('', true);
      expect(visible).toBe('start ' + prefix + '[hidden] end');
    }
    const stream = new PhoneStream();
    expect(stream.push('before ' + 'a'.repeat(9000)) + stream.push('after-token done', true)).toBe('before [hidden] done');
  });

  it('round-trips the pairing code and draws it as a QR path', () => {
    const qr = encodeQr({ name: 'PC', key: Buffer.alloc(32, 1), pairing: 'id', code: 'code', hosts: ['192.168.1.2'], port: 18813, expires: 5 });
    expect(decodeQr('scan: ' + qr)).toMatchObject({ name: 'PC', pairing: 'id', code: 'code', hosts: ['192.168.1.2'], port: 18813 });
    const drawn = qrPath(qr);
    expect(drawn.size).toBeGreaterThanOrEqual(21);
    expect(drawn.path).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(() => decodeQr('orbit-chat:v1:abc')).toThrow();
  });

  it('parses requests strictly', () => {
    const parse = (value: unknown) => parseRequest(Buffer.from(JSON.stringify(value)));
    expect(parse({ id: 1, type: 'step.decide', task: 't', step: 's', approve: false, extra: 1 })).toEqual({ id: 1, type: 'step.decide', task: 't', step: 's', approve: false });
    expect(() => parse({ id: -1, type: 'ping' })).toThrow();
    expect(() => parse({ id: 1, type: 'step.decide', task: 't', step: 's', approve: 'yes' })).toThrow();
    expect(() => parse({ id: 1, type: 'task.send', task: 't', text: 'x'.repeat(64_001) })).toThrow();
    expect(() => parseRequest(Buffer.from([0xff, 0xfe]))).toThrow();
  });

  it('refills a token bucket over time', () => {
    let time = 0;
    const bucket = new Bucket(2, 1, () => time);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    time += 1000;
    expect(bucket.take()).toBe(true);
  });
});
