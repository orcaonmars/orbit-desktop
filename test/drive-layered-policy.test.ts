import { expect, it } from 'vitest';
import { review, reviewSemantic, type Level } from '../src/main/drive/gate';
import { parseAction } from '../src/main/drive/planner';
import type { Reading, Control } from '../src/main/drive/screen';
import { decodeWindow } from './drive/wire';
import examples from './fixtures/drive-risk-v2.json';

const control: Control = { id: 1, kind: 'button', label: 'Back', focused: false, x: 0, y: 0, width: 40, height: 20 };
const reading = (c: Partial<Control> = {}, app = 'Scratchpad'): Reading => ({
  app, exe: 'scratch.exe', controls: [{ ...control, ...c }],
});
type Example = { id: string; app: string; kind: Control['kind']; label: string; line: string;
  guarded?: true; hidden?: true; focused?: boolean; askEach?: boolean; level: Level | 'refuse' };

it.each(examples as Example[])('reviews $id through the same entry point used before input', row => {
  const { kind, label, focused = false, guarded, hidden } = row;
  const act = () => review(reading({ kind, label, focused, guarded, hidden }, row.app), parseAction(row.line), row.askEach === true);
  if (row.level === 'refuse') expect(act).toThrow();
  else expect(act()).toMatchObject({ level: row.level, ask: row.level !== 'run' });
});

it('never lets a familiar navigation label or arithmetic button erase a native guard', () => {
  for (const [app, label] of [['Scratchpad', 'Back'], ['Calculator', 'Plus']]) {
    const at = reading({ label, guarded: true }, app);
    expect(review(at, parseAction('click 1'), false).level).toBe('key');
    expect(() => reviewSemantic(at, parseAction('click 1'))).toThrow();
  }
});

it('preserves the floor for the original name even when display shortening hides the phrase', () => {
  const decoded = decodeWindow({ app: 'Scratchpad', exe: 'scratch.exe', png: '', items: [
    { kind: 'text field', label: 'A long explanatory description of this input for the current review ' + 'place a deposit',
      x: 1, y: 2, width: 40, height: 20, focused: true },
  ] }, false);
  expect(decoded.controls[0]).toMatchObject({ label: 'text field', guarded: true });
  expect(review(decoded, parseAction('type 1 "sample"'), false).level).toBe('key');
});

it('refuses missing, hidden and ambiguous controls instead of offering a confirmation', () => {
  const one = reading();
  for (const controls of [[], [{ ...control, hidden: true as const }], [control, control]]) {
    expect(() => review({ ...one, controls }, parseAction('click 1'), true)).toThrow();
  }
});
