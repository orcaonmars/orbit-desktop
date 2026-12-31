import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { HistoryImportProblem, historyImportFailure } from '../src/main/history-import-problem';
import { HistoryReview } from '../src/main/history-review';
import type { HistoryImportErrorKey, HistoryImportFailure } from '../src/shared';
import { ErrorNote } from '../src/ui/error-note';
import { chooseLanguage, translatedHistoryIssue, translatedIssue } from '../src/ui/locale';

beforeEach(() => vi.stubGlobal('localStorage', { setItem: vi.fn() }));
afterEach(async () => {
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

const notice = (failure: HistoryImportFailure) => renderToStaticMarkup(<ErrorNote error={translatedHistoryIssue(failure)}/>);

it('keeps the exact English fallback and a machine key for a stale preview without saving', async () => {
  const save = vi.fn();
  const failure = await new HistoryReview().confirm('expired-review', defaultData(), save)
    .catch((error: unknown) => historyImportFailure('confirmHistory', error));
  expect(failure).toEqual({
    ok: false,
    error: 'This preview is out of date. Choose the file again.',
    errorKey: 'historyImport.previewExpired',
  });
  expect(save).not.toHaveBeenCalled();
  expect(notice(failure as HistoryImportFailure)).toContain('This preview is out of date. Choose the file again.');
  await chooseLanguage('zh-CN');
  expect(notice(failure as HistoryImportFailure)).toBe('<p class="error" role="alert">此预览已失效，请重新选择文件。</p>');
});

it('keeps an in-progress save protected and returns the other stable key', async () => {
  const review = new HistoryReview(), data = defaultData();
  const select = async () => ({
    chats: [{ id: 'import-demo', title: 'Example', updated: 1, mode: 'chat' as const, messages: [] }],
    duplicates: 0, skipped: 0, older: 0,
  });
  const preview = await review.choose('preview', data, select);
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  const confirmed = review.confirm(preview!.token!, data, () => pending);
  try {
    const failure = await review.choose('another', data, select).catch((error: unknown) => historyImportFailure('chooseHistory', error));
    expect(failure).toEqual({
      ok: false,
      error: 'Finish saving the current import first.',
      errorKey: 'historyImport.savePending',
    });
    await chooseLanguage('zh-CN');
    expect(notice(failure as HistoryImportFailure)).toContain('请等当前导入保存完成后再试。');
    expect(data.threads).toHaveLength(0);
  } finally {
    release();
    await confirmed;
  }
  expect(data.threads.map(chat => chat.id)).toEqual(['import-demo']);
});

it('uses the key, not the fallback text, and leaves older and unknown replies unchanged', async () => {
  const english = 'Open a window with saved history to import chats.';
  const known = historyImportFailure('chooseHistory', new HistoryImportProblem('historyImport.windowUnavailable'))!;
  expect(known).toEqual({ ok: false, error: english, errorKey: 'historyImport.windowUnavailable' });
  expect(notice(known)).toContain(english);
  await chooseLanguage('zh-CN');
  expect(notice({ ...known, error: 'Fallback wording may change.' })).toContain('请在可以查看已保存聊天记录的窗口中导入。');
  expect(notice({ ok: false, error: english })).toContain(english);
  expect(translatedIssue(english)).toBe(english);
  for (const key of ['historyImport.future', 'constructor', '__proto__']) {
    expect(notice({ ...known, errorKey: key as HistoryImportErrorKey })).toContain(english);
  }
});

it('does not add keys to other channels, ordinary errors, or lookalike objects', () => {
  const genuine = new HistoryImportProblem('historyImport.previewExpired');
  expect(genuine).not.toHaveProperty('code');
  for (const channel of ['cancelHistory', 'proposeChatExport', 'phoneHealth']) {
    expect(historyImportFailure(channel, genuine)).toBeUndefined();
  }
  expect(historyImportFailure('chooseHistory', new Error(genuine.message))).toBeUndefined();
  expect(historyImportFailure('confirmHistory', { errorKey: genuine.errorKey, error: 'untrusted detail' })).toBeUndefined();
  for (const key of ['historyImport.future', 'constructor', '__proto__']) {
    expect(historyImportFailure('confirmHistory', new HistoryImportProblem(key as HistoryImportErrorKey))).toBeUndefined();
  }
});
