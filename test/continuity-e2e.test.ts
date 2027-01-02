import { afterEach, expect, it, vi } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import type { streamChat } from '../src/main/provider';
import { respond } from '../src/main/index';
import { stallRetries } from '../src/main/continuity';
import { continueReply } from '../src/main/reply-journal';
import { replyWatch, restartNote, type WatchLabel } from '../src/continuity-status';
import type { Connection, Thread } from '../src/shared';

vi.mock('electron', () => ({
  crashReporter: { start() {} },
  // Pagoda's own error handler closes the app. Here Vitest reports the error instead of the worker dying without it.
  app: { exit() {}, getPath: () => 'no-such-profile', isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

/**
 * Drives a full chat reply through `respond` in the main process with a fake provider stream,
 * and reads the status line the chat would show at each step, as the renderer does.
 */

const stallSeconds = 30;
const connection: Connection = { id: 'demo', model: 'main', kind: 'custom', name: 'Test', url: 'http://localhost' };

type Attempt = 'stall' | 'reply';

/** A provider that sends a little text and then goes silent, or answers in full, attempt by attempt. */
function provider(plan: Attempt[]) {
  return vi.fn<typeof streamChat>(async (_connection, _key, _messages, signal, delta) => {
    const next = plan.shift() ?? 'stall';
    if (next === 'reply') {
      delta('All set.');
      return { content: 'All set.', calls: [], tokens: 4 };
    }
    delta('Partial');
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped'))));
  });
}

function run(stream: typeof streamChat, autoContinue: boolean) {
  const thread: Thread = { id: 'e2e', title: 'Test', updated: 0, mode: 'chat', messages: [{ id: 'm', role: 'user', text: 'Hello' }] };
  const data = defaultData();
  data.continuity = { stallSeconds, autoContinue };
  const labels: WatchLabel[] = [];
  const sample = () => {
    const latest = thread.messages.at(-1);
    if (!latest || latest.role !== 'assistant') return;
    const label = replyWatch({ enabled: autoContinue, status: latest.status, restarts: latest.restarts, continuation: latest.continuation,
      pausedAtLimit: latest.pausedAtLimit, error: latest.error, retryInSeconds: latest.retryInSeconds, stallSeconds })?.label;
    if (label && labels.at(-1) !== label) labels.push(label);
  };
  const sampled: typeof streamChat = (...args) => { sample(); return stream(...args); };
  const result = respond(thread, connection, undefined, sample,
    { data, controller: new AbortController(), stream: sampled, save: async () => sample(), prompt: async () => '' });
  return { thread, result, labels, sample };
}

afterEach(() => vi.useRealTimers());

it('restarts a silent reply once, then finishes: Watching, Restarted, Done', async () => {
  vi.useFakeTimers();
  const stream = provider(['stall', 'reply']);
  const { thread, result, labels, sample } = run(stream, true);
  // The first attempt goes silent: nothing happens before the limit.
  await vi.advanceTimersByTimeAsync((stallSeconds - 1) * 1000);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(labels).toEqual(['Watching']);
  // Past the limit the attempt is aborted and the same reply waits for its first retry, keeping its text.
  await vi.advanceTimersByTimeAsync(3000);
  sample();
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'streaming', text: 'Partial', restarts: 1 });
  expect(thread.messages.at(-1)?.error).toBeUndefined();
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  expect(stream).toHaveBeenCalledTimes(2);
  // The retry asks the model to continue the unfinished answer in place.
  expect(stream.mock.calls[1][2].at(-1)?.text).toBe(continueReply);
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'done', restarts: 1 });
  expect(thread.messages.at(-1)?.text).toContain('All set.');
  sample();
  expect(labels).toEqual(['Watching', 'Restarted', 'Done']);
});

it('restarts at most twice, then asks for the person: Watching, Restarted, Needs you', async () => {
  vi.useFakeTimers();
  const stream = provider(['stall', 'stall', 'stall', 'reply']);
  const { thread, result, labels, sample } = run(stream, true);
  // Three silent attempts of 30 s, with waits of 30 s and 60 s between them.
  await vi.advanceTimersByTimeAsync(200_000);
  await result;
  sample();
  expect(stream).toHaveBeenCalledTimes(stallRetries + 1);
  // Every retry continues the same reply instead of leaving an error bubble behind.
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.some(message => message.error === restartNote(stallSeconds))).toBe(false);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: 'The model stopped responding. Try again.', restarts: stallRetries });
  expect(labels).toEqual(['Watching', 'Restarted', 'Needs you']);
});

it('does not restart a silent reply when the switch is off: Off, Needs you', async () => {
  vi.useFakeTimers();
  const stream = provider(['stall', 'reply']);
  const { thread, result, labels, sample } = run(stream, false);
  await vi.advanceTimersByTimeAsync(200_000);
  await result;
  sample();
  expect(stream).toHaveBeenCalledTimes(1);
  expect(thread.messages.some(message => message.error === restartNote(stallSeconds))).toBe(false);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: 'The model stopped responding. Try again.' });
  expect(thread.messages.at(-1)?.restarts).toBeUndefined();
  expect(labels).toEqual(['Off', 'Needs you']);
});
