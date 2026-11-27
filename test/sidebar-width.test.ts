import { describe, expect, it } from 'vitest';
import { clampSidebarWidth, SIDEBAR_DEFAULT } from '../src/ui/sidebar-width';
import { decodeHistory, defaultData } from '../src/main/history-codec';

describe('resizable persistent navigation', () => {
  it('keeps the width within safe bounds and preserves a readable chat area', () => {
    expect(clampSidebarWidth(100, 1400)).toBe(220);
    expect(clampSidebarWidth(300, 1400)).toBe(300);
    expect(clampSidebarWidth(900, 1400)).toBe(420);
    expect(clampSidebarWidth(410, 900)).toBe(410);
    expect(clampSidebarWidth(410, 800)).toBe(368);
    expect(clampSidebarWidth(Number.NaN, 1400)).toBe(SIDEBAR_DEFAULT);
  });
  it('roundtrips valid saved widths without altering conversations', () => {
    const saved = { ...defaultData(), sidebarWidth: 348 };
    const result = decodeHistory(JSON.stringify(saved));
    expect(result.data.sidebarWidth).toBe(348);
    expect(result.problem).toBeUndefined();
  });
  it('rejects tampered saved widths and falls back to default', () => {
    for (const invalid of [-100, 200, 1000, '360', null]) {
      const result = decodeHistory(JSON.stringify({ ...defaultData(), sidebarWidth: invalid }));
      expect(result.data.sidebarWidth).toBeUndefined();
      expect(result.problem?.settingsReset).toBe(true);
    }
  });
});
