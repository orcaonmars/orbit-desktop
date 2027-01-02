import { describe, expect, it } from 'vitest';
import type { Message, Thread } from '../src/shared';
import { chatSearch } from '../src/ui/chat-search';
import { toCsv } from '../src/ui/csv';
import { chatFileName, chatMarkdown } from '../src/chat-export';

const message = (id: string, text: string, role: Message['role'] = 'user'): Message => ({ id, role, text });
const thread = (id: string, title: string, messages: Message[] = [], extra: Partial<Thread> = {}): Thread =>
  ({ id, title, mode: 'chat', updated: 0, messages, ...extra });

describe('chatSearch', () => {
  it('returns nothing for an empty or blank query', () => {
    const chats = [thread('a', 'Anything')];
    expect(chatSearch(chats, '')).toEqual([]);
    expect(chatSearch(chats, '   ')).toEqual([]);
  });

  it('lists every archived chat for a bare archive filter', () => {
    const chats = [thread('a', 'Open'), thread('b', 'Old', [], { archived: true }), thread('c', 'Gone', [], { archived: true, temporary: true })];
    expect(chatSearch(chats, 'archived:').map(match => match.id)).toEqual(['b']);
    expect(chatSearch(chats, 'ARCHIVED:   ').map(match => match.id)).toEqual(['b']);
  });

  it('ignores case and surrounding spaces and keeps the original case in the snippet', () => {
    const [match] = chatSearch([thread('a', 'Notes', [message('m', 'Visit the Harbour Museum today')])], '  harbour MUSEUM ');
    expect(match.messageId).toBe('m');
    expect(match.snippet).toEqual({ before: 'Visit the ', match: 'Harbour Museum', after: ' today' });
  });

  it('skips tool messages and uses the first visible match', () => {
    const chat = thread('a', 'Notes', [
      message('tool', 'needle in output', 'tool'),
      message('first', 'a needle here', 'assistant'),
      message('second', 'another needle'),
    ]);
    expect(chatSearch([chat], 'needle')[0].messageId).toBe('first');
  });

  it('adds ellipses only where the snippet cuts the message', () => {
    const before = 'b'.repeat(60);
    const after = 'a'.repeat(60);
    const [match] = chatSearch([thread('a', 'T', [message('m', before + 'KEY' + after)])], 'key');
    expect(match.snippet!.before).toBe('…' + 'b'.repeat(42));
    expect(match.snippet!.match).toBe('KEY');
    expect(match.snippet!.after).toBe('a'.repeat(48) + '…');
    const [short] = chatSearch([thread('a', 'T', [message('m', 'b'.repeat(42) + 'KEY' + 'a'.repeat(48))])], 'key');
    expect(short.snippet!.before).toBe('b'.repeat(42));
    expect(short.snippet!.after).toBe('a'.repeat(48));
  });

  it('keeps surrogate pairs intact at snippet clip boundaries', () => {
    const hasLoneSurrogate = (value: string) =>
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);

    const exact = '🪐' + 'a'.repeat(41) + 'fare' + 'b'.repeat(47) + '🪐';
    const [exactMatch] = chatSearch([thread('a', 'T', [message('m', exact)])], 'fare');
    expect(exactMatch.snippet).toEqual({
      before: '🪐' + 'a'.repeat(41),
      match: 'fare',
      after: 'b'.repeat(47) + '🪐',
    });
    expect(hasLoneSurrogate(exactMatch.snippet!.before)).toBe(false);
    expect(hasLoneSurrogate(exactMatch.snippet!.after)).toBe(false);

    const clipped = 'xyz' + '🪐' + 'a'.repeat(41) + 'fare' + 'b'.repeat(47) + '🪐' + 'xyz';
    const [clippedMatch] = chatSearch([thread('b', 'T', [message('m', clipped)])], 'fare');
    expect(clippedMatch.snippet).toEqual({
      before: '…🪐' + 'a'.repeat(41),
      match: 'fare',
      after: 'b'.repeat(47) + '🪐…',
    });
    expect(hasLoneSurrogate(clippedMatch.snippet!.before)).toBe(false);
    expect(hasLoneSurrogate(clippedMatch.snippet!.after)).toBe(false);

    const untrimmed = '🪐 hello fare world 🪐';
    const [shortMatch] = chatSearch([thread('c', 'T', [message('m', untrimmed)])], 'fare');
    expect(shortMatch.snippet).toEqual({
      before: '🪐 hello ',
      match: 'fare',
      after: ' world 🪐',
    });
  });

  it('matches a title without a snippet', () => {
    expect(chatSearch([thread('a', 'Trip plan', [message('m', 'hello')])], 'trip')).toEqual([{ id: 'a', title: 'Trip plan' }]);
  });

  it('stops at fifty results', () => {
    const chats = Array.from({ length: 70 }, (_, index) => thread('c' + index, 'Match ' + index));
    const result = chatSearch(chats, 'match');
    expect(result).toHaveLength(50);
    expect(result[49].id).toBe('c49');
  });
});

describe('toCsv', () => {
  const table = (rows: (string | null)[][]) => ({ rows: rows.map(cells => ({ cells: cells.map(textContent => ({ textContent })) })) });

  it('writes an empty table and empty cells', () => {
    expect(toCsv(table([]))).toBe('');
    expect(toCsv(table([[]]))).toBe('');
    expect(toCsv(table([[null, '']]))).toBe(',');
  });

  it('quotes only cells that need it', () => {
    expect(toCsv(table([['plain', 'a,b', 'say "hi"', 'line\r\nbreak', 'cr\ronly', "it's"]])))
      .toBe('plain,"a,b","say ""hi""","line\r\nbreak","cr\ronly",it\'s');
  });

  it('joins rows with CRLF and keeps leading spaces', () => {
    expect(toCsv(table([['a', ' b'], ['1', '2']]))).toBe('a, b\r\n1,2');
  });
});

describe('chatMarkdown and chatFileName', () => {
  it('puts the title on one line and lists files before the text', () => {
    const chat = thread('a', 'First\r\nSecond', [
      { id: 'u', role: 'user', text: 'Read this', attachments: [{ name: 'notes.txt' } as never] },
      message('r', '', 'assistant'),
      message('t', 'ran', 'tool'),
    ]);
    expect(chatMarkdown(chat)).toBe('# First Second\n\n## You\n\nFiles:\n- notes.txt\n\nRead this\n\n## Pagoda\n\n## Workspace\n\nran\n');
  });

  it('makes a safe Windows file name', () => {
    expect(chatFileName('Plan: a/b <c>?')).toBe('Plan a b c.md');
    expect(chatFileName('   ')).toBe('orbit-chat.md');
    expect(chatFileName('***')).toBe('orbit-chat.md');
    expect(chatFileName('Ends with dots...')).toBe('Ends with dots.md');
    expect(chatFileName('CON')).toBe('orbit-chat.md');
    expect(chatFileName('com1.notes')).toBe('orbit-chat.md');
    expect(chatFileName('Console log')).toBe('Console log.md');
    expect(chatFileName('tab\there')).toBe('tab here.md');
    const long = chatFileName('x'.repeat(200));
    expect(long).toBe('x'.repeat(92) + '.md');
  });
});
