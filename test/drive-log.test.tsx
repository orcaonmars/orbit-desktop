import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { DriveAction, DriveShot } from '../src/drive-types';
import { decodeHistory } from '../src/main/history-codec';
import { actionOf, DriveLog, DriveRecords, savedActions, shotOf } from '../src/main/drive/log';
import type { Reading } from '../src/main/drive/screen';
import { DriveSession } from '../src/main/drive/session';
import DriveRow, { actionTitle, driveSummary, StepViewer } from '../src/ui/drive-row';

const control = (id: number, label: string, x = 100, y = 200) => ({ id, kind: 'button', label, x, y, width: 40, height: 20, focused: false }) as Reading['controls'][number];
const reading: Reading = { app: 'Excel', exe: 'EXCEL.EXE', controls: [control(1, 'Sort'), control(2, 'Next', 460, 380)] };
const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };

it('names the control and never what was typed', () => {
  const typed = actionOf({ op: 'type', id: 1, text: 'my words' }, reading);
  expect(typed).toEqual({ op: 'type', target: 'Sort' });
  expect(actionTitle(typed)).toBe('Typed in “Sort”');
  expect(actionTitle(actionOf({ op: 'press', id: 1, key: 'Enter' }, reading))).toBe('Pressed Enter');
  expect(actionTitle(actionOf({ op: 'scroll', id: 1, ticks: -3 }, reading))).toBe('Scrolled down');
  expect(actionTitle(actionOf({ op: 'wait', ms: 1500 }, reading))).toBe('Waited 1.5 s');
  expect(actionTitle(actionOf({ op: 'view', name: 'zoom-in' }, reading))).toBe('Zoomed in');
});

it('counts the actions and lists what failed first, with its own number', () => {
  const actions: DriveAction[] = [{ op: 'click', target: 'Data' }, { op: 'click', target: 'Sort' }, { op: 'click', target: 'OK', failed: true }];
  expect(driveSummary(actions)).toBe('Used your PC · 3 actions · 1 failed');
  expect(driveSummary(actions.slice(0, 1))).toBe('Used your PC · 1 action');
  const html = renderToStaticMarkup(<DriveRow actions={actions} open/>);
  expect([...html.matchAll(/<li value="(\d)"/g)].map(match => match[1])).toEqual(['3', '1', '2']);
});

it('says how the session ended once, without the steps the model reads', () => {
  const show = (output: string) => /<p>(.*?)<\/p>/.exec(renderToStaticMarkup(<DriveRow actions={[{ op: 'click', target: 'Sort' }]} output={output}/>))![1];
  expect(show('Finished in Excel after 1 step: Sort · click 1.')).toBe('Finished in Excel after 1 step.');
  expect(show('Drive stopped. Check the window. Done before that: Sort · click 1.')).toBe('Drive stopped. Check the window.');
  expect(show('Step rejected. Drive stopped.')).toBe('Step rejected. Drive stopped.');
});

it('places a step inside its window, wherever the window is', () => {
  expect(shotOf(reading, 2)).toEqual({ width: 400, height: 200, boxes: [[0, 0, 40, 20], [360, 180, 40, 20]], point: { x: 380, y: 190 } });
  const seen = { ...reading, view: { x: 90, y: 190, width: 500, height: 300, pictureWidth: 250, pictureHeight: 150 } };
  expect(shotOf(seen, 1, Buffer.from('png'))).toMatchObject({ width: 500, height: 300, point: { x: 30, y: 20 }, picture: 'data:image/png;base64,cG5n' });
  expect(shotOf({ ...reading, controls: [] })).toBeUndefined();
});

it('keeps one box height for every step and puts the ring where the control is', () => {
  const shots: DriveShot[] = [{ width: 100, height: 50, boxes: [], point: { x: 50, y: 25 } }, { width: 100, height: 100, boxes: [], point: { x: 0, y: 0 } }, { width: 100, height: 200, boxes: [] }];
  const actions: DriveAction[] = shots.map(() => ({ op: 'click', target: 'Sort' }));
  const show = (at: number) => renderToStaticMarkup(<StepViewer actions={actions} shots={shots} at={at} move={vi.fn()}/>);
  for (const at of [0, 1, 2]) expect(show(at)).toContain('aspect-ratio:0.5"');
  expect(show(0)).toContain('left:50%;top:50%');
  expect(show(1)).toContain('left:0%;top:25%');
  expect(show(2)).not.toContain('drive-viewer-ring');
  expect(show(1)).toContain('Step 2 of 3');
});

it('limits the pictures it keeps, and forgets old sessions', () => {
  const log = new DriveLog(), picture = Buffer.alloc(10_000_000);
  for (let index = 0; index < 3; index++) log.add({ op: 'click', id: 1 }, reading, picture, false);
  expect(log.shots.map(shot => Boolean(shot?.picture))).toEqual([true, true, false]);
  const records = new DriveRecords(2);
  for (const id of ['a', 'b', 'c']) records.set(id, log);
  expect(['a', 'b', 'c'].map(id => Boolean(records.get(id)))).toEqual([false, true, true]);
});

it('drops a damaged list and keeps the chat', () => {
  expect(savedActions([{ op: 'click', target: 'Sort', failed: true, extra: 1 }])).toEqual([{ op: 'click', target: 'Sort', failed: true }]);
  for (const bad of [[], 'x', [{ op: 'run', target: '' }], [{ op: 'click', target: 'x'.repeat(61) }], [{ op: 'click', target: 'a', detail: 4 }], [null]])
    expect(savedActions(bad)).toBeUndefined();
  const step = { id: 'one', name: 'drive_app', status: 'approved', params: { goal: 'Sort' }, output: 'Finished', actions: [{ op: 'format' }] };
  const { data } = decodeHistory(JSON.stringify({ threads: [{ id: 'chat', title: 'Chat', updated: 1, mode: 'act', messages: [], steps: [step] }] }));
  expect(data.threads[0]?.steps?.[0]).toMatchObject({ output: 'Finished' });
  expect(data.threads[0]?.steps?.[0]).not.toHaveProperty('actions');
});

function run(execute: (session: DriveSession) => Promise<unknown>) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(() => execute(session)), read: vi.fn().mockResolvedValue(reading) };
  const next = vi.fn().mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValue({ op: 'done' });
  const check = vi.fn().mockResolvedValue(false); // This fixture has no visible sorted-list outcome.
  const session: DriveSession = new DriveSession(() => port as never, next, undefined, undefined, undefined, undefined, undefined, undefined, undefined, check);
  return { session, check, done: session.runForTask({ mode: 'drive', goal: 'Sort it', vision: false }, local, vi.fn(), vi.fn()) };
}

it('records a finished step, a failed one, and nothing for a step the owner stopped', async () => {
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  try {
    const good = run(async () => undefined);
    expect(await good.done).toContain('did not confirm the requested result. Done before that: Sort');
    expect(good.check).toHaveBeenCalledOnce();
    expect(good.session.lastRecord('task')?.actions).toEqual([{ op: 'click', target: 'Sort' }]);
    expect(good.session.lastRecord('settings')).toBeUndefined();
    const bad = run(async () => { throw new Error(); });
    await bad.done;
    expect(bad.session.lastRecord('task')?.actions).toEqual([{ op: 'click', target: 'Sort', failed: true }]);
    expect(bad.check).not.toHaveBeenCalled();
    const stopped = run(async session => { session.stop(); throw new Error(); });
    await stopped.done;
    expect(stopped.session.lastRecord('task')?.actions).toEqual([]);
    expect(stopped.check).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); }
});
