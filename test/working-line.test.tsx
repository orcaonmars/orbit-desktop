import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RunStep } from '../src/shared';
import { elapsedText, nextLine, spoken, WorkedFor, workingTitle, wordsStay, type Line, type Run } from '../src/ui/working-line';

const step = (name: RunStep['name'], params: Record<string, string | number> = {}, count = 1) => ({ name, params, count });
/** Everything the line shows from `from` to `to`, one look every 100 ms. */
const watch = (run: Run | undefined, from: number, to: number, line?: Line, at?: (now: number) => void) => {
  const seen: { now: number; words?: string }[] = [];
  for (let now = from; now <= to; now += 100) {
    at?.(now);
    line = nextLine(line, run, now);
    const words = line?.shown ? line.words : undefined;
    if (seen.at(-1)?.words !== words || !seen.length) seen.push({ now, words });
  }
  return { line, seen };
};

describe('the working line', () => {
  it('names each step in the present tense', () => {
    expect(workingTitle(step('read_file', { path: 'guide.md' }))).toBe('Reading guide.md');
    expect(workingTitle(step('read_file', { path: 'guide.md' }, 3))).toBe('Reading 3 files');
    expect(workingTitle(step('run_command', { command: 'npm test' }))).toBe('Running npm test');
    expect(workingTitle(step('search_files', { pattern: 'tide', path: 'docs' }))).toBe('Searching for “tide” in docs');
    expect(workingTitle(step('list_files', { path: '.' }))).toBe('Listing the folder');
    expect(workingTitle(step('browse_page', { url: 'https://example.com/a' }))).toBe('Opening example.com');
    expect(workingTitle(step('browser_action', { action: 'click', label: '[3] button "Search"' }))).toBe('Clicking “Search”');
    expect(workingTitle(step('mcp__docs__find', { server: 'docs', tool: 'find' }))).toBe('Using docs · find');
  });

  it('writes the time so its width only changes with a new unit', () => {
    expect([3000, 59_999, 65_000, 3_723_000].map(elapsedText)).toEqual(['3s', '59s', '1m 05s', '1h 02m 03s']);
    expect(renderToStaticMarkup(<WorkedFor ms={125_000}/>)).toBe('<p class="worked-for">Worked for 2m 5s</p>');
  });

  it('waits 0.3 s, and then stays at least 0.5 s', () => {
    expect(watch({}, 0, 200).seen).toEqual([{ now: 0, words: undefined }]);
    const { line, seen } = watch({}, 0, 300);
    expect(seen.at(-1)).toEqual({ now: 300, words: 'Thinking' });
    expect(watch(undefined, 400, 1000, line).seen).toEqual([{ now: 400, words: 'Thinking' }, { now: 800, words: undefined }]);
    // A run that ends before it was shown never shows.
    expect(watch(undefined, 200, 1000, watch({}, 0, 100).line).seen).toEqual([{ now: 200, words: undefined }]);
  });

  it('changes its words at most every 3.5 s, and says a finished step in the past tense', () => {
    const run: Run = {};
    const { seen } = watch(run, 0, 15_000, undefined, now => {
      if (now === 1000) run.step = step('list_files');
      if (now === 1100) run.step = step('run_command', { command: 'npm test' });
      if (now === 5000) run.step = { ...run.step!, ended: 5000 };
      if (now === 12_000) run.wrote = 12_000;
    });
    expect(seen).toEqual([{ now: 0, words: undefined }, { now: 300, words: 'Thinking' }, { now: 3800, words: 'Running npm test' },
      { now: 7300, words: 'Ran npm test' }, { now: 10_800, words: 'Thinking' }, { now: 14_300, words: 'Writing' }]);
    expect(seen.slice(2).every((item, index) => item.now - seen[index + 1].now >= wordsStay)).toBe(true);
  });

  it('goes on counting after an approval, without the wait', () => {
    expect(watch({ before: 60_000 }, 1_000_000, 1_004_000).line!.ms).toBe(64_000);
  });

  it('says a step once and keeps saying that the work goes on', () => {
    const line = (ms: number, words = 'Thinking') => spoken({ run: {}, began: 0, words, since: 0, ms });
    const said = Array.from({ length: 16 }, (_, second) => line(second * 1000));
    expect(said.slice(0, 5)).toEqual(['', '', '', '', '']);
    expect(said.filter((text, index) => index && text !== said[index - 1])).toHaveLength(3);
    expect(new Set(said.slice(5).map(text => text.trim()))).toEqual(new Set(['Still working']));
    expect(line(20_000, 'Running npm test')).toBe('Running npm test');
  });
});
