import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import ReplyMarkdown, { wordsOf } from '../src/ui/reply-markdown';
import { streamingBlocks } from '../src/ui/streaming';

describe('words of a reply being written', () => {
  const words = (text: string) => [...renderToStaticMarkup(createElement(ReplyMarkdown, { words: true, children: text })).matchAll(/<span class="word">([^<]*)<\/span>/g)].map(match => match[1]);

  it('cuts at spaces, and Chinese where a word ends, without losing a character', () => {
    expect(wordsOf('Low tide, at six.')).toEqual(['Low', ' ', 'tide,', ' ', 'at', ' ', 'six.']);
    const chinese = '潮水在六点退去。';
    expect(wordsOf(chinese).join('')).toBe(chinese);
    expect(wordsOf(chinese).length).toBeGreaterThan(3);
    expect(wordsOf(chinese).length).toBeLessThan(chinese.length);
  });

  it('leaves code and tables whole, and a finished reply alone', () => {
    expect(words('Use **low tide** and `a b`.')).toEqual(['Use', 'low', 'tide', 'and', '.']);
    expect(words('```\none two\n```')).toEqual([]);
    expect(words('| A b |\n| --- |\n| c d |')).toEqual([]);
    expect(renderToStaticMarkup(createElement(ReplyMarkdown, { children: 'Low tide' }))).toBe('<p>Low tide</p>');
  });
});

const preview = (text: string) => streamingBlocks(text).join('\n\n');

describe('incremental reply preview', () => {
  it('keeps a trailing word at its final width, without withholding ideographs or long identifiers', () => {
    expect(preview('Leave the city lig')).toBe('Leave the city');
    expect(preview('Leave the city lights ')).toBe('Leave the city lights');
    expect(preview('観測地')).toBe('観測地');
    expect(preview('x'.repeat(5000))).toHaveLength(5000);
  });
  it('does not flash link destinations, formatting markers or bullets', () => {
    for (const tail of ['**a very ', '**a very clear*', '[chart](https://', '`f(x) + ', '*a very ', '\n\n### ', '\n\n-']) {
      expect(preview('Sky ' + tail)).toBe('Sky');
    }
    expect(preview('Sky **above us** and `star` plus [chart](#sky) now')).toBe('Sky **above us** and `star` plus [chart](#sky)');
  });
  it('reveals a table after its separator, then one complete row at a time', () => {
    const p = 'A short list.\n\n';
    const header = '| Time | Target |\n| --- | --- |\n';
    for (let length = 0; length < header.length; length++) {
      expect(preview(p + header.slice(0, length))).toBe('A short list.');
    }
    expect(preview(p + header + '| 8 pm | Mo')).toBe((p + header).trim());
    expect(preview(p + header + '| 8 pm | Moon |\n| 9')).toBe(p + header + '| 8 pm | Moon |');
  });
  it('keeps a code fence together through blank lines and partial markers', () => {
    expect(streamingBlocks('A\n\n```ty')).toEqual(['A']);
    const code = '```ts\nconst first = 1;\n\nconst second = 2;';
    expect(streamingBlocks('A\n\n' + code + '\n``')).toEqual(['A', code]);
    expect(streamingBlocks('A\n\n' + code + '\n```\n\nNext par')).toEqual(['A', code + '\n```', 'Next']);
    expect(preview('~~~\n| a| b\n#')).toBe('~~~\n| a| b\n#');
  });
  it('leaves completed paragraphs identical as later words arrive', () => {
    const prefix = 'Watch the moon.\n\nLook north.\n\n';
    for (const tail of ['S', 'Slowly ', 'Slowly open ', 'Slowly open the window.']) {
      expect(streamingBlocks(prefix + tail).slice(0, 2)).toEqual(['Watch the moon.', 'Look north.']);
    }
  });
});
