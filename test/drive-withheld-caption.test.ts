import { expect, it, vi } from 'vitest';
import { windowData, screenTurn } from '../src/main/drive/context';
import { review, reviewSemantic } from '../src/main/drive/gate';
import { controlAt, focusedEditor } from '../src/main/drive/pointing';
import { ScreenReader } from '../src/main/drive/screen';
import { frameOf } from './drive/wire';
import type { WireFrame } from '../src/main/drive/wire-v2';


const caption = (kind: string, label: string, x: number, focused = false) =>
  ({ kind, label, x, y: 10, width: 20, height: 20, focused });
const names = ['Ｐａｓｓｗｏｒｄ', 'a long ordinary caption with spaces '.repeat(3) + 'private tail'];
const raw = (items: ReturnType<typeof caption>[]) => ({ app: 'Calendar', exe: 'calendar.exe', png: '', items });
// Exercise the content boundary even for a malformed label the outer wire parser would refuse.
function decode(window: ReturnType<typeof raw>) {
  const { fields, image } = frameOf(window);
  const frame = { v: 2, session: 1, seq: 1, type: 'frame', ...fields } as WireFrame;
  return new ScreenReader().decode(frame, image, window, false);
}
const markers = ['[withheld credential]', '[prompt injection withheld]'];

it('never sends normalized private captions or native withholding markers to a model', async () => {
  const original = raw([caption('button', 'Back', 0), caption('button', names[0], 30),
    caption('text field', markers[0], 60, true), caption('button', markers[1], 90),
    caption('button', names[1], 120), caption('button', 'Next', 150)]);
  const reading = decode(original);
  expect(reading.controls.map(c => [c.id, c.hidden === true])).toEqual([
    [1, false], [2, true], [3, true], [4, true], [5, true], [6, false],
  ]);
  expect(reading.instructs).toBe(true);
  const outbound = (value: string) => {
    expect(value).toContain('Back');
    expect(value).toContain('Next');
    for (const name of [...names, ...markers]) expect(value).not.toContain(name);
  };
  const data = windowData(reading);
  outbound(data);
  expect(JSON.parse(data.slice(data.indexOf('\n') + 1)).controls.map((c: { id: number }) => c.id)).toEqual([1, 6]);
  const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  try {
    await screenTurn(reading, { id: 'local', kind: 'lmstudio', name: 'Fixture', model: 'fixture', url: '' },
      undefined, AbortSignal.timeout(1000), 'Read controls');
    expect(send).toHaveBeenCalledTimes(1);
    outbound(String(send.mock.calls[0][1]?.body));
  } finally { send.mockRestore(); }
});

it('withholds an editor but does not move its ID or turn it into a selectable blank field', () => {
  const reading = decode(raw([caption('text field', markers[0], 0, true),
    caption('button', 'Back', 30), caption('document', markers[0], 57)]));
  expect(reading.controls[0]).toMatchObject({ id: 1, label: 'text field', hidden: true });
  expect(focusedEditor(reading)).toBeUndefined();
  expect(() => review(reading, { op: 'type', id: 1, text: 'draft' }, true)).toThrow();
  expect(() => reviewSemantic(reading, { op: 'click', id: 1 })).toThrow();
  const view = { x: 0, y: 0, width: 100, height: 100, pictureWidth: 100, pictureHeight: 100 };
  expect(controlAt({ ...reading, view }, 10, 20)).toBeUndefined();
  expect(controlAt({ ...reading, view }, 57, 20)).toBeUndefined();
  expect(controlAt({ ...reading, view }, 40, 20)).toMatchObject({ id: 2 });
  const blank = decode(raw([caption('text field', '', 0, true)]));
  expect(blank.controls[0].hidden).toBeUndefined();
  expect(focusedEditor(blank)).toMatchObject({ id: 1 });
});
