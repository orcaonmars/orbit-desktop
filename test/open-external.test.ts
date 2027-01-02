import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

const openExternal = vi.hoisted(() => vi.fn(async (_address: string) => undefined));
vi.mock('electron', () => ({ shell: { openExternal } }));
import { openCrashMail, openMicrophoneSettings, openWebPage, webAddress } from '../src/main/open-external';
import { maxAddress } from '../src/main/crash-report';
import { ollamaDownloadUrl } from '../src/ollama-download';
import { keyPages } from '../src/shared';

beforeEach(() => openExternal.mockClear());

it('opens http and https addresses in their parsed form', async () => {
  await openWebPage('https://example.com/a b');
  await openWebPage('http://127.0.0.1:8123/authorize?state=1');
  expect(openExternal.mock.calls).toEqual([['https://example.com/a%20b'], ['http://127.0.0.1:8123/authorize?state=1']]);
  for (const page of [...Object.values(keyPages), ollamaDownloadUrl('win32'), ollamaDownloadUrl('')]) expect(webAddress(page)).toBe(page);
});

it('refuses every other scheme, sign-in details and values that are not addresses', async () => {
  for (const value of ['ms-settings:privacy-microphone', 'file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'data:text/html,x',
    'mailto:a@example.com', 'orbit://app/', 'search-ms:query=x', '\\\\server\\share', 'https://user@example.com/', 'https://user:pass@example.com/',
    'http://:pass@example.com/', 'example.com', '', undefined, null, 7, { href: 'https://example.com/' }, 'https://example.com/' + 'a'.repeat(9000)]) {
    await expect(openWebPage(value), String(value).slice(0, 40)).rejects.toThrow('Only web links can be opened.');
  }
  expect(openExternal).not.toHaveBeenCalled();
});

it('keeps the microphone settings page as one fixed address that no caller can change', async () => {
  await (openMicrophoneSettings as (value?: string) => Promise<void>)('ms-settings:other');
  expect(openExternal.mock.calls).toEqual([['ms-settings:privacy-microphone']]);
  expect(openMicrophoneSettings).toHaveLength(0);
});

it('puts the entire report inside the draft body with one fixed subject and recipient', async () => {
  const report = 'mailto:orcaonmars@gmail.com?subject=Notes&cc=other@example.com#part\nline 2';
  await openCrashMail(report);
  expect(openExternal).toHaveBeenCalledOnce();
  const draft = new URL(openExternal.mock.calls[0][0]);
  expect(draft.protocol).toBe('mailto:');
  expect(draft.pathname).toBe('orcaonmars@gmail.com');
  expect([...draft.searchParams.keys()]).toEqual(['subject', 'body']);
  expect(draft.searchParams.get('subject')).toBe('Pagoda Desktop closed or stopped unexpectedly');
  expect(draft.searchParams.get('body')).toBe('What were you doing?\n\n\nReport\n' + report);
  expect(draft.hash).toBe('');
});

it('keeps an unusually long first line within the Windows address limit', async () => {
  await openCrashMail('界'.repeat(maxAddress));
  expect(openExternal).toHaveBeenCalledOnce();
  const [draft] = openExternal.mock.calls[0];
  expect(draft.length).toBeLessThanOrEqual(maxAddress);
  expect(new URL(draft).searchParams.get('body')).toContain('(cut short)');
});

it('opens external addresses only through these helpers, and links in answers only after the owner confirms', () => {
  const root = resolve('src');
  const text = (name: string) => readFileSync(join(root, name), 'utf8').replace(/\r\n/g, '\n');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name));
  expect(files.filter(name => /\bopenExternal\b/.test(text(name)))).toEqual([join('main', 'open-external.ts')]);
  const main = text(join('main', 'index.ts'));
  // The page and the right-click menu both open a link through the one function that asks.
  expect(main).toContain("channel('openLink', askToOpen, 'either');");
  expect(main).toContain('openLink: address => void askToOpen(address),');
  const link = main.slice(main.indexOf('async function askToOpen('), main.indexOf('async function savePictureAt('));
  expect(link).toContain('const address = answerLink(value);');
  expect(link).toMatch(/dialog\.showMessageBox\([\s\S]*defaultId: 0, cancelId: 0[\s\S]*if \(result\.response === 1\) await openWebPage\(address\);/);
  expect(link.match(/openWebPage/g)).toHaveLength(1);
});

it('opens the one fixed page with Pagoda’s downloads', async () => {
  const { openReleasesPage } = await import('../src/main/open-external');
  await (openReleasesPage as (value?: string) => Promise<void>)('https://example.com/');
  expect(openExternal.mock.calls).toEqual([['https://github.com/orcaonmars/orbit-desktop/releases/latest']]);
});

it('opens the one fixed privacy page', async () => {
  const { openPrivacyPage, privacyPage } = await import('../src/main/open-external');
  expect(webAddress(privacyPage)).toBe(privacyPage);
  expect(new URL(privacyPage).pathname.endsWith('/PRIVACY.md')).toBe(true);
  // The button opens this file on GitHub, so it must be in the repository, and finished.
  const [, , , , , ...file] = new URL(privacyPage).pathname.split('/');
  expect(execFileSync('git', ['ls-files', '--', file.join('/')], { encoding: 'utf8' }).trim()).toBe('PRIVACY.md');
  expect(readFileSync('PRIVACY.md', 'utf8')).not.toMatch(/draft/i);
  await openPrivacyPage();
  expect(openExternal.mock.calls).toEqual([[privacyPage]]);
});
