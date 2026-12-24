import { describe, expect, it } from 'vitest';
import type { Attachment } from '../src/shared';
import { defaultReplyStyle, systemPrompt } from '../src/main/system-prompt';
import { greeting } from '../src/ui/horizon';

const at = (hour: number, minute = 0) => new Date(2026, 0, 15, hour, minute);

describe('systemPrompt', () => {
  it('is only the reply style when nothing else is given', () => {
    expect(systemPrompt({})).toBe(defaultReplyStyle);
  });

  it('skips empty parts and keeps the order of the rest', () => {
    const prompt = systemPrompt({
      persona: 'PERSONA', personal: { name: 'N', about: '', reply: 'REPLY' }, instructions: 'INSTRUCTIONS',
      thread: 'THREAD', useMemory: true, memory: [],
    });
    expect(prompt).toBe([defaultReplyStyle, 'PERSONA', 'REPLY', 'INSTRUCTIONS', 'THREAD'].join('\n\n'));
    expect(prompt).not.toContain('Memory:');
  });

  it('lists memory only when it is on and the chat is saved', () => {
    const memory = [{ id: '1', text: 'first', created: 0 }, { id: '2', text: 'second', created: 0 }];
    expect(systemPrompt({ memory, useMemory: true })).toContain('Memory:\n- first\n- second');
    expect(systemPrompt({ memory })).not.toContain('Memory:');
    expect(systemPrompt({ memory, useMemory: true, temporary: true })).not.toContain('Memory:');
  });

  it('wraps files with an escaped name and their page count', () => {
    const file = { name: 'a "b" <c> & d.pdf', pages: 3 } as Attachment;
    const prompt = systemPrompt({ files: [{ file, text: 'body' }, { file: { name: 'n.txt' } as Attachment, text: 'two' }] });
    expect(prompt).toContain('<file name="a &quot;b&quot; &lt;c&gt; &amp; d.pdf" pages="3">\nbody\n</file>\n\n<file name="n.txt">\ntwo\n</file>');
  });
});

describe('greeting', () => {
  it('changes at the hour boundaries', () => {
    expect(greeting(at(4, 59))).toBe('Still up?');
    expect(greeting(at(5))).toBe('Good morning');
    expect(greeting(at(11, 59))).toBe('Good morning');
    expect(greeting(at(12))).toBe('Good afternoon');
    expect(greeting(at(17, 59))).toBe('Good afternoon');
    expect(greeting(at(18))).toBe('Good evening');
    expect(greeting(at(22, 59))).toBe('Good evening');
    expect(greeting(at(23))).toBe('Still up?');
  });

  it('uses only the first word of a name and ignores a blank one', () => {
    expect(greeting(at(9), '  Orbit   Demo ')).toBe('Good morning, Orbit');
    expect(greeting(at(9), '   ')).toBe('Good morning');
    expect(greeting(at(9), '')).toBe('Good morning');
    expect(greeting(at(9), 'Orbit\tDemo')).toBe('Good morning, Orbit');
  });
});
