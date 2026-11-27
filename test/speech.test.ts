import { expect, it } from 'vitest';
import { localVoice, speakable } from '../src/ui/speech';

it('speaks readable Markdown while omitting code blocks, tables and link destinations', () => {
  const code = String.fromCharCode(96);
  const fence = code.repeat(3);
  const markdown = [
    '# Heading', '', 'Read **the guide** and [the link](https://example.invalid). Try ' + code + 'foo' + code + '.',
    '', fence + 'js', 'const hidden = true;', fence, '', '| A | B |', '| --- | --- |', '| This | That |',
  ].join('\n');
  expect(speakable(markdown)).toBe('Heading\nRead the guide and the link. Try foo.\ncode block omitted\ntable omitted');
});

it('selects only local voices even if a remote voice has a closer language', () => {
  const remote = { localService: false, lang: 'en-US' } as SpeechSynthesisVoice;
  const local = { localService: true, lang: 'en-CA' } as SpeechSynthesisVoice;
  expect(localVoice([remote, local], 'en-US')).toBe(local);
  expect(localVoice([remote], 'en-US')).toBeUndefined();
});
