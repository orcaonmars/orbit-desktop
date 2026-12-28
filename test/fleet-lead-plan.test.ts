import { expect, it } from 'vitest';
import { doneText, readDone } from '../src/main/fleet/lead-plan';

const reply = (...done: unknown[]) => JSON.stringify({ tasks: done.map(item => item === undefined ? { name: 'x' } : { name: 'x', done: item }) });

it('reads what finished means for each task, in task order', () => {
  expect(readDone(reply(['receipt.ts exports formatTotal'], undefined, ['  A test covers\tan empty cart ']), ['build', 'scout', 'test']))
    .toEqual([['receipt.ts exports formatTotal'], [], ['A test covers an empty cart']]);
});

it('refuses a task that changes files without a finish line, instead of making one up', () => {
  expect(() => readDone(reply(undefined), ['build'])).toThrow('task 1 needs "done"');
  expect(() => readDone(reply([]), ['test'])).toThrow('task 1 needs "done"');
  expect(() => readDone(reply(['a', 'b', 'c', 'd']), ['build'])).toThrow('task 1 needs "done"');
  expect(() => readDone(reply([1]), ['build'])).toThrow('task 1 needs "done"');
  expect(() => readDone(reply(['ok'], ['Same', 'same']), ['build', 'build'])).toThrow('task 2 has an empty or repeated');
  expect(() => readDone(reply(['\u0007']), ['build'])).toThrow('task 1 has an empty or repeated');
});

it('lets a scout give a finish line too, and cuts long points', () => {
  expect(readDone(reply(['Lists the entry points']), ['scout'])).toEqual([['Lists the entry points']]);
  expect(readDone(reply(['x'.repeat(500)]), ['build'])[0][0]).toHaveLength(200);
});

it('writes the finish line as a short list, and nothing without one', () => {
  expect(doneText(['One', 'Two'])).toBe('Done when:\n- One\n- Two');
  expect(doneText([])).toBe('');
  expect(doneText()).toBe('');
});
