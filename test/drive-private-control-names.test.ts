import { expect, it } from 'vitest';
import { review } from '../src/main/drive/gate';

it.each(['Enter the backup passcode', 'Change the rehearsal password', 'Stage manager credentials'])(
  'refuses rather than offering to activate a private editor: %s', label => {
    const reading = { app: 'Calendar', exe: 'calendar.exe', controls: [
      { id: 1, kind: 'text field' as const, focused: true, label, x: 0, y: 0, width: 30, height: 12 },
    ] };
    expect(() => review(reading, { op: 'click', id: 1 }, false)).toThrow();
    expect(() => review(reading, { op: 'type', id: 1, text: 'sample' }, true)).toThrow();
  });
