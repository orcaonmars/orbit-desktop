import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { crashIssueAddress, crashMailAddress, CrashReports, describeCrash, maxAddress, takeDumps } from '../src/main/crash-report';
import { DesktopDiagnostics } from '../src/main/diagnostics';
import { webAddress } from '../src/main/open-external';

vi.mock('electron', () => ({ shell: {} }));
const versions = 'Pagoda 0.3.0, win32 10.0 x64';
let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orbit-crash-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function failure(message: string, stack: string[], cause?: Error) {
  const error = new TypeError(message, { cause });
  error.stack = 'TypeError: ' + message + '\n' + stack.join('\n');
  return error;
}

it('says what failed and where, and never quotes the message or a path', () => {
  const secrets = ['sk-ant-demo123456', 'tide tables', 'Demo Person', 'notes.txt', '192.168.1.20'];
  const report = describeCrash(versions, 'main-uncaught', failure(
    'Could not send "tide tables" with sk-ant-demo123456\n    at notes.txt (C:\\Users\\Demo Person\\notes.txt:1:1)',
    ['    at Fleet.start (C:\\Users\\Demo Person\\AppData\\Local\\Programs\\Pagoda\\resources\\app.asar\\dist\\main\\index.cjs:120:14)',
      '    at async file:///home/demo/orbit/dist/main/worker.cjs:7:3', '    at "tide tables" (C:\\x\\index.cjs:9:9)'],
    failure('192.168.1.20 refused', ['    at connect (node:net:12:1)'])));
  for (const secret of secrets) expect(report).not.toContain(secret);
  expect(report).toContain(versions + '\n\nmain-uncaught\nTypeError\n  at Fleet.start (index.cjs:120)');
  expect(report).toContain('  at anonymous (index.cjs:9)');
  expect(report).toContain('Caused by TypeError');
});

it('leaves out every frame when the message was changed after the error was made', () => {
  const error = failure('first private words', ['    at run (index.cjs:1:1)']);
  error.message = 'other';
  expect(describeCrash(versions, 'main-rejected', error)).toBe(versions + '\n\nmain-rejected\nTypeError');
  expect(describeCrash(versions, 'main-rejected', 'private words')).toBe(versions + '\n\nmain-rejected');
});

it('survives a circular cause and stays small', () => {
  const error = failure('x', Array.from({ length: 5000 }, (_, line) => '    at again (index.cjs:' + line + ':1)'));
  error.cause = error;
  const report = describeCrash(versions, 'main-uncaught', error);
  expect(report.length).toBeLessThanOrEqual(4000);
  expect(report).not.toContain('Caused by');
});

it('fits the prefilled issue and email into an address Windows can open', () => {
  const stack = Array.from({ length: 50 }, (_, line) => '    at some.rather.long.functionName (index.cjs:' + line + ':1)');
  const report = describeCrash(versions, 'main-uncaught', failure('x', stack, failure('y', stack, failure('z', stack))));
  const issue = crashIssueAddress(report);
  const mail = crashMailAddress(report);
  expect(issue.length).toBeLessThanOrEqual(maxAddress);
  expect(mail.length).toBeLessThanOrEqual(maxAddress);
  expect(webAddress(issue)).toBe(new URL(issue).href);
  expect(new URL(issue).pathname).toBe('/orcaonmars/orbit-desktop/issues/new');
  expect(new URL(issue).searchParams.get('body')).toContain(versions);
  expect(new URL(issue).searchParams.get('body')).toContain('(cut short)');
  expect(mail).toMatch(/^mailto:orcaonmars@gmail\.com\?subject=/);
  expect(crashIssueAddress(versions)).not.toContain(encodeURIComponent('(cut short)'));
});

it('keeps one report until it is cleared and copies it with the event names', () => {
  const crashes = new CrashReports(join(folder, 'profile', 'crash-report.txt'), versions);
  expect(crashes.pending).toBeUndefined();
  crashes.record('renderer-crashed');
  expect(new CrashReports(join(folder, 'profile', 'crash-report.txt'), versions).pending).toContain('renderer-crashed');
  const log = new DesktopDiagnostics(join(folder, 'orbit.log'));
  for (let index = 0; index < 60; index++) log.record('desktop-started');
  log.record('desktop-closed');
  expect(log.recent()).toHaveLength(40);
  expect(log.recent(1)[0]).toMatch(/ desktop-closed$/);
  const copied = crashes.diagnostics(log.recent(2));
  expect(copied).toMatch(/^Pagoda 0\.3\.0.*\n\nRecent events\n\S+ desktop-started\n\S+ desktop-closed\n\nLast crash report\n/);
  crashes.clear();
  expect(crashes.pending).toBeUndefined();
  expect(crashes.diagnostics([])).not.toContain('crash');
  writeFileSync(join(folder, 'taken'), '');
  expect(() => new CrashReports(join(folder, 'taken', 'report'), versions).record('main-uncaught')).not.toThrow();
});

it('counts and deletes memory dumps, and nothing else', () => {
  mkdirSync(join(folder, 'reports'));
  for (const name of ['one.dmp', 'one.meta', 'keep.txt']) writeFileSync(join(folder, 'reports', name), 'x');
  writeFileSync(join(folder, 'settings.dat'), 'x');
  expect(takeDumps(folder)).toBe(1);
  expect(readdirSync(join(folder, 'reports'))).toEqual(['keep.txt']);
  expect(existsSync(join(folder, 'settings.dat'))).toBe(true);
  expect(takeDumps(join(folder, 'missing'))).toBe(0);
});

it('never turns uploads on', () => {
  const main = readFileSync('src/main/index.ts', 'utf8');
  expect(main.match(/crashReporter\.start\([^)]*\)/g)).toEqual(['crashReporter.start({ uploadToServer: false })']);
  expect(main).not.toContain('submitURL');
});
