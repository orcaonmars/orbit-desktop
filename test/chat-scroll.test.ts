import { describe, expect, it } from 'vitest';
import { shouldShowJumpToLatest } from '../src/ui/chat-scroll';

describe('long chat scroll navigation', () => {
  it('stays hidden on empty chats and content shorter than the viewport', () => {
    expect(shouldShowJumpToLatest({ scrollHeight: 600, clientHeight: 600, scrollTop: 0 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: 1800, clientHeight: 600, scrollTop: 0 }, false)).toBe(false);
  });
  it('appears only when meaningful content is below the user', () => {
    expect(shouldShowJumpToLatest({ scrollHeight: 1800, clientHeight: 600, scrollTop: 1000 }, true)).toBe(true);
    expect(shouldShowJumpToLatest({ scrollHeight: 1800, clientHeight: 600, scrollTop: 1080 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: 1800, clientHeight: 600, scrollTop: 1200 }, true)).toBe(false);
  });
  it('ignores invalid geometry without throwing or presenting a misleading control', () => {
    expect(shouldShowJumpToLatest({ scrollHeight: Number.NaN, clientHeight: 600, scrollTop: 0 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: 1800, clientHeight: 600, scrollTop: Infinity }, true)).toBe(false);
  });
});
