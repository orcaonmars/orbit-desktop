import { expect, it, vi } from 'vitest';
import { decodeNativeTiming, DriveTimer } from '../src/main/drive/timing';
import { DriveSession } from '../src/main/drive/session';

it('keeps bounded native receipt data separate from proposal or screen strings', () => {
  expect(decodeNativeTiming({ executed: true })).toBeUndefined();
  expect(decodeNativeTiming({ executed: true, reviewMs: 312, actionMs: 7 })).toEqual({ reviewMs: 312, actionMs: 7 });
  for (const value of [{ executed: false }, { executed: true, reviewMs: -1, actionMs: 10 },
    { executed: true, reviewMs: 1, actionMs: 45000 }, { executed: true, reviewMs: '1', actionMs: 10 },
    { executed: true, reviewMs: 1, actionMs: 10, text: 'Demo' }, null]) {
    expect(() => decodeNativeTiming(value)).toThrow();
  }
});

it('records only elapsed phases, including an interrupted phase, with a deterministic clock', async () => {
  let now = 500;
  const elapsed = new DriveTimer(() => now);
  await elapsed.measure('observation', async () => { now += 25; });
  await expect(elapsed.measure('planning', async () => { now += 50; throw new Error('interrupted'); })).rejects.toThrow();
  elapsed.native({ reviewMs: 80, actionMs: 5 });
  now += 95;
  expect(elapsed.summary(1)).toEqual({
    stages: { observation: 25, planning: 50, display: 0, approval: 80, execution: 5, settle: 0 },
    total: 170, completed: 1,
  });
});

it('exposes only numbers for a locally completed session and does not replace them with task timings', async () => {
  const port = { read: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'calculator.exe', controls: [
    { id: 1, label: 'Plus', kind: 'button', focused: false, x: 0, y: 0, width: 12, height: 12 },
  ] }), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), close: vi.fn(),
  execute: vi.fn().mockResolvedValue({ reviewMs: 402, actionMs: 24 }) };
  const drive = new DriveSession(() => port, vi.fn().mockResolvedValue({ op: 'done' }));
  const model = { kind: 'ollama' as const, id: 'demo', name: 'Demo', model: 'fixture', url: '' };
  drive.enable(true);
  await drive.run({ mode: 'semantic', goal: 'Click Plus', vision: false }, undefined, vi.fn(), vi.fn());
  const receipt = drive.lastTiming();
  expect(receipt).toMatchObject({ completed: 1, stages: { approval: 402, execution: 24 } });
  expect(JSON.stringify(receipt)).not.toContain('Calculator');
  expect(JSON.stringify(receipt)).not.toContain('Plus');
  await drive.runForTask({ mode: 'dry', goal: 'Click Plus', vision: false }, model, vi.fn(), vi.fn());
  expect(drive.lastTiming()).toEqual(receipt);
});
