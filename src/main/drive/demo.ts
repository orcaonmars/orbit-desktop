import type { DriveDemo, DriveDemoChoice } from '../../drive-types';
import { appAllowed } from './apps';
import { fastAction } from './fast';
import { review } from './gate';
import type { Reading } from './screen';

const demos = {
  navigation: { app: 'Calculator', exe: 'calculator.exe', request: 'Click Plus', label: 'Plus' },
  change: { app: 'Sample editor', exe: 'sample-editor.exe', request: 'Click Save', label: 'Save' },
  refused: { app: 'System prompt', exe: 'consent.exe', request: 'Show this window', label: '' },
} satisfies Record<DriveDemoChoice, { app: string; exe: string; request: string; label: string }>;

/** Keep the demonstration in the no-input path. No actual provider, capture, app lists or child process. */
export function driveDemo(example: unknown): DriveDemo {
  if (example !== 'navigation' && example !== 'change' && example !== 'refused') throw new Error('Choose a demo example.');
  const { app, exe, request, label } = demos[example];
  const summary: Omit<DriveDemo, 'asks'> = { example, window: app, request };
  const apps = { only: [], never: [] };
  if (!appAllowed({ app, exe }, apps)) return { ...summary, asks: false };
  const reading: Reading = { app, exe, controls: [
    { id: 1, kind: 'button', label, focused: false, x: 12, y: 12, width: 48, height: 24 },
  ] };
  const action = fastAction(request, reading, []);
  if (!action || action.op !== 'click') throw new Error('The demo could not find the control.');
  const step = review(reading, action, false);
  return { ...summary, proposed: reading.controls[0].label, asks: step.ask };
}
