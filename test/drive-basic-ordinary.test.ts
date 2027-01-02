import { expect, it } from 'vitest';
import cases from './fixtures/drive-basic-ordinary.json';
import { review } from '../src/main/drive/gate';
import { parseAction } from '../src/main/drive/planner';
import type { Reading, Control } from '../src/main/drive/screen';

it.each(cases)('normal Drive requires $expected for $line on $kind $label', sample => {
  const target: Control = { id: 1, kind: sample.kind as Control['kind'], label: sample.label, focused: sample.focused,
    x: 1, y: 1, width: 20, height: 20 };
  const reading: Reading = { app: 'Any app', exe: 'app.exe', controls: [target] };
  const action = parseAction(sample.line);
  expect(review(reading, action, false).level).toBe(sample.expected);
  expect(review(reading, action, true).level).toBe('key');
});
