import { expect, it, vi } from 'vitest';
import { DriveSession } from '../src/main/drive/session';

const local = { kind: 'ollama' as const, id: 'demo', name: 'Demo', model: 'fixture', url: '' };
const request = { mode: 'guide', goal: 'Click plus', vision: false, speakGuide: true };

it('opts into native narration only in read-only Guide and keeps silent directions if no voice is installed', async () => {
  const port = { read: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'calculator.exe', controls: [
    { kind: 'button', label: 'Plus', id: 1, x: 10, y: 10, width: 32, height: 32, focused: false },
  ] }), close: vi.fn(), point: vi.fn().mockResolvedValue(false), execute: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn() };
  const open = vi.fn(() => port);
  const plan = vi.fn();
  const spoken = vi.fn();
  const drive = new DriveSession(open, plan, undefined, view => {
    if (view.state === 'guiding') { spoken(view.next); drive.stop(); }
  });
  drive.enable(true);
  await expect(drive.run({ ...request, mode: 'drive' }, local, vi.fn(), vi.fn())).rejects.toThrow();
  await expect(drive.runForTask(request, local, vi.fn(), vi.fn())).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(await drive.run(request, local, vi.fn(), vi.fn())).toContain('dismissed');
  expect(open).toHaveBeenCalledExactlyOnceWith(true, expect.any(AbortSignal), expect.any(Function), 'any', 'guide-voice', expect.any(Function));
  expect(spoken).toHaveBeenCalledWith('No Windows voice available. Follow the marks.');
  expect(port.execute).not.toHaveBeenCalled();
  expect(plan).not.toHaveBeenCalled();
});
