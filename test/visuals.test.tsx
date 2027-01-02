import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { defaultReplyStyle } from '../src/main/system-prompt';
import { taskToolInMode } from '../src/main/task-policy';
import { parseTool, toolDefinitions, visualTool } from '../src/main/tools';
import { visualCsp, visualPage } from '../src/main/visual-page';
import { permissionFor } from '../src/preferences';
import { codeCanvases } from '../src/ui/canvas-content';
import { readVisualReport } from '../src/ui/visual-block';
import { readVisual, visualFence, visualLimit, visualTitle } from '../src/visual';

vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, readFile: vi.fn(async (path: string, ...rest: [BufferEncoding]) => {
    const script = /visual[\\/](\w+)[\\/]index\.js$/.exec(String(path));
    return script ? 'let ' + script[1] + ' = 1;' : real.readFile(path, ...rest);
  }) };
});
const samples = (await readFile('test/fixtures/visuals.md', 'utf8')).replace(/\r/g, '');

describe('what a model may send', () => {
  const good = { title: 'A pendulum', html: '<p>Hi</p>' };
  it('takes a title, a page and libraries from the list', () => {
    expect(readVisual(good)).toEqual({ ...good, libraries: [] });
    expect(readVisual({ ...good, title: ' A pendulum ', libraries: ['three', 'three', 'katex'] })).toEqual({ ...good, libraries: ['three', 'katex'] });
    expect(readVisual({ ...good, html: 'a'.repeat(visualLimit) })).toHaveProperty('html');
  });
  it.each([
    [{ ...good, title: '' }, 'title'], [{ ...good, title: 'a'.repeat(81) }, 'title'], [{ title: 'A' }, 'html'], [{ ...good, html: ' ' }, 'html'],
    [{ ...good, html: 'a'.repeat(visualLimit + 1) }, '257 KiB. The limit is 256 KiB'], [{ ...good, html: '钟'.repeat(visualLimit / 3 + 1) }, 'The limit is 256 KiB'],
    [{ ...good, libraries: ['jquery'] }, 'can only be chart.js, three, katex'], [{ ...good, libraries: 'three' }, 'can only be'], [{ ...good, url: 'x' }, 'Unknown argument url'],
    [undefined, 'title'], [[], 'title'],
  ])('tells the model what is wrong instead of ending the task: %#', (args, reason) => {
    expect(readVisual(args)).toEqual({ problem: expect.stringContaining(reason) });
    const call = parseTool('', [{ id: 'a', name: 'render_visualization', arguments: JSON.stringify(args ?? null) }], ['render_visualization']);
    expect(call).toEqual({ name: 'render_visualization', callId: 'a', params: { problem: expect.stringContaining(reason) } });
  });
  it('is offered in tasks without an approval, and can be turned off', () => {
    expect(toolDefinitions('plan', 3, [visualTool]).at(-1)!.function.name).toBe('render_visualization');
    for (const mode of ['plan', 'act'] as const) expect(taskToolInMode(mode, 'render_visualization')).toBe(true);
    expect(taskToolInMode('chat', 'render_visualization')).toBe(false);
    expect(permissionFor(undefined, 'render_visualization')).toBe('allow');
    expect(permissionFor({ policy: { render_visualization: 'deny' } }, 'render_visualization')).toBe('deny');
    expect(() => parseTool('', [{ id: 'a', name: 'render_visualization', arguments: JSON.stringify(good) }], ['read_file'])).toThrow('unavailable tool');
  });
  it('is taught in fewer than 600 tokens', () => {
    // Four characters a token is a low guess for English and JSON, so three leaves room.
    const taught = JSON.stringify(toolDefinitions('chat', 1, [visualTool])).length + defaultReplyStyle.split('\n').find(line => line.includes('```html visual'))!.length;
    expect(taught / 3).toBeLessThan(600);
  });
});

describe('a visual in a reply', () => {
  it('is an html block with the word visual, and the libraries it names', () => {
    expect(visualFence('html', 'visual')).toEqual([]);
    expect(visualFence('HTML', ' Visual three, chart.js jquery three')).toEqual(['three', 'chart.js']);
    for (const [language, meta] of [['html', undefined], ['html', 'index.html'], ['html', 'visuals'], ['js', 'visual'], ['html', 'my visual']] as const) expect(visualFence(language, meta)).toBeUndefined();
    expect(visualTitle('<p>1</p><title> A \n pendulum </title>')).toBe('A pendulum');
    expect(visualTitle('<p>1</p>')).toBeUndefined();
  });
  it('stays out of Canvas, which has none of its libraries', () => {
    expect(codeCanvases(samples)).toEqual([]);
    expect(codeCanvases('```html\n<p>1</p>\n```')).toHaveLength(1);
  });
});

describe('the page of a visual', () => {
  it('has no way to an address, and only the libraries that were asked for', async () => {
    const { body, csp } = await visualPage('<p id="mine">Hi</p>', ['three']);
    expect(csp).toBe(visualCsp);
    const rules = new Map(csp.split('; ').map(rule => [rule.split(' ')[0], rule.split(' ').slice(1).join(' ')]));
    expect(rules.get('default-src')).toBe("'none'");
    expect(rules.get('connect-src')).toBe("'none'");
    expect(csp).not.toMatch(/https?:|\*|unsafe-eval|'self'/);
    expect(body).toContain('let three = 1;');
    expect(body).not.toContain('let katex');
    expect(body.indexOf('let frame')).toBeLessThan(body.indexOf('let three'));
    // The page knows how many lines stand above the visual, so a mistake gets its own line number.
    const above = Number(/data-line="(\d+)"/.exec(body)![1]);
    expect(body.split('\n')[above]).toBe('<p id="mine">Hi</p>');
  });
  it('refuses a visual over the limit', async () => {
    await expect(visualPage('a'.repeat(visualLimit + 1), [])).rejects.toThrow('too large');
  });
});

describe('what a visual tells Pagoda', () => {
  it('is checked and cut to size', () => {
    expect(readVisualReport({ orbitVisual: 'ready', extra: 1 })).toEqual({ is: 'ready' });
    expect(readVisualReport({ orbitVisual: 'height', height: 5 })).toEqual({ is: 'height', height: 120 });
    expect(readVisualReport({ orbitVisual: 'height', height: 5000.2 })).toEqual({ is: 'height', height: 720 });
    expect(readVisualReport({ orbitVisual: 'problem', problem: { message: 'x is not\ndefined', line: 3 } })).toEqual({ is: 'problem', problem: { message: 'x is not defined', line: 3 } });
    expect(readVisualReport({ orbitVisual: 'ask', text: ' Why?‮\n\nNow ' })).toEqual({ is: 'ask', text: 'Why? Now' });
    expect(readVisualReport({ orbitVisual: 'ask', text: 'a'.repeat(9000) })).toEqual({ is: 'ask', text: 'a'.repeat(500) });
    for (const data of [null, 'ask', { orbitVisual: 'send', text: 'x' }, { orbitVisual: 'ask', text: ' ' }, { orbitVisual: 'ask', text: {} }, { orbitVisual: 'height', height: NaN }, { orbitVisual: 'problem' }]) {
      expect(readVisualReport(data)).toBeUndefined();
    }
  });
});
