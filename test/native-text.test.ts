import { afterEach, describe, expect, it } from 'vitest';
import { mainProblemMessage, rendererGoneMessage, rendererUnresponsiveMessage, saveErrorMessage } from '../src/friendly-error';
import { nativeText, setNativeLanguage } from '../src/main/native-text';

describe('native menus and dialogs', () => {
  afterEach(() => setNativeLanguage('en'));

  it('stays English until the window reports a language', () => {
    expect(nativeText('Restart to update')).toBe('Restart to update');
    expect(nativeText('Pagoda Drive · {0}', 'Idle')).toBe('Pagoda Drive · Idle');
  });

  it('follows Simplified Chinese and keeps names verbatim', () => {
    setNativeLanguage('zh-CN');
    expect(nativeText('Restart to update')).toBe('重启以更新');
    expect(nativeText('Pagoda Drive · {0}', nativeText('Idle'))).toBe('Pagoda Drive · 空闲');
    expect(nativeText('Drive stopped at the {0}-minute limit.', '30')).toBe('已达到 30 分钟的时限，Drive 已停止。');
    expect(nativeText('Drive stopped. Repeated attempts ran without visible progress.')).toBe('Drive 已停止。多次尝试后，窗口仍没有可见进展。');
    expect(nativeText('This sends a masked screenshot and short control labels to {0}. No typing or clicking. Only the question and answer are saved in this chat.', 'Claude'))
      .toContain('Claude');
    for (const english of [mainProblemMessage, rendererGoneMessage(), rendererGoneMessage('oom'), rendererUnresponsiveMessage,
      saveErrorMessage({ code: 'ENOSPC' }), saveErrorMessage({ code: 'EPERM' }), saveErrorMessage({ code: 'ELOCKED' }), saveErrorMessage(new Error('x'))]) {
      expect(nativeText(english)).not.toBe(english);
      expect(nativeText(english).replaceAll('Pagoda', '')).not.toMatch(/[A-Za-z]/);
    }
    for (const text of ['Should Pagoda check for updates?', 'Don’t check', 'Check for updates',
      'Pagoda had a problem last time. Send a report?', 'Don’t send', 'Report on GitHub', 'Send by email']) expect(nativeText(text)).not.toBe(text);
    expect(nativeText('Some provider detail')).toBe('Some provider detail');
  });

  it('accepts only the language enum', () => {
    expect(() => setNativeLanguage('fr')).toThrow();
    expect(() => setNativeLanguage({ toString: () => 'zh-CN' })).toThrow();
  });
});
