import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { confirmUploads } from '../src/main/attachment-turns';
import { uploadReview } from '../src/upload-sharing';
import { defaultData } from '../src/main/history-codec';
import { HttpStatusError, type streamChat } from '../src/main/provider';
import { respond } from '../src/main/index';
import { bookmark, canResume, budgetConnection, closingReply, continuationPrompt, continueReply, recovery } from '../src/main/reply-journal';
import { decodeHistory } from '../src/main/history-codec';
import { continuationLimit, stalledNudge } from '../src/main/continuity';
import { SaveError } from '../src/main/storage';
import { currentPlan, type Thread, type Connection, type Attachment, type Message } from '../src/shared';

vi.mock('electron', () => ({
  crashReporter: { start() {} },
  // Pagoda's own error handler closes the app. Here Vitest reports the error instead of the worker dying without it.
  app: { exit() {}, getPath: () => 'no-such-profile', isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

const connection: Connection = { id: 'demo', model: 'main', kind: 'custom', name: 'Test', url: 'http://localhost' };
const silent: typeof streamChat = async (_connection, _key, _messages, signal, _delta, _sys, _tools, _thinking, _uploads, wait) => {
  wait?.change(true);
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped'))));
};
function begin(stream: typeof streamChat, options?: Thread['options'], stallSeconds: 30 | 300 = 30, autoContinue = true, mode: Thread['mode'] = 'chat') {
  const thread: Thread = { id: 'test', title: 'Test', updated: 0, mode, options, messages: [{ id: 'm', role: 'user', text: 'Hello' }] };
  const data = defaultData();
  thread.connectionId = connection.id;
  data.connections = [connection];
  data.threads = [thread];
  data.continuity = { stallSeconds, autoContinue };
  const controller = new AbortController();
  const result = respond(thread, connection, undefined, () => {}, { data, controller, stream, save: async () => {}, prompt: async () => '' });
  return { result, controller, data, thread };
}

afterEach(() => vi.useRealTimers());

it('retries twice with a nudge, even while the wait indicator is active', async () => {
  vi.useFakeTimers();
  const mock = vi.fn(silent);
  const { result } = begin(mock);
  // Two silent stalls of 30 s, each followed by a wait of 30 s and then 60 s before the retry.
  await vi.advanceTimersByTimeAsync(200000);
  const thread = await result;
  expect(mock).toHaveBeenCalledTimes(3);
  expect(mock.mock.calls[1][2].at(-1)?.text).toBe(stalledNudge);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: expect.stringContaining('reopen') });
  expect(thread.resume).toMatchObject({ retries: 2, stalled: true });
  expect(thread.messages).toHaveLength(2);
});

it('still allows two retries at the five-minute stall setting', async () => {
  vi.useFakeTimers();
  const mock = vi.fn(silent);
  const { result } = begin(mock, undefined, 300);
  // Silent stalls of 5 minutes, with waits of 30 s and 60 s between attempts.
  await vi.advanceTimersByTimeAsync(1100000);
  expect((await result).messages.at(-1)?.status).toBe('error');
  expect(mock).toHaveBeenCalledTimes(3);
});

it('lets a reply that keeps arriving go on for longer than five minutes', async () => {
  vi.useFakeTimers();
  // Node keeps its own clock for this one, so it has to follow the test's clock.
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Too long', 'TimeoutError')), ms);
    return controller.signal;
  });
  onTestFinished(() => timeout.mockRestore());
  const { result } = begin(async (_connection, _key, _messages, signal, delta) => {
    for (let minute = 0; minute < 20; minute++) {
      await new Promise(resolve => setTimeout(resolve, 20_000));
      signal.throwIfAborted();
      delta('More. ');
      await new Promise(resolve => setTimeout(resolve, 20_000));
      delta('And more. ');
      await new Promise(resolve => setTimeout(resolve, 20_000));
      delta('Still. ');
    }
    return { content: 'x', calls: [], tokens: 4 };
  });
  await vi.advanceTimersByTimeAsync(20 * 60_000 + 5000);
  const last = (await result).messages.at(-1);
  expect(last).toMatchObject({ status: 'done' });
  expect(last?.text.match(/More\. /g)).toHaveLength(20);
});

it('does not retry after Stop', async () => {
  vi.useFakeTimers();
  const mock = vi.fn(silent);
  const { result, controller } = begin(mock);
  await vi.advanceTimersByTimeAsync(1200);
  controller.abort();
  expect((await result).messages.at(-1)?.status).toBe('cancelled');
  expect(mock).toHaveBeenCalledTimes(1);
});

it('retries a rate limit once with the selected fallback', async () => {
  const { result } = begin(async (model, _key, _messages, _signal, delta) => {
    if (model.model === 'main') throw new HttpStatusError('Busy', 429);
    delta('Ready');
    return { content: 'Ready', calls: [], tokens: 4 };
  }, { fallback: 'backup' });
  expect((await result).messages.at(-1)).toMatchObject({ text: 'Ready', model: 'backup', status: 'done' });
});

it.each(['STATUS: DONE', 'STATUS: CONTINUE', 'Example\nSTATUS: CONTINUE\nMore text'])(
  'keeps literal status lines in plain chat without another request: %s', async content => {
    const stream = vi.fn<typeof streamChat>(async (_model, _key, _messages, _signal, delta) => {
      delta(content);
      return { content, calls: [], tokens: 4 };
    });
    const thread = await begin(stream).result;
    expect(stream).toHaveBeenCalledTimes(1);
    expect(thread.messages.at(-1)).toMatchObject({ status: 'done', text: content });
    expect(thread.resume).toBeUndefined();
  },
);

it.each(['CONTINUE', 'DONE'])('checks a Plan at the automatic step limit before offering Start (%s)', async status => {
  let count = 0;
  const { result } = begin(async (_model, _key, _messages, _signal, delta) => {
    const step = ++count;
    const content = step + '. Check item ' + step + '.\nSTATUS: ' + (step > continuationLimit ? status : 'CONTINUE');
    delta(content);
    return { content, calls: [], tokens: 4 };
  }, undefined, 30, true, 'plan');
  const thread = await result;
  expect(count).toBe(1 + continuationLimit);
  const last = thread.messages.find(message => message.continuation === continuationLimit);
  expect(last?.status).toBe('done');
  if (status === 'CONTINUE') {
    expect(last?.pausedAtLimit).toBe(true);
    expect(thread.messages.at(-1)?.text).toContain('Send a message to continue.');
    expect(currentPlan(thread)).toBeUndefined();
  } else {
    expect(thread.messages.at(-1)).toBe(last);
    expect(last?.pausedAtLimit).toBeUndefined();
    expect(currentPlan(thread)).toContain('1. Check item 1.');
  }
});

it('labels Plan continuations separately from the text', async () => {
  let count = 0;
  const { result } = begin(async (_model, _key, _messages, _signal, delta) => {
    const content = ++count === 1 ? 'Hello\nSTATUS: CONTINUE' : 'Done';
    delta(content);
    return { content, calls: [], tokens: 4 };
  }, undefined, 30, true, 'plan');
  const thread = await result;
  expect(thread.messages[1].text).toBe('Hello');
  expect(thread.messages.at(-1)).toMatchObject({ text: 'Done', continuation: 1 });
});

it('continues a stalled partial in place, without duplicating a replayed prefix', async () => {
  vi.useFakeTimers();
  let count = 0;
  const { result } = begin(async (...args) => {
    if (++count === 1) {
      args[4]('A clear');
      return silent(...args);
    }
    expect(args[2].slice(-2)).toMatchObject([{ role: 'assistant', text: 'A clear' }, { role: 'user', text: continueReply }]);
    args[4]('A cle');
    args[4]('ar night');
    return { content: 'A clear night', calls: [], tokens: 3 };
  });
  await vi.advanceTimersByTimeAsync(65_000);
  const thread = await result;
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'done', text: 'A clear night', restarts: 1 });
  expect(thread.resume).toBeUndefined();
});

it('keeps the current list position in the continuation request only', async () => {
  vi.useFakeTimers();
  let prompt: string | undefined;
  const partial = '201. Spring showers refresh the earth.\n202. Bees buzz around bright';
  let count = 0;
  const { result } = begin(async (...args) => {
    if (++count === 1) {
      args[4](partial);
      return silent(...args);
    }
    prompt = args[2].at(-1)?.text;
    args[4](' flowers.\n203. The days are longer.');
    return { content: ' flowers.\n203. The days are longer.', calls: [], tokens: 8 };
  });
  await vi.advanceTimersByTimeAsync(65_000);
  const thread = await result;
  expect(thread.messages).toHaveLength(2);
  expect(prompt).toContain('all remaining items');
  expect(prompt).toContain('item 202');
  expect(prompt).toContain('203.');
  expect(prompt).not.toContain('Bees');
  expect(thread.messages.at(-1)?.text).toBe(partial + ' flowers.\n203. The days are longer.');
});

it('only hints at sequential numbered prose in the same list format', () => {
  expect(continuationPrompt('8) First\n\n9) Next')).toContain('10)');
  for (const partial of ['3. A heading', '3. A\n5. B', '3. A\n4) B', '1.0\n2.0', '```txt\n1. A\n2. B']) {
    expect(continuationPrompt(partial)).toBe(continueReply);
  }
});

it('resumes saved text after shutdown and ignores late provider chunks', async () => {
  vi.useFakeTimers();
  const { result, controller, data } = begin(async (...args) => {
    args[4]('Clouds');
    args[3].addEventListener('abort', () => args[4](' lost'));
    return silent(...args);
  }, { budgetMinutes: 2 });
  await vi.advanceTimersByTimeAsync(2200);
  controller.abort(closingReply);
  const saved = await result;
  expect(saved.resume?.messageId).toEqual(saved.messages.at(-1)?.id);
  const restored = decodeHistory(JSON.stringify(data)).data;
  const thread = restored.threads[0];
  const request = recovery(restored, thread, Date.now())!;
  expect(request).toBeDefined();
  const stream: typeof streamChat = async (_model, _key, history, _signal, delta) => {
    expect(history.at(-2)?.text).toBe('Clouds');
    delta(' cleared.');
    return { content: ' cleared.', calls: [], tokens: 3 };
  };
  const finished = await respond(thread, request.connection, undefined, () => {}, {
    data: restored, stream, save: async () => {}, prompt: async () => '', controller: new AbortController(),
  }, { resume: request.entry });
  expect(finished.messages).toHaveLength(2);
  expect(finished.messages.at(-1)).toMatchObject({ text: 'Clouds cleared.', id: saved.resume?.messageId, resumed: true });
  expect(finished.resume).toBeUndefined();
});

it('does not restart when disabled before the stall or during its delay', async () => {
  vi.useFakeTimers();
  const mock = vi.fn(silent);
  const off = begin(mock, undefined, 30, false);
  await vi.advanceTimersByTimeAsync(65_000);
  await off.result;
  // With the switch off a silent reply still ends, asking for the person, and nothing is kept for a restart.
  expect(off.thread.resume).toBeUndefined();
  expect(off.thread.messages.at(-1)).toMatchObject({ status: 'error', error: 'The model stopped responding. Try again.' });
  const pending = begin(mock);
  await vi.advanceTimersByTimeAsync(33_000);
  expect(pending.thread.resume?.retryAt).toBeGreaterThan(Date.now());
  pending.data.continuity = { autoContinue: false, stallSeconds: 30 };
  await vi.advanceTimersByTimeAsync(30_000);
  expect((await pending.result).resume).toBeUndefined();
  expect(pending.thread.messages.at(-1)?.status).toBe('cancelled');
  expect(mock).toHaveBeenCalledTimes(2);
});

it('a budget can expire in the retry delay without starting another request', async () => {
  vi.useFakeTimers();
  const stream = vi.fn(silent);
  const { result } = begin(stream, { budgetMinutes: 1 });
  await vi.advanceTimersByTimeAsync(65_000);
  const thread = await result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', budgetReached: true });
  expect(thread.resume).toBeUndefined();
  expect(stream).toHaveBeenCalledTimes(1);
});

it('Continue finishes a stopped reply in place, also with auto-continue off, and only with its own model', async () => {
  const data = defaultData();
  data.connections = [{ ...connection }];
  data.continuity = { autoContinue: false, stallSeconds: 30 };
  const thread: Thread = { id: 'stop', title: 'Stop', updated: 0, mode: 'chat', connectionId: connection.id, messages: [{ id: 'm', role: 'user', text: 'Hello' }] };
  data.threads = [thread];
  const controller = new AbortController();
  const base = { data, save: async () => {}, prompt: async () => '' };
  await respond(thread, connection, undefined, () => {}, { ...base, controller, stream: async (_model, _key, _turns, _signal, delta) => {
    delta('Low tide'); controller.abort(); throw new Error('stopped');
  } });
  const stopped = thread.messages.at(-1)!;
  expect(stopped).toMatchObject({ status: 'cancelled', text: 'Low tide' });
  expect(canResume(stopped)).toBe(true);
  const saved = budgetConnection(data, thread)!;
  expect(saved).toMatchObject(connection);
  await respond(thread, saved, undefined, () => {}, { ...base, controller: new AbortController(), stream: async (_model, _key, _turns, _signal, delta) => {
    delta(' is at six.'); return { content: ' is at six.', calls: [], tokens: 3 };
  } }, { resume: bookmark(thread, saved, stopped, 0, 0), asked: true });
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ id: stopped.id, status: 'done', text: 'Low tide is at six.' });
  expect(canResume(thread.messages.at(-1))).toBe(false);
  // A changed address must never receive the partial reply.
  Object.assign(stopped, { status: 'cancelled', budgetSource: '0'.repeat(64) });
  expect(budgetConnection(data, thread)).toBeUndefined();
});

it('a stop while waiting revokes the restart journal', async () => {
  vi.useFakeTimers();
  const stream = vi.fn(silent);
  const { result, thread, controller } = begin(stream);
  await vi.advanceTimersByTimeAsync(35_000);
  expect(thread.resume?.retryAt).toBeGreaterThan(Date.now());
  controller.abort();
  expect((await result).resume).toBeUndefined();
  expect(thread.messages.at(-1)?.status).toBe('cancelled');
  expect(stream).toHaveBeenCalledTimes(1);
});

it('drops late chunks and late results when the wall clock advances before timers run', async () => {
  vi.useFakeTimers();
  const { result, data } = begin(async (_model, _key, _turns, _signal, delta) => {
    delta('Saved');
    vi.setSystemTime(Date.now() + 60_001);
    delta(' too late');
    return { content: 'Saved too late', calls: [], tokens: 7 };
  }, { budgetMinutes: 1 });
  const thread = await result;
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', text: 'Saved', budgetReached: true });
  expect(thread.resume).toBeUndefined();
  expect(budgetConnection(data, thread)).toMatchObject(connection);
});

it('does not make a provider request if preparation or a previous approval consumed the budget', async () => {
  vi.useFakeTimers();
  for (const spent of [true, false]) {
    const thread: Thread = { id: 'late', title: 'Late', updated: 0, mode: 'chat', connectionId: connection.id,
      messages: [{ id: 'm', role: 'user', text: 'Hello' }], options: { budgetMinutes: 1 } };
    const stream = vi.fn(silent);
    const prompt = vi.fn(async () => { vi.setSystemTime(Date.now() + 60_001); return ''; });
    await respond(thread, connection, undefined, () => {}, {
      controller: new AbortController(), data: defaultData(), stream, save: async () => {}, prompt,
    }, { remainingDeadline: spent ? Date.now() : undefined });
    expect(prompt).toHaveBeenCalledTimes(spent ? 0 : 1);
    expect(stream).not.toHaveBeenCalled();
    expect(thread.messages).toHaveLength(2);
    expect(thread.messages.at(-1)).toMatchObject({ status: 'error', budgetReached: true, text: '' });
    expect(thread.resume).toBeUndefined();
  }
});

it('reports a failed history save as a save problem before dispatching a reply', async () => {
  const thread: Thread = { id: 'test', title: 'Test', updated: 0, mode: 'chat', messages: [{ id: 'm', role: 'user', text: 'Hello' }] };
  const failed = new SaveError({ code: 'EPERM' });
  const save = vi.fn(async () => {}).mockRejectedValueOnce(failed);
  const stream = vi.fn(silent);
  await respond(thread, connection, undefined, () => {}, {
    data: defaultData(), controller: new AbortController(), stream, save, prompt: async () => '',
  });
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: failed.message });
  expect(stream).not.toHaveBeenCalled();
});

it('does not use the fallback model after a late rate-limit response', async () => {
  vi.useFakeTimers();
  const stream = vi.fn(async () => {
    vi.setSystemTime(Date.now() + 61_000);
    throw new HttpStatusError('Busy', 429);
  });
  const { result } = begin(stream, { budgetMinutes: 1, fallback: 'backup' });
  expect((await result).messages.at(-1)).toMatchObject({ status: 'error', model: 'main', budgetReached: true });
  expect(stream).toHaveBeenCalledTimes(1);
});

it('does not dispatch an automatic recovery after continuity is switched off during prompt construction', async () => {
  vi.useFakeTimers();
  const pending = begin(silent);
  await vi.advanceTimersByTimeAsync(10);
  pending.controller.abort(closingReply);
  await pending.result;
  const restored = decodeHistory(JSON.stringify(pending.data)).data;
  const thread = restored.threads[0];
  const request = recovery(restored, thread, Date.now())!;
  const stream = vi.fn(silent);
  await respond(thread, request.connection, undefined, () => {}, {
    controller: new AbortController(), data: restored, stream, save: async () => {},
    prompt: async () => { restored.continuity = { autoContinue: false, stallSeconds: 30 }; return ''; },
  }, { resume: request.entry });
  expect(thread.resume).toBeUndefined();
  expect(thread.messages.at(-1)?.status).toBe('cancelled');
  expect(stream).not.toHaveBeenCalled();
});

it.each([false, true])('saves only the numbered image groups the answering model received (fallback: %s)', async fallback => {
  const file: Attachment = { id: 'a'.repeat(32), name: 'receipt.png', kind: 'image', mime: 'image/png', size: 12 };
  const review = uploadReview([file], connection)!;
  const user: Message = { id: 'photo-turn', role: 'user', status: 'done', text: 'Review',
    ...confirmUploads([file], connection, true, review.confirmation) };
  const thread: Thread = { id: 'review', title: 'Review', mode: 'chat', updated: 0, messages: [user],
    connectionId: connection.id, options: { fallback: 'backup' } };
  const data = { ...defaultData(), threads: [thread], connections: [connection] };
  const seen: Message[] = [];
  const stream: typeof streamChat = async (model, _key, messages, _signal, delta) => {
    seen.push(messages[0]);
    if (fallback && model.model === connection.model) throw new HttpStatusError('Busy', 429);
    delta('See photo 1.');
    return { content: 'See photo 1.', calls: [], tokens: 4 };
  };
  const finished = await respond(thread, connection, undefined, () => {}, {
    data, stream, controller: new AbortController(), save: async () => {}, prompt: async () => '',
  });
  expect(seen).toHaveLength(fallback ? 2 : 1);
  expect(seen[0].text).toContain('[Images in order: photo 1.]');
  const answer = finished.messages.at(-1)!;
  expect(answer).toMatchObject({ status: 'done', model: fallback ? 'backup' : 'main' });
  if (fallback) {
    expect(seen[1].attachments).toEqual([]);
    expect(seen[1].text).not.toContain('photo 1');
    expect(answer.photoSources).toBeUndefined();
  } else {
    expect(answer.photoSources?.groups).toEqual([{ turn: user.id, first: 1, ids: [file.id], receipt: user.uploadReceipt }]);
  }
});

it('hands a waiting message to a running task before its next step', async () => {
  const seen: string[][] = [];
  const call = (list: string) => ({ content: '', calls: [{ id: 'c' + seen.length, name: 'update_todos', arguments: JSON.stringify({ list }) }], tokens: 1 });
  const { result, thread } = begin((async (_connection, _key, messages) => {
    seen.push(messages.map(message => message.role + ': ' + message.text));
    if (seen.length === 1) { thread.queued = ['Only the summary, please.', 'Then stop.']; return call('- [ ] Read'); }
    if (seen.length === 2) return call('- [x] Read');
    return { content: 'Done.\nSTATUS: DONE', calls: [], tokens: 1 };
  }) as typeof streamChat, undefined, 30, true, 'act');
  await result;
  expect(seen[0].at(-1)).toBe('user: Hello');
  expect(seen[1].at(-1)).toBe('user: Only the summary, please.');
  expect(seen[2].at(-1)).toBe('user: Then stop.');
  expect(thread.queued).toBeUndefined();
  expect(thread.messages.filter(message => message.role === 'user').map(message => message.text)).toEqual(['Hello', 'Only the summary, please.', 'Then stop.']);
});

it('says that a task stopped between two steps, and never sends an empty reply to the model', async () => {
  const thread: Thread = { id: 'test', title: 'Test', updated: 0, mode: 'act', connectionId: 'demo', messages: [{ id: 'm', role: 'user', text: 'Hello' }] };
  const data = { ...defaultData(), connections: [connection], threads: [thread] };
  const controller = new AbortController();
  await respond(thread, connection, undefined, () => {}, { data, controller, prompt: async () => '',
    stream: async () => ({ content: '', calls: [{ id: 'c', name: 'update_todos', arguments: '{"list":"- [ ] Read"}' }], tokens: 1 }),
    save: async () => { if (thread.messages.at(-1)?.role === 'tool') controller.abort(); } });
  expect(thread.messages.at(-1)).toMatchObject({ role: 'assistant', text: '', status: 'cancelled' });
  expect(thread.messages.at(-2)?.role).toBe('tool');
});

it('leaves a message that failed to send waiting while a task runs', async () => {
  let turns = 0;
  const { result, thread } = begin((async () => ++turns === 1
    ? { content: '', calls: [{ id: 'c', name: 'update_todos', arguments: '{"list":"- [ ] Read"}' }], tokens: 1 } : { content: 'Done.\nSTATUS: DONE', calls: [], tokens: 1 }) as typeof streamChat, undefined, 30, true, 'act');
  Object.assign(thread, { queued: ['Not this'], queueHeld: 'Not this' });
  await result;
  expect(thread.queued).toEqual(['Not this']);
  expect(turns).toBe(2);
});
