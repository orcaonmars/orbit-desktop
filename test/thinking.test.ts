import { expect, it } from 'vitest';
import { ThinkingSplitter } from '../src/main/thinking';

function collect(chunks: string[]) {
  const split = new ThinkingSplitter();
  const result = [...chunks.map(chunk => split.push(chunk)), split.finish()];
  return {
    thinking: result.map(chunk => chunk.thinking).join(''),
    answer: result.map(chunk => chunk.answer).join(''),
  };
}

it.each([
  [['<thi', 'nk>first', '</th', 'ink>Done'], 'first', 'Done'],
  [['<thinking>', 'step', '</thinking>', 'Next'], 'step', 'Next'],
  [['plain', ' answer'], '', 'plain answer'],
  [['Answer <think>this stays</think>'], '', 'Answer <think>this stays</think>'],
  [['<think>work', '</thi'], 'work</thi', ''],
  [['<thi'], '', '<thi'],
])('splits only leading reasoning tags across chunks', (chunks, thinking, answer) => {
  expect(collect(chunks)).toEqual({ thinking, answer });
});

it('streams a native reasoning field without changing tag detection', () => {
  const split = new ThinkingSplitter();
  expect(split.push('', 'first')).toEqual({ thinking: 'first', answer: '' });
  expect(split.push('reply', ' second')).toEqual({ thinking: ' second', answer: 'reply' });
});
