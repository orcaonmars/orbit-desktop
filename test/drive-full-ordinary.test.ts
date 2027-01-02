import { expect, it } from 'vitest';
import cases from './fixtures/drive-full-ordinary.json';
import { reviewFullAuto } from '../src/main/drive/full-auto';
import { parseAction } from '../src/main/drive/planner';
import type { Reading, Control } from '../src/main/drive/screen';

it.each(cases)('requires $expected for $op on $kind $label', sample => {
  const target: Control = { id: 1, kind: sample.kind as Control['kind'], label: sample.label, focused: true,
    x: 1, y: 1, width: 20, height: 20, ...(sample.guarded && { guarded: true }) };
  const controls = [target, ...(sample.sibling ? [{ ...target, id: 2, kind: 'button' as const, focused: false, label: sample.sibling }] : [])];
  const reading: Reading = { app: sample.app ?? 'Notes', exe: sample.op === 'view' ? 'chrome.exe' : 'notes.exe', controls,
    ...(sample.complete !== false && { completeContext: true }), ...(sample.instructed && { instructs: true }) };
  const action = parseAction(sample.op === 'click' ? 'click 1' : sample.op === 'type' ? 'type 1 "hello"'
    : sample.op === 'press' ? 'press 1 ' + sample.arg : 'view zoom-in');
  if (sample.expected === 'refused') expect(() => reviewFullAuto(reading, action, false)).toThrow();
  else {
    expect(reviewFullAuto(reading, action, sample.asked === 'key').level).toBe(sample.expected);
    expect(reviewFullAuto(reading, action, true).level).toBe('key');
  }
});
