import { renderToStaticMarkup } from 'react-dom/server';
import { renderReady } from './render-ready';
import { describe, expect, it } from 'vitest';
import type { Connection, Thread } from '../src/shared';
import { ChangePreview } from '../src/ui/diff';
import { BranchArrows, CopyMessage, RetryMenu } from '../src/ui/message-actions';
import { fleetKeys } from '../src/ui/fleet-shortcuts';
import ShortcutsSheet from '../src/ui/shortcuts-sheet';
import { shortcuts } from '../src/ui/shortcuts';
import { TaskControls } from '../src/ui/task-controls';
import { ContextFull, ContextRing, contextPercent, StepStatus } from '../src/ui/utility-panels';
import { Icon, iconName, Mark, OrbitIndicator, RenderMessage, ThoughtLine } from '../src/ui/visuals';

const shortcutRows = Object.values(shortcuts).flatMap(({ keys, label }) => keys.map(name => [name, label] as const));

const count = (html: string, needle: string) => html.split(needle).length - 1;
const nothing = () => {};

describe('ChangePreview', () => {
  it('labels a new file and shows every added line with numbers', () => {
    const html = renderToStaticMarkup(<ChangePreview changes={[{ path: 'src/new.ts', before: null, after: 'one\ntwo\n' }]}/>);
    expect(html).toContain('<strong role="heading" aria-level="3">src/new.ts</strong><span>New file</span>');
    expect(html).toContain('(file does not exist)');
    expect(count(html, 'aria-label="added line"')).toBe(4);
    expect(count(html, 'aria-label="removed line"')).toBe(0);
  });

  it('labels a removed file and an edit separately', () => {
    const html = renderToStaticMarkup(<ChangePreview changes={[
      { path: 'gone.txt', before: 'bye', after: null },
      { path: 'edit.txt', before: 'a\nb\nc', after: 'a\nB\nc' },
    ]}/>);
    expect(html).toContain('<strong role="heading" aria-level="3">gone.txt</strong><span>Remove file</span>');
    expect(html).toContain('<strong role="heading" aria-level="3">edit.txt</strong><span>Edit</span>');
    // Inline and side by side: one removal per view for the deleted file and the edit.
    expect(count(html, 'aria-label="removed line"')).toBe(4);
    expect(count(html, 'aria-label="added line"')).toBe(2);
    expect(html).toContain('>B<');
  });

  it('treats Windows line endings like plain ones', () => {
    const html = renderToStaticMarkup(<ChangePreview changes={[{ path: 'crlf.txt', before: 'x\r\ny\r\n', after: 'x\r\nz\r\n' }]}/>);
    expect(html).not.toContain('\r');
    expect(html).toContain('>z<');
    expect(count(html, 'aria-label="added line"')).toBe(2);
  });

  it('shows an empty marker for an emptied file and escapes markup in content', () => {
    const html = renderToStaticMarkup(<ChangePreview changes={[{ path: 'a.html', before: '<b>x</b>', after: '' }]}/>);
    expect(html).toContain('(empty file)');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });

  it('renders nothing but the list for no changes', () => {
    expect(renderToStaticMarkup(<ChangePreview changes={[]}/>)).toBe('<div class="diff-list"></div>');
  });
});

describe('ShortcutsSheet', () => {
  it('lists every shortcut once with its keys', () => {
    const html = renderToStaticMarkup(<ShortcutsSheet close={nothing}/>);
    expect(html).toContain('aria-label="Keyboard shortcuts"');
    expect(count(html, '<kbd>')).toBe(shortcutRows.length + Object.keys(fleetKeys).length);
    for (const { keys, label } of [...Object.values(shortcuts), ...Object.values(fleetKeys)]) expect(html).toContain('<dt>' + label + '</dt><dd>' + keys.map(name => '<kbd>' + name + '</kbd>').join('') + '</dd>');
  });
});

describe('message actions', () => {
  it('hides branch arrows for a single version', () => {
    expect(renderToStaticMarkup(<BranchArrows siblings={['a']} id="a" onMove={nothing} disabled={false}/>)).toBe('');
  });

  it('disables the previous arrow on the first version and the next arrow on the last', () => {
    const first = renderToStaticMarkup(<BranchArrows siblings={['a', 'b', 'c']} id="a" onMove={nothing} disabled={false}/>);
    expect(first).toContain('Version 1 of 3');
    expect(first).toMatch(/aria-label="Previous version"[^>]*disabled/);
    expect(first).not.toMatch(/aria-label="Next version"[^>]*disabled/);
    const last = renderToStaticMarkup(<BranchArrows siblings={['a', 'b', 'c']} id="c" onMove={nothing} disabled={false}/>);
    expect(last).toContain('<span>3 / 3</span>');
    expect(last).toMatch(/aria-label="Next version"[^>]*disabled/);
    const busy = renderToStaticMarkup(<BranchArrows siblings={['a', 'b', 'c']} id="b" onMove={nothing} disabled/>);
    expect(count(busy, 'disabled=""')).toBe(2);
  });

  it('starts the copy button in its plain state', () => {
    const html = renderToStaticMarkup(<CopyMessage text="secret-free text"/>);
    expect(html).toContain('aria-label="Copy"');
    expect(html).not.toContain('secret-free text');
  });

  it('offers retry choices and disables model choices without a connection', () => {
    const html = renderToStaticMarkup(<RetryMenu retry={nothing} compare={nothing} disabled={false}/>);
    for (const label of ['Try again', 'Try with another model', 'Compare with another model', 'Shorter', 'Longer']) expect(html).toContain(label);
    expect(count(html, 'disabled=""')).toBe(2);
    const connection = { id: 'c', kind: 'lmstudio', name: 'Local', url: 'http://127.0.0.1:1234', model: 'm' } as Connection;
    const ready = renderToStaticMarkup(<RetryMenu connection={connection} retry={nothing} compare={nothing} disabled={false}/>);
    expect(count(ready, 'disabled=""')).toBe(0);
    expect(ready).not.toContain('Loading models');
  });
});

describe('TaskControls', () => {
  const thread = (mode: Thread['mode'], extra: Partial<Thread> = {}): Thread =>
    ({ id: 't', title: 'T', mode, updated: 1, messages: [], ...extra });
  const local = { id: 'c', kind: 'lmstudio', name: 'Local', url: 'http://127.0.0.1:1234', model: 'local-model' } as Connection;

  it('keeps plain chat to model and reply settings', () => {
    const html = renderToStaticMarkup(<TaskControls thread={thread('chat')} connection={local} close={nothing} save={nothing} reads={false}/>);
    expect(html).toContain('<h2>Chat controls</h2>');
    expect(html).not.toContain('Planning model');
    expect(html).not.toContain('Tool permissions');
    expect(html).toContain('Reasoning effort');
    expect(html).toContain('Current model · local-model');
    expect(html).toContain('Search the web<input type="checkbox" disabled=""');
    expect(html).toContain('Local and custom servers do not search the web.');
    const router = { ...local, kind: 'openrouter', model: 'a/b' } as Connection;
    const on = renderToStaticMarkup(<TaskControls thread={thread('chat', { options: { webSearch: true } })} connection={router} close={nothing} save={nothing} reads={false}/>);
    expect(on).toContain('Search the web<input type="checkbox" aria-describedby="web-search-note" checked=""');
    expect(on).toContain('The provider runs the search and may charge for it.');
  });

  it('shows every tool permission for a task and reflects saved choices', () => {
    const options = { policy: { run_command: 'deny' as const }, plan: 'planner' };
    const html = renderToStaticMarkup(<TaskControls thread={thread('plan', { options })} connection={local}
      close={nothing} save={nothing} reads/>);
    expect(html).toContain('<h2>Task controls</h2>');
    for (const label of ['List files', 'Read files', 'Search files', 'Edit files', 'Write files', 'Run read-only inspections', 'Ask a sub-agent', 'Read a skill', 'Show an interactive visual', 'Open web pages', 'Click and type on web pages']) {
      expect(html).toContain(label);
    }
    expect(count(html, '<option value="deny" selected="">')).toBe(1);
    // Reads, reading a skill and showing a visual are allowed automatically. A sub-agent sends task context to a provider, so it asks.
    expect(count(html, '<option value="allow" selected="">')).toBe(5);
    expect(html).toMatch(/Ask a sub-agent<select><option value="ask" selected="">/);
    // Reading a skill or showing a visual changes nothing, so they offer Allow and Deny only.
    expect(count(html, '<option value="ask"')).toBe(9);
    // Opening a web page asks each time until the owner allows it.
    expect(html).toMatch(/Open web pages<select><option value="ask" selected="">/);
    expect(html).toContain('Current model · planner');
  });

  it('leaves out reasoning effort for Anthropic connections and without a model', () => {
    const anthropic = { ...local, kind: 'anthropic' } as Connection;
    expect(renderToStaticMarkup(<TaskControls thread={thread('chat')} connection={anthropic} close={nothing} save={nothing} reads={false}/>))
      .not.toContain('Reasoning effort');
    const html = renderToStaticMarkup(<TaskControls thread={thread('chat')} close={nothing} save={nothing} reads={false}/>);
    expect(html).not.toContain('Reasoning effort');
    expect(html).not.toContain('Current model');
  });
});

describe('utility panels', () => {
  it.each([[undefined, 100], [0, 100], [10, 0], [Number.NaN, 100], [10, Infinity]])('hides the meter for %s of %s', (used, limit) => {
    expect(contextPercent(used, limit)).toBeUndefined();
    expect(renderToStaticMarkup(<ContextRing used={used} limit={limit}/>)).toBe('');
  });

  it('shows nothing under half and never passes 100', () => {
    expect(renderToStaticMarkup(<ContextRing used={49} limit={100} onSummarize={nothing}/>)).toBe('');
    expect(contextPercent(250, 100)).toBe(100);
  });

  it('is a still gray ring with its number, then a warning, then nearly full', () => {
    const at = (used: number) => renderToStaticMarkup(<ContextRing used={used} limit={200_000}/>);
    expect(at(124_000)).toContain('title="124k of 200k tokens"');
    expect(at(124_000)).toContain('aria-label="Context 62% used"');
    expect(at(124_000)).toContain('stroke="var(--field-line)"');
    expect(at(124_000)).toContain('stroke-dasharray="62 100"');
    expect(at(124_000)).toContain('62%');
    expect(at(158_000)).toContain('class="context-ring"');
    expect(at(160_000)).toContain('class="context-ring warning"');
    expect(at(180_000)).toContain('class="context-ring negative"');
    expect(at(180_000)).not.toContain('accent');
  });

  it('is a button when it can summarize', () => {
    const button = renderToStaticMarkup(<ContextRing used={45_200} limit={90_000} onSummarize={nothing}/>);
    expect(button).toContain('<button');
    expect(button).toContain('title="45.2k of 90k tokens. Select to summarize older messages."');
  });

  it('offers a summary here or in a new chat when little room is left', () => {
    const full = renderToStaticMarkup(<ContextFull summarize={nothing} apart={nothing}/>);
    for (const text of ['This chat is nearly full', 'Summarize and continue', 'New chat with summary']) expect(full).toContain(text);
    expect(renderToStaticMarkup(<ContextFull summarize={nothing}/>)).not.toContain('New chat');
    expect(renderToStaticMarkup(<ContextFull loaded={4096} summarize={nothing}/>)).toContain('longer than the 4.1k tokens the server loaded');
  });

  it.each([['approved', 'step-dot positive'], ['failed', 'step-dot negative'], ['interrupted', 'step-dot negative'],
    ['pending', 'step-dot'], [undefined, 'step-dot']] as const)('colors a %s step', (state, className) => {
    expect(renderToStaticMarkup(<StepStatus state={state}/>)).toBe('<span class="' + className + '" aria-hidden="true"></span>');
  });

  it('shows the thinking indicator for a running step', () => {
    expect(renderToStaticMarkup(<StepStatus state="running"/>)).toContain('aria-label="Thinking"');
  });
});

describe('visuals', () => {
  it('falls back to the bulb icon for unknown or inherited names', () => {
    expect(iconName('copy')).toBe('copy');
    expect(iconName('toString')).toBe('bulb');
    expect(iconName('')).toBe('bulb');
    expect(renderToStaticMarkup(<Icon name="close" size={12}/>)).toContain('width="12"');
  });

  it('animates the mark only while orbiting and names the indicator state', () => {
    expect(renderToStaticMarkup(<Mark/>)).not.toContain('orbit-dot');
    expect(renderToStaticMarkup(<Mark orbiting/>)).toContain('class="orbit-dot"');
    // One hairline ellipse and one dot, tilted together.
    expect(renderToStaticMarkup(<Mark orbiting/>)).toMatch(/<g transform="rotate\(-30 12 12\)"><ellipse [^>]*><\/ellipse><g class="orbit-across">/);
    expect(renderToStaticMarkup(<OrbitIndicator writing/>)).toContain('aria-label="Pagoda is writing"');
  });

  it('describes how long the model thought', () => {
    expect(renderToStaticMarkup(<ThoughtLine/>)).toBe('');
    expect(renderToStaticMarkup(<ThoughtLine text="hmm" milliseconds={1999}/>)).toContain('Thought for a moment');
    expect(renderToStaticMarkup(<ThoughtLine text="hmm" milliseconds={12_400}/>)).toContain('Thought for 12 seconds');
  });

  it('renders Markdown without raw HTML, unsafe links or remote images', async () => {
    const html = await renderReady(<RenderMessage text={'Hello **bold** <script>bad()</script> [site](http://example.com) ![chart](https://example.com/a.png)'}/>);
    expect(html).toContain('<strong>bold</strong>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href=');
    expect(html).not.toContain('<img');
    expect(html).toContain('<span class="text-link">site</span>');
    expect(html).toContain('<span class="muted">chart</span>');
  });

  it('wraps tables with a CSV copy action and code blocks with their language', async () => {
    const html = await renderReady(<RenderMessage text={'| a | b |\n|---|---|\n| 1 | 2 |\n\n```python\nprint(1)\n```'} save={nothing}/>);
    expect(html).toContain('Copy as CSV');
    expect(html).toContain('<span>python</span>');
    expect(html).toContain('>Save</button>');
    expect(html).not.toContain('>Canvas</button>');
  });
});
