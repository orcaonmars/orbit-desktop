import { afterEach, expect, it, vi } from 'vitest';
import { consentPlan } from '../src/main/drive/consent';
import { driveLimits, plan, planSteps, type Action } from '../src/main/drive/planner';
import { DriveSession } from '../src/main/drive/session';
import { nativeText, setNativeLanguage } from '../src/main/native-text';
import { driveTool } from '../src/main/tools';
import { move_to_pause_press_esc_twice_to_stop_sessions as shown } from '../src/ui/locales/en';
import zh from '../src/ui/locales/zh-CN';
import type { Reading } from '../src/main/drive/screen';

const local = { id: 'fixture', kind: 'ollama' as const, name: 'Fixture', model: 'fixture', url: '' };
const hosted = { ...local, kind: 'openai' as const, keyMask: 'fixture key' };
const reading: Reading = { app: 'Calculator', exe: 'CalculatorApp.exe', controls: [
  { id: 1, kind: 'button', label: 'One', focused: false, x: 0, y: 0, width: 20, height: 20 },
] };
const click = { op: 'click' as const, id: 1 };
const atCap: Action[] = Array(50).fill({ ...click, control: 'One', kind: 'button' });
const planners = [
  { name: 'plan', ask: plan },
  { name: 'planSteps', ask: async (...args: Parameters<typeof plan>) => (await planSteps(...args).next()).value },
];

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); setNativeLanguage('en'); });

it('keeps the per-view and session limits visible in both languages and the task schema', () => {
  expect(driveLimits).toMatchObject({ sameView: 50, minutes: 30 });
  expect(shown).toContain('30 minutes, including pauses');
  expect(zh[shown]).toContain('30 分钟，含暂停时间');
  expect(driveTool.description).toContain('after 50 steps from the same view');
  expect(driveTool.description).toContain('30 minutes including pauses');
  for (const language of ['en', 'zh-CN']) {
    setNativeLanguage(language);
    for (const mode of ['drive', 'ask'] as const) {
      const lines = consentPlan({ mode, goal: 'Click One', vision: false, listen: true }, reading.app, 'fixture');
      expect(lines).toContain(language === 'en' ? 'Runs for at most 30 minutes, including pauses.'
        : '最多运行 30 分钟，含暂停时间。');
      expect(lines).toHaveLength(6);
    }
    expect(nativeText('Step {0}, {1} min left', '3', '9')).toBe(language === 'en'
      ? 'Step 3, 9 min left' : '第 3 步，剩余 9 分钟');
  }
});

it.each(planners.flatMap(p => ['Click One', 'Add one and one'].map(goal => ({ ...p, goal }))))(
  '$name allows fast and model-assisted plans after 50 accepted steps: $goal', async ({ ask, goal }) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{"content":"click 1"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    const key = vi.fn().mockResolvedValue('fixture key');
    const direct = goal === 'Click One';
    expect(await ask(hosted, key, goal, reading, atCap, new AbortController().signal)).toEqual(direct ? { op: 'done' } : click);
    expect(key).toHaveBeenCalledTimes(direct ? 0 : 1);
    expect(fetch).toHaveBeenCalledTimes(direct ? 0 : 1);
  });

it.each(planners)('$name still allows a plan at 49 accepted actions', async ({ ask }) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
    'data: {"choices":[{"delta":{"content":"click 1"}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }));
  const key = vi.fn();
  expect(await ask(local, key, 'Add one and one', reading, atCap.slice(1), new AbortController().signal)).toEqual(click);
  expect(fetch).toHaveBeenCalledOnce();
  expect(key).not.toHaveBeenCalled();
});

it('ends a live session waiting for consent at thirty minutes, including a noncooperative promise', async () => {
  vi.useFakeTimers();
  const port = { identify: vi.fn().mockResolvedValue(reading), close: vi.fn(), read: vi.fn(), execute: vi.fn(),
    pause: vi.fn(), resume: vi.fn(), point: vi.fn(), listening: vi.fn(), again: vi.fn() };
  const next = vi.fn();
  let allow!: (yes: boolean) => void;
  const session = new DriveSession(() => port, next, undefined, undefined, undefined, undefined, undefined, undefined,
    () => new Promise(resolve => { allow = resolve; }));
  session.enable(true);
  const pending = session.run({ mode: 'drive', goal: 'Click One', vision: false }, local, vi.fn(), vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(1_799_999);
    expect(session.busy).toBe(true);
    expect(port.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(session.busy).toBe(false);
    expect(await pending).toContain('30-minute limit');
    expect(session.available).toBe(true);
    allow(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(port.read).not.toHaveBeenCalled();
    expect(port.execute).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  } finally {
    session.stop();
    await pending;
  }
});
