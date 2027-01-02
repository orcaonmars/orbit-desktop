import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importLimits, parseAgentSession } from '../src/main/agent-import';
import { LibraryFileImportProblem, libraryFileImportFailure } from '../src/main/library-file-import-problem';
import type { LibraryFileImportErrorKey, LibraryFileImportFailure } from '../src/shared';
import { ErrorNote } from '../src/ui/error-note';
import { chooseLanguage, translatedIssue, translatedLibraryFileImportIssue } from '../src/ui/locale';

beforeEach(() => vi.stubGlobal('localStorage', { setItem: vi.fn() }));
afterEach(async () => {
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

const notice = (failure: LibraryFileImportFailure) => renderToStaticMarkup(<ErrorNote error={translatedLibraryFileImportIssue(failure)}/>);
function caught(action: () => unknown): unknown {
  try { action(); } catch (error) { return error; }
  throw new Error('Expected a refused Library file.');
}

const fileCases = [
  ['importBackup', 'libraryFileImport.sensitiveFile', 'Pagoda skips secret files.', 'Pagoda 会跳过可能含有敏感信息的文件。'],
  ['importBackup', 'libraryFileImport.backupFile', 'Choose a regular Pagoda chat backup under 80 MB.', '请选择不超过 80 MB 的普通 Pagoda 聊天备份文件。'],
  ['importSession', 'libraryFileImport.sessionFile', 'Choose a regular session file under 80 MB.', '请选择不超过 80 MB 的普通会话文件。'],
] as const;

it.each(fileCases)('localizes the scoped file check %s / %s without changing English', async (channel, errorKey, english, chinese) => {
  const failure = libraryFileImportFailure(channel, new LibraryFileImportProblem(errorKey))!;
  expect(failure).toEqual({ ok: false, error: english, errorKey });
  expect(notice(failure)).toContain(english);
  await chooseLanguage('zh-CN');
  expect(notice({ ...failure, error: 'Different fallback wording.' })).toContain(chinese);
});

it('returns stable keys for the three actual session parser refusals, without echoing file contents', async () => {
  const marker = 'SYNTHETIC_SESSION_TEXT';
  const cases = [
    ['x'.repeat(importLimits.bytes + 1), 'libraryFileImport.sessionTooLarge', 'Choose a session file under 80 MB.',
      '请选择不超过 80 MB 的会话文件。'],
    [JSON.stringify({ irrelevant: marker }), 'libraryFileImport.sessionFormat',
      'This file is not a Claude Code or Codex session. Choose a .jsonl session file.',
      '这不是 Claude Code 或 Codex 的会话文件。请选择 .jsonl 会话文件。'],
    [JSON.stringify({ type: 'session_meta', payload: { id: marker } }), 'libraryFileImport.sessionEmpty',
      'This session has no conversation to import.', '此会话没有可导入的对话。'],
  ] as const;
  for (const [text, errorKey, english, chinese] of cases) {
    const error = caught(() => parseAgentSession(text));
    const failure = libraryFileImportFailure('importSession', error)!;
    expect(failure).toEqual({ ok: false, error: english, errorKey });
    expect(libraryFileImportFailure('importBackup', error)).toBeUndefined();
    await chooseLanguage('en');
    expect(notice(failure)).toContain(english);
    await chooseLanguage('zh-CN');
    expect(notice(failure)).toContain(chinese);
    expect(notice(failure)).not.toContain(marker);
  }
});

it('uses keys only on their scoped channels and retains ordinary backup and unknown fallbacks', async () => {
  const sensitive = new LibraryFileImportProblem('libraryFileImport.sensitiveFile');
  const backup = new LibraryFileImportProblem('libraryFileImport.backupFile');
  expect(libraryFileImportFailure('importSession', sensitive)?.errorKey).toBe('libraryFileImport.sensitiveFile');
  expect(libraryFileImportFailure('importSession', backup)).toBeUndefined();
  expect(libraryFileImportFailure('chooseHistory', sensitive)).toBeUndefined();
  expect(libraryFileImportFailure('importCode', sensitive)).toBeUndefined();
  const legacy = 'Pagoda skips secret files.';
  expect(libraryFileImportFailure('importBackup', new Error(legacy))).toBeUndefined();
  expect(libraryFileImportFailure('importBackup', { errorKey: 'libraryFileImport.sensitiveFile' })).toBeUndefined();
  await chooseLanguage('zh-CN');
  expect(notice({ ok: false, error: legacy })).toContain(legacy);
  expect(translatedIssue(legacy)).toBe(legacy);
  for (const key of ['libraryFileImport.future', 'constructor', '__proto__']) {
    expect(notice({ ok: false, error: legacy, errorKey: key as LibraryFileImportErrorKey })).toContain(legacy);
  }
  const damaged = 'This chat backup file is damaged or incomplete. Export a new backup, then choose that file.';
  expect(notice({ ok: false, error: damaged })).toContain('此对话备份文件已损坏或不完整');
});
