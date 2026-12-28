import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatExportFailure, chatExportRequest } from '../src/main/chat-export-problem';
import type { ChatExportErrorKey, ChatExportFailure, Thread } from '../src/shared';
import { ErrorNote } from '../src/ui/error-note';
import { chooseLanguage, translatedChatExportIssue } from '../src/ui/locale';

beforeEach(() => vi.stubGlobal('localStorage', { setItem: vi.fn() }));
afterEach(async () => {
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

const demo: Thread = { id: 'demo', title: 'Synthetic conversation title', mode: 'chat', messages: [], updated: 1 };
const notice = (failure: ChatExportFailure) => renderToStaticMarkup(<ErrorNote error={translatedChatExportIssue(failure)}/>);

function errorFrom(action: () => unknown): unknown {
  try { action(); } catch (error) { return error; }
  throw new Error('Expected a rejected export request.');
}

it('rejects unrecognized output before looking up the chat, preserving the exact English error', async () => {
  const find = vi.fn(() => demo);
  const error = errorFrom(() => chatExportRequest('spreadsheet', find));
  const failure = chatExportFailure('proposeChatExport', error)!;
  expect(find).not.toHaveBeenCalled();
  expect(failure).toEqual({ ok: false, error: 'Choose Markdown, PDF, Word or JSON.', errorKey: 'chatExport.unsupportedFormat' });
  expect(notice(failure)).toBe('<p class="error" role="alert">Choose Markdown, PDF, Word or JSON.</p>');
  await chooseLanguage('zh-CN');
  expect(notice({ ...failure, error: 'Different fallback wording.' })).toBe('<p class="error" role="alert">请选择 Markdown、PDF、Word 或 JSON。</p>');
});

it('rejects temporary chats without echoing their details and allows every format otherwise', async () => {
  const find = vi.fn(() => ({ ...demo, temporary: true }));
  const error = errorFrom(() => chatExportRequest('json', find));
  const failure = chatExportFailure('proposeChatExport', error)!;
  expect(find).toHaveBeenCalledOnce();
  expect(failure).toEqual({ ok: false, error: 'This temporary chat will not be saved.', errorKey: 'chatExport.temporaryChat' });
  expect(notice(failure)).not.toContain(demo.title);
  await chooseLanguage('zh-CN');
  expect(notice(failure)).toBe('<p class="error" role="alert">临时聊天不会保存。</p>');
  for (const format of ['markdown', 'pdf', 'docx', 'json'] as const) {
    const request = chatExportRequest(format, () => demo);
    expect(request.format).toBe(format);
    expect(request.thread).toBe(demo);
  }
});

it('does not key neighboring operations or ordinary errors; lost and unknown keys retain the fallback', async () => {
  const error = errorFrom(() => chatExportRequest('other', () => demo));
  for (const channel of ['proposeSave', 'proposeScreenshotSave', 'decideSave', 'importBackup']) {
    expect(chatExportFailure(channel, error)).toBeUndefined();
  }
  expect(chatExportFailure('proposeChatExport', { errorKey: 'chatExport.unsupportedFormat' })).toBeUndefined();
  const stale = new Error('This chat is no longer available.');
  expect(errorFrom(() => chatExportRequest('markdown', () => { throw stale; }))).toBe(stale);
  expect(chatExportFailure('proposeChatExport', stale)).toBeUndefined();
  await chooseLanguage('zh-CN');
  const fallback = 'Choose Markdown, PDF, Word or JSON.';
  expect(notice({ ok: false, error: fallback })).toContain(fallback);
  for (const key of ['chatExport.future', 'constructor', '__proto__']) {
    expect(notice({ ok: false, error: fallback, errorKey: key as ChatExportErrorKey })).toContain(fallback);
  }
});
