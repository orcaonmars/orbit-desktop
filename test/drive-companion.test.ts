import { expect, it, vi } from 'vitest';
import { HttpStatusError } from '../src/main/provider';
import { RefusedStep } from '../src/main/drive/planner';
import { LostWindow } from '../src/main/drive/screen';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DrivePanel, DrivePill } from '../src/ui/drive-companion';
import { companionText, type DriveView } from '../src/drive-types';
import { fastAction } from '../src/main/drive/fast';
import { plan, type Action } from '../src/main/drive/planner';
import type { Reading } from '../src/main/drive/screen';
import { DriveSession, streamedStep, takeoverNote } from '../src/main/drive/session';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const control = (id: number, kind: string, label: string, extra = {}) =>
  ({ id, kind, label, focused: false, x: 0, y: 0, width: 10, height: 10, ...extra }) as Reading['controls'][number];
const explorer: Reading = { app: 'File Explorer', exe: 'explorer.exe', controls: [
  control(1, 'button', 'Back'), control(2, 'tree item', 'Downloads'), control(3, 'list item', 'Downloads'),
  control(4, 'tab', 'Home'), control(5, 'text field', 'Search', { focused: true }), control(6, 'button', 'button', { hidden: true }),
  control(7, 'document', 'Document'), control(8, 'link', 'Learn more'),
] };

it('turns a request that names one visible control into a step without asking a model', () => {
  expect(fastAction('Click Back', explorer, [])).toEqual({ op: 'click', id: 1 });
  expect(fastAction('go back', explorer, [])).toEqual({ op: 'click', id: 1 });
  expect(fastAction('open the Home tab', explorer, [])).toEqual({ op: 'click', id: 4 });
  expect(fastAction('click Learn more link.', explorer, [])).toEqual({ op: 'click', id: 8 });
  expect(fastAction('select Downloads folder', explorer, [])).toBeUndefined();
  expect(fastAction('type "budget 2026"', explorer, [])).toEqual({ op: 'type', id: 5, text: 'budget 2026' });
  expect(fastAction('scroll down', explorer, [])).toEqual({ op: 'scroll', id: 5, ticks: -3 });
  expect(fastAction('scroll up 9', { ...explorer, controls: explorer.controls.filter(item => item.id !== 5) }, []))
    .toEqual({ op: 'scroll', id: 7, ticks: 5 });
  expect(fastAction('click Back', explorer, [{ op: 'click', id: 1 }])).toEqual({ op: 'done' });
});

it('leaves anything unclear to the planner', () => {
  for (const goal of ['click Downloads', 'click button', 'click Search', 'click Forward', 'open Downloads and then Home',
    'type budget', 'press Return', 'scroll sideways'])
    expect(fastAction(goal, explorer, []), goal).toBeUndefined();
});

it('skips the provider for a fast command and still goes through the planner checks', async () => {
  const readKey = vi.fn();
  const none = { ...local, model: '' };
  expect(await plan(none, readKey, 'click Back', explorer, [], new AbortController().signal)).toEqual({ op: 'click', id: 1 });
  expect(readKey).not.toHaveBeenCalled();
  await expect(plan(none, readKey, 'click Forward', explorer, [], new AbortController().signal)).rejects.toThrow();
});

it('words the companion from the view and shows only allowed step text while the model writes', () => {
  const view: DriveView = { state: 'confirm', app: 'Chrome', preview: false, next: 'Downloads · click 2', steps: [], message: '' };
  expect(companionText(view)).toMatchObject({ title: 'Driving Chrome', heading: 'Press F8 to allow this step', working: true });
  expect(companionText({ ...view, state: 'finished', preview: true, message: 'Dry-run · x' }))
    .toMatchObject({ title: 'Previewing Chrome', next: 'Dry-run · x', hint: '', working: false });
  expect(streamedStep('click 4')).toBe('click 4');
  expect(streamedStep('type 12 "hello"\nmore')).toBe('Choosing the next step');
  expect(streamedStep('Sure! The user wants')).toBe('Choosing the next step');
});

it('tells the companion each stage of a run without screen text', async () => {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(), read: vi.fn().mockResolvedValue(explorer) };
  const next = vi.fn(async (_c: unknown, _k: unknown, _g: unknown, _r: unknown, completed: readonly Action[], _s: unknown,
    progress: (text: string) => void) => { progress('click'); progress('click 1'); return completed.length ? { op: 'done' } : { op: 'click', id: 1 }; });
  const views: DriveView[] = [];
  const session = new DriveSession(vi.fn(() => port), next as never, undefined, view => views.push(structuredClone(view)));
  expect(await session.runForTask({ mode: 'drive', goal: 'Click Back', vision: false }, local, vi.fn(), vi.fn()))
    .toBe('Finished in File Explorer after 1 step: Back · click 1.');
  expect(views.map(view => view.state)).toEqual(['reading', 'planning', 'planning', 'planning', 'running',
    'reading', 'planning', 'planning', 'planning', 'finished']);
  expect(views[3].next).toBe('Back · click 1');
  expect(views[4]).toMatchObject({ app: 'File Explorer', next: 'Back · click 1' });
  expect(views.at(-1)).toMatchObject({ steps: ['Back · click 1'], message: expect.stringContaining('Finished') });
  expect(JSON.stringify(views)).not.toContain('Learn more');
});

it('keeps pause and resume in different places, and shows the last three completed steps', () => {
  const view: DriveView = { state: 'planning', app: 'Calculator', preview: false, controlId: 4,
    next: '', steps: ['Oldest', 'Second', 'Third', 'Latest'], message: '' };
  const panel = (changes: Partial<DriveView>) => renderToStaticMarkup(createElement(DrivePanel, { view: { ...view, ...changes } }));
  const pill = (state: DriveView['state']) => renderToStaticMarkup(createElement(DrivePill, { view: { ...view, state } }));
  expect(pill('planning')).toMatch(/Orbit is using your PC.*>Pause<.*Stop.*Esc Esc/);
  // Every button keeps its place, and a click meant for Pause or Stop can't resume.
  expect(pill('paused')).toMatch(/Paused.*aria-disabled="true">Pause<.*Stop.*Esc Esc/);
  expect(pill('paused')).not.toMatch(/resume/i);
  expect(panel({})).not.toMatch(/>Pause<|Stop Drive/);
  const paused = panel({ state: 'paused' });
  expect(paused).toMatch(/Did you change anything\?.*<footer>.*>No, resume<.*>Yes, resume</);
  expect(paused).toMatch(/Second.*Third.*Latest/);
  expect(paused).not.toContain('Oldest');
  expect(panel({ preview: true })).toContain('Stop Drive');
  expect(panel({ state: 'finished' })).not.toContain('<button');
});

function pauseFixture(presented?: (id: number, signal: AbortSignal) => Promise<void>) {
  const views: DriveView[] = [];
  let notify!: (reason?: 'pause') => void;
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValue(explorer) };
  const next = vi.fn();
  const session = new DriveSession((_enabled, _signal, interrupt) => {
    notify = interrupt!;
    return port;
  }, next, undefined, view => views.push(view), presented, undefined, undefined, undefined, undefined, vi.fn().mockResolvedValue(true));
  session.enable(true);
  const request = { goal: 'Click Back', mode: 'drive', vision: false };
  const run = () => session.run(request, local, vi.fn(), vi.fn());
  return { session, run, next, port, views, movement: () => notify('pause'), id: () => views.at(-1)!.controlId! };
}

it('cancels an unfinished plan on manual pause and never treats resume as approval', async () => {
  const { session, run, next, port, views, movement, id } = pauseFixture();
  port.pause.mockImplementation(movement);
  next.mockImplementationOnce(async (_c, _k, _g, _r, _done, signal: AbortSignal, progress) => {
    const before = id();
    session.control('pause', before);
    expect(signal.aborted).toBe(true);
    progress('click 4');
    expect(views.at(-1)?.state).toBe('paused');
    session.control('resume', before);
    expect(port.resume).not.toHaveBeenCalled();
    return { op: 'click', id: 4 };
  }).mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValueOnce({ op: 'done' });
  const pending = run();
  await vi.waitFor(() => expect(views.at(-1)?.state).toBe('paused'));
  expect(session.busy).toBe(true);
  expect(port.pause).toHaveBeenCalledOnce();
  expect(port.execute).not.toHaveBeenCalled();
  const version = id();
  session.control('resume', version);
  session.control('resume', version);
  expect(await pending).toContain('Finished');
  expect(port.resume).toHaveBeenCalledOnce();
  expect(port.read).toHaveBeenCalledTimes(3);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, true);
  expect(views.at(-1)?.steps).toEqual(['Back · click 1']);
});

it.each([['resume', []], ['changed', [takeoverNote]]] as const)('after a takeover, "%s" reads again and tells the model only what the owner said', async (answer, notes) => {
  const { session, run, next, port, views, movement, id } = pauseFixture();
  next.mockImplementationOnce(async () => { movement(); return { op: 'click', id: 4 }; })
    .mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValueOnce({ op: 'done' });
  const pending = run();
  await vi.waitFor(() => expect(views.at(-1)?.state).toBe('paused'));
  session.control(answer, id());
  expect(await pending).toContain('Finished');
  expect(next.mock.calls.map(call => call[7])).toEqual([[], notes, notes]);
  expect(port.read).toHaveBeenCalledTimes(3);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, true);
});

it('stays paused when the mouse moves while it resumes, and reads again after the next Resume', async () => {
  const { session, run, next, port, views, movement, id } = pauseFixture();
  next.mockImplementationOnce(async () => { movement(); return { op: 'click', id: 4 }; })
    .mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValueOnce({ op: 'done' });
  port.resume.mockImplementationOnce(async () => { movement(); throw new Error(); });
  const pending = run();
  await vi.waitFor(() => expect(views.at(-1)?.state).toBe('paused'));
  const first = id();
  session.control('resume', first);
  await vi.waitFor(() => expect(id()).toBeGreaterThan(first + 1));
  expect(views.at(-1)?.state).toBe('paused');
  expect(port.read).toHaveBeenCalledOnce();
  session.control('resume', id());
  expect(await pending).toContain('Finished');
  expect(port.resume).toHaveBeenCalledTimes(2);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, true);
  // A resume that fails for any other reason still ends the session.
  const broken = pauseFixture();
  broken.next.mockImplementationOnce(async () => { broken.movement(); return { op: 'done' }; });
  broken.port.resume.mockRejectedValueOnce(new Error());
  const ended = broken.run();
  await vi.waitFor(() => expect(broken.views.at(-1)?.state).toBe('paused'));
  broken.session.control('resume', broken.id());
  await ended;
  expect(broken.views.at(-1)?.state).toBe('stopped');
});

it('mouse takeover cancels an active review and Stop ends the paused session without replaying it', async () => {
  const { session, run, next, port, views, movement, id } = pauseFixture();
  next.mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValueOnce({ op: 'click', id: 4 });
  port.execute.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => { movement(); throw new Error(); });
  const pending = run();
  await vi.waitFor(() => expect(views.at(-1)?.state).toBe('paused'), { timeout: 5000 });
  expect(views.at(-1)?.steps).toEqual(['Back · click 1']);
  const version = id();
  session.stop();
  session.control('resume', version);
  expect(await pending).toContain('Done before that: Back · click 1.');
  expect(port.resume).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
  expect(session.available).toBe(true);
});

it('shows action words and public control labels only, never typed text, hidden labels or extra lines', () => {
  expect(streamedStep('type 5 "draft text', explorer)).toBe('Search · type 5');
  expect(streamedStep('click 1', explorer)).toBe('Back · click 1');
  for (const text of ['click 6', 'click 151', 'click 1\nwait 100', 'click 1 extra', 'x'.repeat(129)])
    expect(streamedStep(text, explorer)).toBe('Choosing the next step');
});

it.each(['stream', 'confirm', 'pause'] as const)('Reject during %s cancels the step before dispatch', async when => {
  const { run, session, next, views, port, movement } = pauseFixture(async (_id, signal) =>
    new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error()), { once: true })));
  const reject = () => session.control('reject', views.at(-1)?.proposalId);
  next.mockImplementationOnce(async (_c, _k, _g, _r, _done, _signal, progress) => {
    progress('click');
    progress('click 1');
    if (when === 'pause') movement();
    if (when !== 'confirm') reject();
    return { op: 'click', id: 8 };
  });
  const pending = run();
  if (when === 'confirm') {
    await vi.waitFor(() => expect(views.at(-1)?.state).toBe('confirm'));
    reject();
  }
  expect(await pending).toBe('Step rejected. Drive stopped.');
  expect(port.close).toHaveBeenCalledOnce();
  expect(port.execute).not.toHaveBeenCalled();
  expect(views.at(-1)?.proposalId).toBeUndefined();
});

it('runs planned scrolls and waits, still offers Reject, and ignores a previous step’s rejection', async () => {
  const views: DriveView[] = [];
  const port = { close: vi.fn(), point: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValue(explorer) };
  const next = vi.fn().mockResolvedValueOnce({ op: 'scroll', id: 5, ticks: -2 })
    .mockResolvedValueOnce({ op: 'wait', ms: 200 }).mockResolvedValueOnce({ op: 'done' });
  let stale: number | undefined;
  const session = new DriveSession(() => port, next, undefined, view => {
    views.push(view);
    if (view.state === 'running') {
      if (stale) session.control('reject', stale);
      stale = view.proposalId;
    }
  }, undefined, undefined, undefined, undefined, undefined, vi.fn().mockResolvedValue(true));
  const result = await session.runForTask({ mode: 'drive', goal: 'Scroll down', vision: false }, local, vi.fn(), vi.fn());
  expect(result).toContain('Finished');
  expect(port.execute.mock.calls.map(([, ask]) => ask)).toEqual([false, false]);
  const approvals = views.filter(view => view.state === 'running');
  expect(approvals[1].proposalId).not.toBe(approvals[0].proposalId);
  expect(approvals[1].next).toBe('wait 200');
  const html = renderToStaticMarkup(createElement(DrivePanel, { view: approvals[1] }));
  expect(html).toContain('>Reject<');
});

it('keeps typed contents out of a preview and its companion history', async () => {
  const { session, next, views, port } = pauseFixture();
  next.mockResolvedValueOnce({ op: 'type', id: 5, text: 'draft text' });
  const result = await session.run({ goal: 'type "draft text"', mode: 'dry', vision: false }, local, vi.fn(), vi.fn());
  expect(result).toContain('Type in control 5');
  expect(JSON.stringify(views)).not.toContain('draft text');
  expect(port.execute).not.toHaveBeenCalled();
});

it('does not act when the corner cannot display the proposal', async () => {
  const { run, next, port } = pauseFixture(async () => { throw new Error(); });
  next.mockResolvedValue({ op: 'click', id: 1 });
  expect(await run()).toContain('Drive stopped');
  expect(port.execute).not.toHaveBeenCalled();
});

it('shows words the model wrote in full and types them only after F8', async () => {
  const { run, next, port, views } = pauseFixture();
  next.mockResolvedValueOnce({ op: 'type', id: 5, text: 'Other words' }).mockResolvedValueOnce({ op: 'done' });
  expect(await run()).toContain('Finished');
  expect(views.find(view => view.state === 'confirm')?.text).toBe('Other words');
  expect(views.filter(view => view.state !== 'confirm').some(view => 'text' in view)).toBe(false);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'type', id: 5, text: 'Other words' }, true);
});

it('turning off task access cancels a pending task review, not an unrelated direct request', async () => {
  const { session, run, next, port, views } = pauseFixture(async (_id, signal) =>
    new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error()), { once: true })));
  next.mockResolvedValueOnce({ op: 'click', id: 8 }).mockImplementationOnce(async () => {
    session.stopTask();
    return { op: 'done' };
  });
  const task = session.runForTask({ mode: 'drive', goal: 'Click Back', vision: false }, local, vi.fn(), vi.fn());
  await vi.waitFor(() => expect(views.at(-1)?.state).toBe('confirm'));
  session.stopTask();
  expect(await task).toContain('stopped');
  expect(port.execute).not.toHaveBeenCalled();
  expect(await run()).toContain('Finished');
});

it('does not let a stalled planner hold Stop or publish a late proposal', async () => {
  const { session, run, next, port, views } = pauseFixture();
  let finish!: () => void;
  next.mockImplementationOnce((_c, _k, _g, _r, _done, _signal, progress) =>
    new Promise(resolve => { finish = () => { progress('click 1'); resolve({ op: 'click', id: 1 }); }; }));
  const pending = run();
  await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
  session.stop();
  expect(await pending).toContain('stopped');
  expect(session.available).toBe(true);
  finish();
  await Promise.resolve();
  expect(views.at(-1)?.state).toBe('stopped');
  expect(port.execute).not.toHaveBeenCalled();
});

it('keeps the original deadline while waiting to resume', async () => {
  vi.useFakeTimers();
  try {
    const { session, run, next, port, views, movement } = pauseFixture();
    next.mockImplementationOnce(async () => { movement(); return { op: 'click', id: 1 }; });
    const pending = run();
    await vi.advanceTimersByTimeAsync(1);
    expect(views.at(-1)?.state).toBe('paused');
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(views.at(-1)?.state).toBe('paused');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toContain('stopped');
    expect(session.available).toBe(true);
    expect(port.resume).not.toHaveBeenCalled();
    expect(port.execute).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('says why it stopped, without what the service or the window said', async () => {
  for (const [error, reason] of [[new HttpStatusError('private reply', 429), 'answered with error 429'], [new RefusedStep('private step'), 'chose a step Drive can’t take'],
    [new LostWindow('private window'), 'The window changed'], [new Error('private detail'), 'Check the window behind Orbit']] as const) {
    const { run, next, port } = pauseFixture();
    next.mockRejectedValueOnce(error);
    const said = await run();
    expect(said).toContain(reason);
    expect(said).not.toContain('private');
    expect(port.execute).not.toHaveBeenCalled();
  }
});
