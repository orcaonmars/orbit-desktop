import { expect, it } from 'vitest';
import chords from './fixtures/drive-chords.json';
import { consequence } from '../src/main/drive/consequence';
import { fastAction } from '../src/main/drive/fast';
import { reviewFullAuto } from '../src/main/drive/full-auto';
import { review } from '../src/main/drive/gate';
import { actionOf, savedActions } from '../src/main/drive/log';
import { checkGoal, checkRequest, chordOf, describe, parseAction } from '../src/main/drive/planner';
import type { Reading } from '../src/main/drive/screen';

const reading: Reading = { app: 'Notepad', exe: 'notepad.exe', autoContext: true, controls: [
  { id: 1, kind: 'document', label: 'Text editor', focused: true, x: 0, y: 0, width: 300, height: 200 },
  { id: 2, kind: 'button', label: 'Delete', focused: false, x: 0, y: 210, width: 60, height: 20 },
] };

// ScreenFixture.cs runs the same list through the Windows helper.
it('takes a key combination only in its one spelling and never one that leaves the window or pastes', () => {
  for (const { chord, allow } of chords) {
    if (allow) expect(describe(parseAction('keys ' + chord)), chord).toBe('keys ' + chord);
    else expect(() => parseAction('keys ' + chord), chord).toThrow();
  }
});

it('waits for F8 on every combination, also in Full auto', () => {
  for (const { chord } of chords.filter(item => item.allow)) {
    const action = parseAction('keys ' + chord);
    expect(review(reading, action, false).level, chord).toBe('key');
    expect(reviewFullAuto(reading, action, false).level, chord).toBe('key');
  }
  const save = parseAction('keys Ctrl+Shift+S');
  expect(review(reading, save, false).summary).toBe('Notepad · Ctrl + Shift + S');
  expect(consequence(save, reading)).toBe('Press Ctrl + Shift + S in Notepad?');
  if (save.op === 'done') throw new Error();
  const entry = actionOf(save, reading);
  expect(entry).toEqual({ op: 'keys', target: '', detail: 'Ctrl+Shift+S' });
  expect(savedActions([entry])).toEqual([entry]);
});

it('understands how people and models write a combination', () => {
  for (const [written, chord] of [['control + b', 'Ctrl+B'], ['shift+ctrl+t', 'Ctrl+Shift+T'], ['f5', 'F5'], ['Page_Down', undefined],
    ['ctrl+Page_Down', 'Ctrl+PageDown'], ['alt+ArrowLeft', 'Alt+Left'], ['super+r', undefined], ['cmd+s', undefined], ['ctrl+v', undefined],
    ['ctrl+ctrl+b', undefined], ['constructor', undefined], ['', undefined], [3, undefined]] as const)
    expect(chordOf(written), String(written)).toBe(chord);
  expect(fastAction('Press Ctrl+B.', reading, [])).toEqual({ op: 'keys', chord: 'Ctrl+B' });
  expect(fastAction('press F5', reading, [])).toEqual({ op: 'keys', chord: 'F5' });
  expect(fastAction('press F5', reading, [{ op: 'keys', chord: 'F5' }])).toEqual({ op: 'done' });
  // A button with that name is what the person sees.
  expect(fastAction('press Delete', reading, [])).toEqual({ op: 'click', id: 2 });
});

it('lets a request name a function key without allowing other mixed letters and digits', () => {
  expect(checkRequest('Press F5 to refresh')).toBe('Press F5 to refresh');
  expect(checkRequest('Use the shortcut Ctrl+B')).toBe('Use the shortcut Ctrl+B');
  expect(fastAction('Use the shortcut Ctrl+B', reading, [])).toEqual({ op: 'keys', chord: 'Ctrl+B' });
  expect(() => checkRequest('Run the shortcut Ctrl+B')).toThrow();
  for (const bad of ['Press F13', 'Type F5a', 'Code AF5', 'Use x2', 'Run F5']) expect(() => checkRequest(bad), bad).toThrow();
  expect(() => checkGoal('Press F5')).toThrow();
  expect(() => checkRequest('Type "F5"')).toThrow();
  expect(() => checkRequest('Type "shortcut"')).toThrow();
});
