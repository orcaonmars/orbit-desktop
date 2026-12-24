import { describe, expect, it } from 'vitest';
import { replyWatch, restartNote, retryBaseMs, retryCapMs, retryDelayMs } from '../src/continuity-status';
import { historyNotice } from '../src/history-notice';
import { shouldShowWhatsNew, whatsNewDecision, whatsNewItems } from '../src/whats-new';

describe('continuity status edge cases', () => {
  it('doubles the retry wait up to the cap and clamps odd attempts', () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000, retryCapMs, retryCapMs]);
    expect(retryDelayMs(0)).toBe(retryBaseMs);
    expect(retryDelayMs(-3)).toBe(retryBaseMs);
    expect(retryDelayMs(2.9)).toBe(60_000);
    expect(retryDelayMs(1000)).toBe(retryCapMs);
  });

  it('stays quiet for an ordinary finished reply', () => {
    expect(replyWatch({ enabled: true, status: 'done', stallSeconds: 60 })).toBeUndefined();
    expect(replyWatch({ enabled: false, stallSeconds: 60 })).toBeUndefined();
  });

  it('describes streaming replies by whether watching is on', () => {
    expect(replyWatch({ enabled: false, status: 'streaming', restarts: 2, stallSeconds: 60 })?.label).toBe('Off');
    expect(replyWatch({ enabled: true, status: 'streaming', stallSeconds: 45 })?.detail).toContain('45 seconds');
    expect(replyWatch({ enabled: true, status: 'streaming', restarts: 1, stallSeconds: 45 })?.label).toBe('Restarted');
  });

  it('tells a restart note apart from a real error', () => {
    const restarted = replyWatch({ enabled: true, status: 'error', error: restartNote(30), retryInSeconds: 12, stallSeconds: 30 });
    expect(restarted).toMatchObject({ label: 'Restarted', tone: 'active' });
    expect(restarted?.detail).toMatch(/Retrying in 12 s\.$/);
    expect(replyWatch({ enabled: true, status: 'error', error: restartNote(30), stallSeconds: 90 })?.label).toBe('Needs you');
    expect(replyWatch({ enabled: true, status: 'error', stallSeconds: 30 })?.detail).toMatch(/try again/);
  });

  it('counts automatic steps and restarts in plain words', () => {
    expect(replyWatch({ enabled: true, status: 'done', continuation: 1, stallSeconds: 30 })?.detail).toBe('Finished after 1 automatic step.');
    expect(replyWatch({ enabled: true, status: 'done', continuation: 3, restarts: 2, stallSeconds: 30 })?.detail)
      .toBe('Finished after 3 automatic steps and 2 restarts.');
    expect(replyWatch({ enabled: true, status: 'done', restarts: 1, stallSeconds: 30 })?.detail).toBe('Finished after 1 restart.');
    expect(replyWatch({ enabled: true, status: 'done', pausedAtLimit: true, continuation: 4, stallSeconds: 30 })?.label).toBe('Needs you');
    expect(replyWatch({ enabled: true, status: 'cancelled', restarts: 1, stallSeconds: 30 })?.label).toBe('Stopped early');
  });
});

describe('history notice edge cases', () => {
  it('prefers the session-only warning over everything else', () => {
    expect(historyNotice({ unreadable: true, skippedChats: 3, settingsReset: true }, true)).toMatch(/won’t be saved/);
  });

  it('words skipped chats in singular and plural with and without reset settings', () => {
    expect(historyNotice({ skippedChats: 1, settingsReset: false })).toBe("1 saved chat couldn’t be read and was left out. A copy is kept on this PC.");
    expect(historyNotice({ skippedChats: 2, settingsReset: true })).toMatch(/^2 saved chats .* were left out, and some settings were reset\./);
  });

  it('covers unreadable files, reset settings alone and no problem at all', () => {
    expect(historyNotice({ unreadable: true, skippedChats: 0, settingsReset: false })).toMatch(/started fresh/);
    expect(historyNotice({ skippedChats: 0, settingsReset: true })).toMatch(/were reset/);
    expect(historyNotice({ skippedChats: 0, settingsReset: false })).toBeUndefined();
    expect(historyNotice(undefined)).toBeUndefined();
  });
});

describe("what's new edge cases", () => {
  it('shows only for a new minor or major version, not a patch', () => {
    expect(shouldShowWhatsNew('0.2.9', '0.3.0', true)).toBe(true);
    expect(shouldShowWhatsNew('0.3.0', '0.3.5', true)).toBe(false);
    expect(shouldShowWhatsNew('0.3.0', '1.0.0', false)).toBe(true);
    expect(shouldShowWhatsNew('0.4.0', '0.3.0', true)).toBe(false);
  });

  it('shows to upgraders with no record but not to fresh installs', () => {
    expect(shouldShowWhatsNew(undefined, '0.3.0', true)).toBe(true);
    expect(shouldShowWhatsNew(undefined, '0.3.0', false)).toBe(false);
    expect(shouldShowWhatsNew('garbage', '0.3.0', true)).toBe(true);
  });

  it('ignores malformed versions and accepts pre-release tags', () => {
    expect(shouldShowWhatsNew('0.2.0', '0.3', true)).toBe(false);
    expect(shouldShowWhatsNew('0.2.0', '01.3.0', true)).toBe(false);
    expect(shouldShowWhatsNew('0.2.0', '0.3.0-beta.1', true)).toBe(true);
    expect(shouldShowWhatsNew('0.2.0', '9'.repeat(20) + '.0.0', true)).toBe(false);
  });

  it('records the version when nothing is shown and it is newer', () => {
    expect(whatsNewDecision('0.3.0', '0.3.1', true, false)).toEqual({ show: false, record: '0.3.1' });
    expect(whatsNewDecision('0.3.1', '0.3.1', true, false)).toEqual({ show: false });
    expect(whatsNewDecision(undefined, '0.3.0', false, false)).toEqual({ show: false, record: '0.3.0' });
    expect(whatsNewDecision('0.2.0', '0.3.0', true, false)).toEqual({ show: true });
    expect(whatsNewDecision('0.2.0', '0.3.0', true, false, true)).toEqual({ show: false, record: '0.3.0' });
  });

  it('never shows or records in a session-only run or for a bad current version', () => {
    expect(whatsNewDecision('0.2.0', '0.3.0', true, true)).toEqual({ show: false });
    expect(whatsNewDecision('0.2.0', 'dev', true, false)).toEqual({ show: false });
  });

  it('has short, non-empty items', () => {
    for (const [title, body] of whatsNewItems) {
      expect(title.length).toBeGreaterThan(0);
      expect(body.endsWith('.')).toBe(true);
    }
  });
});
