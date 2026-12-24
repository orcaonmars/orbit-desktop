import { describe, expect, it } from 'vitest';
import { waitSpoken, waitText } from '../src/ui/waiting';

describe('waiting for the first word', () => {
  it('shows nothing in the first second, then the word, then the seconds', () => {
    expect([0, 1, 2, 3, 12].map(waitText)).toEqual([undefined, 'Thinking', 'Thinking', 'Thinking for 3 s', 'Thinking for 12 s']);
  });

  it('says it is still working once in every five seconds', () => {
    const said = Array.from({ length: 16 }, (_, second) => waitSpoken(second));
    expect(said.slice(0, 5)).toEqual(['', '', '', '', '']);
    expect(said.filter((text, index) => index && text !== said[index - 1])).toHaveLength(3);
    expect(new Set(said.slice(5).map(text => text.trim()))).toEqual(new Set(['Still working']));
  });
});
