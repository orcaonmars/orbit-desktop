import { afterEach, expect, it, vi } from 'vitest';
import { HttpStatusError } from '../src/main/provider';
import { DriveSession } from '../src/main/drive/session';
import { ScreenReader, type Reading } from '../src/main/drive/screen';
import { parseAction } from '../src/main/drive/planner';
import { nativeText, setNativeLanguage } from '../src/main/native-text';
import type { DriveView } from '../src/drive-types';

const local = { kind: 'ollama' as const, id: 'fixture', name: 'Fixture', model: 'fixture', url: '' };
const reading: Reading = { app: 'Calendar', exe: 'calendar.exe', controls: [
  { id: 1, kind: 'button', label: 'Next', x: 0, y: 0, width: 20, height: 20, focused: false },
] };
const hiddenDetail = 'Synthetic private service details and caption';
function live(next?: ConstructorParameters<typeof DriveSession>[1]) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(),
    execute: vi.fn(), read: vi.fn().mockResolvedValue(reading) };
  const views: DriveView[] = [];
  const session = new DriveSession(() => port, next, undefined, view => views.push(structuredClone(view)));
  session.enable(true);
  const run = (goal = 'Find the appointment') => session.run({ mode: 'drive', goal, vision: false }, local, vi.fn(), vi.fn());
  return { port, views, session, run };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setNativeLanguage('en'); });

it('shows a bounded service status without showing provider diagnostics, request or response text', async () => {
  const { port, views, run } = live(async () => { throw new HttpStatusError(hiddenDetail, 429, hiddenDetail); });
  const result = await run();
  expect(result).toBe('Drive stopped. The model’s service answered with error 429. Check the provider in Settings.');
  expect(views.at(-1)).toMatchObject({ state: 'stopped', message: result, proposalId: undefined });
  expect(JSON.stringify(views)).not.toContain(hiddenDetail);
  expect(port.execute).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
});

it('never reflects a malformed service status or an unknown diagnostic', async () => {
  for (const status of [0, 499.5, 123456789, NaN]) {
    const { run, views } = live(async () => { throw new HttpStatusError(hiddenDetail, status); });
    const result = await run();
    expect(result).toBe('Drive stopped. Check the window behind Pagoda and the model.');
    expect(JSON.stringify(views)).not.toContain(hiddenDetail);
  }
  const { run } = live(async () => { throw new Error(hiddenDetail); });
  expect(await run()).toBe('Drive stopped. Check the window behind Pagoda and the model.');
});

it('gives a generic refusal for a malformed model step without showing its text', async () => {
  const { port, views, run } = live(async () => parseAction(hiddenDetail));
  const result = await run();
  expect(result).toBe('Drive stopped. The model chose a step Drive can’t take here. Try a shorter request or another model.');
  expect(JSON.stringify(views)).not.toContain(hiddenDetail);
  expect(port.execute).not.toHaveBeenCalled();
});

it('reports the lost-window reason for an invalid native observation without echoing the observation', async () => {
  const { port, views, run } = live();
  port.read.mockImplementationOnce(async () => {
    new ScreenReader().identify({ app: reading.app, exe: reading.exe, title: hiddenDetail }, { only: [], never: [] });
  });
  const result = await run();
  expect(result).toBe('Drive stopped. The window changed, closed or can’t be read. Put it behind Pagoda and start again.');
  expect(JSON.stringify(views)).not.toContain(hiddenDetail);
  expect(port.execute).not.toHaveBeenCalled();
});

it('reports a changed foreground after one completed step without showing private window details', async () => {
  vi.useFakeTimers();
  const { port, views, run, session } = live();
  port.read.mockResolvedValueOnce(reading).mockResolvedValueOnce({ ...reading, exe: 'another.exe', controls: [
    { ...reading.controls[0], label: hiddenDetail, hidden: true },
  ] });
  const pending = run('Click Next and click Previous');
  await vi.advanceTimersByTimeAsync(300);
  const result = await pending;
  expect(result).toMatch(/^Drive stopped\. The window changed, closed or can’t be read\..*Done before that: Next/);
  expect(JSON.stringify(views)).not.toContain(hiddenDetail);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, false);
  expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'Next' }]);
});

it('translates each safe stop reason, not the raw service diagnostics', () => {
  setNativeLanguage('zh-CN');
  expect(nativeText('Drive stopped. The model’s service answered with error {0}. Check the provider in Settings.', '429')).toBe('Drive 已停止。模型服务返回错误 429。请在设置中检查该提供商。');
  expect(nativeText('Drive stopped. The model chose a step Drive can’t take here. Try a shorter request or another model.')).toBe('Drive 已停止。模型选择了 Drive 在这里无法执行的操作。请简化请求或换一个模型。');
  expect(nativeText('Drive stopped. The window changed, closed or can’t be read. Put it behind Pagoda and start again.')).toBe('Drive 已停止。窗口已更改、已关闭或无法读取。请将它放在 Pagoda 后面，然后重新开始。');
});
