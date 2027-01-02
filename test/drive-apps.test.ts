import { expect, it } from 'vitest';
import { appAllowed, appList, driveApps } from '../src/main/drive/apps';
import { autoClick, review } from '../src/main/drive/gate';
import { parseAction } from '../src/main/drive/planner';
import type { Reading } from '../src/main/drive/screen';
import { decodeWindow } from './drive/wire';

// What the Windows helper sends for a few common window shapes: one flattened list of UI Automation
// controls in tree order, with names only. These stand in for live UI Automation trees.
type Item = { kind: string; label: string; focused?: boolean };
function helper(app: string, exe: string, items: Item[]) {
  return { app, exe, items: items.map((item, index) => ({
    kind: item.kind, label: item.label, x: 10 + index * 8, y: 40, width: 80, height: 24, focused: item.focused ?? false,
  })) };
}
const read = (raw: ReturnType<typeof helper>) => decodeWindow(raw, false);
const find = (reading: Reading, label: string) => reading.controls.find(control => control.label === label)!;
const decide = (reading: Reading, line: string, askEach = false) => review(reading, parseAction(line), askEach).ask;

const browser = helper('Google Chrome', 'chrome.exe', [
  { kind: 'button', label: 'Back' }, { kind: 'button', label: 'Reload' },
  { kind: 'tab', label: 'Weather in Burnaby' }, { kind: 'tab', label: 'New Tab' },
  { kind: 'text field', label: 'Address and search bar', focused: true },
  { kind: 'document', label: 'Weather in Burnaby' },
  { kind: 'link', label: 'Hourly forecast' }, { kind: 'link', label: 'Sign in' },
  { kind: 'button', label: 'Accept all cookies' }, { kind: 'link', label: 'Account 1234 5678 9012' },
]);
const explorer = helper('File Explorer', 'explorer.exe', [
  { kind: 'button', label: 'Back' }, { kind: 'button', label: 'Forward' },
  { kind: 'tree item', label: 'Documents' }, { kind: 'tree item', label: 'Downloads' },
  { kind: 'list item', label: 'Report.docx' }, { kind: 'list item', label: 'taxes-2026.pdf' },
  { kind: 'button', label: 'Delete' }, { kind: 'button', label: 'Rename' },
  { kind: 'text field', label: 'Search Downloads' },
]);
const office = helper('Microsoft Word', 'WINWORD.EXE', [
  { kind: 'tab', label: 'Home' }, { kind: 'tab', label: 'Insert' }, { kind: 'button', label: 'Bold' },
  { kind: 'combo box', label: 'Font Size' }, { kind: 'button', label: 'Zoom in' }, { kind: 'button', label: 'Share' },
  { kind: 'document', label: 'Page 1 content Dear Dr. Smith, my SIN is', focused: true },
  { kind: 'button', label: 'Save' }, { kind: 'menu item', label: 'Print' },
]);
const dialog = helper('Settings', 'SystemSettings.exe', [
  { kind: 'list item', label: 'Bluetooth & devices' }, { kind: 'list item', label: 'Display' },
  { kind: 'checkbox', label: 'Night light' }, { kind: 'radio button', label: 'Dark' },
  { kind: 'combo box', label: 'Scale' }, { kind: 'button', label: 'Keep changes' }, { kind: 'button', label: 'Revert' },
]);

it('reads a browser window by kind and name and hides names that look private', () => {
  const reading = read(browser);
  expect(reading).toMatchObject({ app: 'Google Chrome', exe: 'chrome.exe' });
  expect(reading.controls).toHaveLength(10);
  expect(find(reading, 'Address and search bar')).toMatchObject({ kind: 'text field', focused: true, id: 5 });
  expect(reading.controls[9]).toMatchObject({ id: 10, hidden: true, label: 'link' });
  expect(decide(reading, 'click 1')).toBe(false);
  expect(decide(reading, 'click 3')).toBe(false);
  for (const line of ['click 2', 'click 7', 'click 8', 'click 9', 'type 5 "weather"', 'press 5 Enter'])
    expect(decide(reading, line)).toBe(true);
  expect(decide(reading, 'press 5 End')).toBe(false);
  expect(decide(reading, 'scroll 6 -3')).toBe(false);
  expect(() => decide(reading, 'click 10')).toThrow();
  expect(() => decide(reading, 'type 6 "hello"')).toThrow();
});

it('lets File Explorer move around but asks before opening, deleting or renaming', () => {
  const reading = read(explorer);
  expect(reading.controls.find(control => control.label === 'taxes-2026.pdf')).toBeUndefined();
  expect(reading.controls[5].hidden).toBe(true);
  for (const line of ['click 1', 'click 2', 'click 3', 'click 4']) expect(decide(reading, line)).toBe(false);
  for (const line of ['click 5', 'click 7', 'click 8', 'click 9']) expect(decide(reading, line)).toBe(true);
  expect(() => decide(reading, 'type 9 "report"')).toThrow();
  for (const line of ['click 1', 'click 3']) expect(decide(reading, line, true)).toBe(true);
});

it('keeps an Office document body private and only shares a short field name', () => {
  const reading = read(office);
  const body = reading.controls[6];
  expect(body).toMatchObject({ kind: 'document', label: 'document', focused: true });
  expect(JSON.stringify(reading)).not.toContain('Smith');
  expect(decide(reading, 'click 1')).toBe(false);
  for (const line of ['click 3', 'click 4', 'click 6', 'click 8', 'click 9', 'type 7 "Thanks"'])
    expect(decide(reading, line)).toBe(true);
  expect(decide(reading, 'click 5')).toBe(false);
  expect(decide(reading, 'press 7 Down')).toBe(false);
});

it('asks before changing a setting in a settings window', () => {
  const reading = read(dialog);
  expect(reading.controls.map(control => control.kind)).toEqual(
    ['list item', 'list item', 'checkbox', 'radio button', 'combo box', 'button', 'button']);
  for (let id = 1; id <= 7; id++) expect(decide(reading, 'click ' + id)).toBe(true);
  expect(decide(reading, 'scroll 1 2')).toBe(false);
});

it('applies the always-refused programs, then the never list, then the only list', () => {
  const none = { only: [], never: [] };
  expect(appAllowed({ app: 'Google Chrome', exe: 'chrome.exe' }, none)).toBe(true);
  for (const exe of ['powershell.exe', 'WindowsTerminal.exe', 'KeePassXC.exe', 'consent.exe', 'Pagoda.exe', 'mstsc.exe'])
    expect(appAllowed({ app: 'Something', exe }, none)).toBe(false);
  expect(appAllowed({ app: 'Outlook', exe: 'olk.exe' }, { only: [], never: ['outlook'] })).toBe(false);
  expect(appAllowed({ app: 'Notepad', exe: 'Notepad.exe' }, { only: ['notepad.exe'], never: [] })).toBe(true);
  expect(appAllowed({ app: 'Paint', exe: 'mspaint.exe' }, { only: ['Notepad'], never: [] })).toBe(false);
  expect(appAllowed({ app: 'Notepad', exe: 'Notepad.exe' }, { only: ['Notepad'], never: ['Notepad'] })).toBe(false);
});

it('cleans saved app lists', () => {
  expect(appList('Notepad\n chrome.exe ,\nnotepad\n\n<script>\n' + 'x'.repeat(70))).toEqual(['Notepad', 'chrome.exe']);
  expect(appList(Array.from({ length: 60 }, (_, index) => 'App ' + index))).toHaveLength(40);
  expect(driveApps({ only: 'Paint', never: [1, 'Excel'] })).toEqual({ only: ['Paint'], never: ['Excel'] });
  expect(driveApps('bad')).toEqual({ only: [], never: [] });
});

it('only skips review for moving around, never for risky words', () => {
  const button = { id: 1, kind: 'button' as const, label: 'Next', focused: false, x: 0, y: 0, width: 20, height: 20 };
  expect(autoClick('Any', button)).toBe(true);
  expect(autoClick('Any', { ...button, kind: 'tab', label: 'Close tab' })).toBe(false);
  expect(autoClick('Any', { ...button, kind: 'tree item', label: 'Pictures' })).toBe(true);
  expect(autoClick('Any', { ...button, kind: 'link', label: 'Next' })).toBe(false);
  expect(autoClick('Any', { ...button, label: 'Plus' })).toBe(false);
  expect(autoClick('Calculator', { ...button, label: 'Plus' })).toBe(true);
});

it('keeps a private editor label hidden and refuses that field for input', () => {
  const reading = read(helper('Notepad', 'Notepad.exe', [
    { kind: 'text field', label: 'Verification code', focused: true },
    { kind: 'button', label: 'Back' },
  ]));
  expect(reading.controls[0]).toMatchObject({ label: 'text field', hidden: true });
  expect(JSON.stringify(reading)).not.toContain('Verification code');
  expect(() => decide(reading, 'type 1 "Hello"')).toThrow();
});
