import { expect, it, vi } from 'vitest';
import { decodeHistory } from '../src/main/history-codec';
import { DriveSession } from '../src/main/drive/session';
import type { Action } from '../src/main/drive/planner';
import { driveTool, toolDefinitions, validateTool } from '../src/main/tools';
import { stepTitle } from '../src/ui/work-activity';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const tab = { id: 1, label: 'Downloads', kind: 'tab', focused: false, x: 0, y: 0, width: 40, height: 20 };

function session(actions: Action[]) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValue({ app: 'File Explorer', exe: 'explorer.exe', controls: [tab] }) };
  const next = vi.fn();
  for (const action of actions) next.mockResolvedValueOnce(action);
  const drive = new DriveSession(vi.fn(() => port), next);
  return { drive, port, next };
}

it('offers drive_app with one short goal and previews by default', () => {
  const spec = toolDefinitions('act', 4, [driveTool]).find(tool => tool.function.name === 'drive_app');
  expect(spec?.function.parameters).toMatchObject({ required: ['goal'] });
  expect(validateTool('drive_app', { goal: ' Open Downloads ' }, ['drive_app'])).toEqual({ name: 'drive_app', params: { goal: 'Open Downloads', preview: 'yes' } });
  expect(validateTool('drive_app', { goal: 'Open Downloads', preview: false }, ['drive_app']).params.preview).toBe('no');
  expect(validateTool('drive_app', { goal: 'Open Downloads', preview: true }, ['drive_app']).params).toEqual({ goal: 'Open Downloads', preview: 'yes' });
  for (const args of [{}, { goal: '' }, { goal: 'x'.repeat(241) }, { goal: 'Go', preview: 'yes' }, { goal: 'Go', app: 'Excel' }, ['Go']])
    expect(() => validateTool('drive_app', args, ['drive_app'])).toThrow();
  expect(() => validateTool('drive_app', { goal: 'Open Downloads' }, ['browse_page'])).toThrow();
});

it('runs a task request without the Settings switch and reports each step by control', async () => {
  const { drive, port } = session([{ op: 'click', id: 1 }, { op: 'done' }]);
  const result = await drive.runForTask({ mode: 'drive', goal: 'Open Downloads', vision: false }, local, vi.fn(), vi.fn());
  expect(result).toBe('Finished in File Explorer after 1 step: Downloads · click 1.');
  expect(port.execute).toHaveBeenCalledWith({ op: 'click', id: 1 }, false);
  await expect(drive.run({ mode: 'drive', goal: 'Open Downloads', vision: false }, local, vi.fn(), vi.fn())).rejects.toThrow();
});

it('refuses a second task request while Drive is working and keeps the steps done before a stop', async () => {
  const { drive, port, next } = session([{ op: 'click', id: 1 }]);
  next.mockImplementationOnce(async () => { drive.stop(); return { op: 'done' }; });
  let second: Promise<string> | undefined;
  port.execute.mockImplementationOnce(async () => {
    second = drive.runForTask({ mode: 'dry', goal: 'Open Downloads', vision: false }, local, vi.fn(), vi.fn())
      .then(() => 'started', (error: Error) => error.message);
  });
  const result = await drive.runForTask({ mode: 'drive', goal: 'Open Downloads', vision: false }, local, vi.fn(), vi.fn());
  expect(await second).toContain('already working');
  expect(result).toBe('Paused or stopped. Start again to continue. Done before that: Downloads · click 1.');
});

it('names a Drive step by its goal and keeps the task switch a plain on or off', () => {
  expect(stepTitle({ name: 'drive_app', params: { goal: 'Open Downloads', preview: 'no' } })).toBe('Drove the app behind Pagoda: “Open Downloads”');
  expect(stepTitle({ name: 'drive_app', params: { goal: 'Open Downloads', preview: 'yes' } })).toBe('Previewed with Drive: “Open Downloads”');
  expect(decodeHistory(JSON.stringify({ driveTasks: true })).data.driveTasks).toBe(true);
  const reset = decodeHistory(JSON.stringify({ driveTasks: 'yes', driveApps: { only: ['Paint', 7], never: 'Outlook' } }));
  expect(reset.data.driveTasks).toBe(false);
  expect(reset.problem?.settingsReset).toBe(true);
  expect(reset.data.driveApps).toEqual({ only: ['Paint'], never: ['Outlook'] });
});
