import { renderToStaticMarkup } from 'react-dom/server';
import { renderReady } from './render-ready';
import { describe, expect, it } from 'vitest';
import { Canvas } from '../src/ui/canvas';
import type { CanvasItem } from '../src/ui/canvas-content';
import QuickPanel from '../src/ui/quick-panel';

const noop = () => {};
const saved = async () => true;
const count = (html: string, needle: string) => html.split(needle).length - 1;

const code: CanvasItem = { key: 'k1', kind: 'code', source: 'const a = 1;\nconst b = a < 2;\n', language: 'ts', fileName: 'values.ts' };

function canvas(versions: CanvasItem[], options: { selected?: number; savedSource?: string; unsavedSource?: string } = {}) {
  return <Canvas versions={versions} selected={options.selected ?? 0} change={noop} close={noop} save={noop}
    resize={noop} storeWidth={noop} savedSource={options.savedSource} saveEdit={saved} unsavedSource={options.unsavedSource} saveDraft={noop}/>;
}

const render = (...args: Parameters<typeof canvas>) => renderToStaticMarkup(canvas(...args));

describe('Canvas header and status', () => {
  it('shows a read-only code answer with its file name, line count and line numbers', () => {
    const html = render([code]);
    expect(html).toContain('<h2 title="values.ts">values.ts</h2>');
    expect(html).toContain('<span>Original response · read only</span>');
    expect(html).toContain('<span>3 lines · 30 characters</span>');
    expect(html).toContain('<pre class="canvas-numbers" aria-hidden="true">1\n2\n3</pre>');
    expect(html).toContain('const b = a &lt; 2;');
    for (const label of ['>Copy</span></button>', '>Export</button>', '>Edit</button>']) expect(html).toContain(label);
    expect(html).not.toContain('Canvas versions');
    expect(html).not.toContain('Canvas view');
    expect(html).toContain('aria-label="Close canvas" title="Close canvas"><svg');
  });

  it('names a canvas by its kind when it has no file name', () => {
    expect(render([{ ...code, fileName: undefined }])).toContain('<h2>Code</h2>');
    expect(render([{ ...code, kind: 'document', fileName: undefined }])).toContain('<h2>Document</h2>');
    expect(render([{ ...code, kind: 'page', fileName: undefined }])).toContain('<h2>Page</h2>');
  });

  it('shows the version arrows and disables them at each end', () => {
    const versions = [code, { ...code, key: 'k2' }, { ...code, key: 'k3' }];
    const first = render(versions, { selected: 0 });
    expect(first).toContain('<span>v1</span>');
    expect(first).toMatch(/disabled="" aria-label="Previous canvas version"/);
    expect(first).not.toMatch(/disabled="" aria-label="Next canvas version"/);
    const middle = render(versions, { selected: 1 });
    expect(middle).toContain('<span>v2</span>');
    expect(middle).not.toMatch(/disabled="" aria-label="(?:Previous|Next) canvas version"/);
    const last = render(versions, { selected: 2 });
    expect(last).toMatch(/disabled="" aria-label="Next canvas version"/);
  });

  it('marks a saved local copy and uses its source', () => {
    const html = render([code], { savedSource: 'edited' });
    expect(html).toContain('<span>Saved local copy</span>');
    expect(html).toContain('<span>1 line · 6 characters</span>');
    expect(html).toContain('<code>edited</code>');
  });

  it('uses singular and plural counts for one and zero characters', () => {
    expect(render([code], { savedSource: 'x' })).toContain('<span>1 line · 1 character</span>');
    expect(render([code], { savedSource: '' })).toContain('<span>1 line · 0 characters</span>');
  });
});

describe('Canvas kinds', () => {
  it('renders a document as formatted text', async () => {
    const html = await renderReady(canvas([{ key: 'd', kind: 'document', source: '# Plan\n\nStep one', language: 'markdown' }]));
    expect(html).toContain('class="canvas-document markdown scroll"');
    expect(html).toContain('<h1>Plan</h1>');
    expect(html).not.toContain('canvas-numbers');
  });

  it('opens a page in code view with a view switch and no preview yet', () => {
    const html = render([{ key: 'p', kind: 'page', source: '<p>Hi</p>', language: 'html' }]);
    expect(html).toContain('role="group" aria-label="Canvas view"');
    expect(html).toContain('aria-pressed="true">Code</button>');
    expect(html).toContain('aria-pressed="false">Preview</button>');
    expect(html).not.toContain('Refresh canvas preview');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('&lt;p&gt;Hi&lt;/p&gt;');
  });
});

describe('Canvas editing', () => {
  it('reopens unsaved changes in the editor and blocks leaving until they are handled', () => {
    const versions = [code, { ...code, key: 'k2' }];
    const html = render(versions, { unsavedSource: 'draft text' });
    expect(html).toContain('<span>Unsaved changes</span>');
    expect(html).toContain('aria-label="Edit artifact source"');
    expect(html).toContain('>draft text</textarea>');
    expect(html).toContain('>Discard</button>');
    expect(html).toContain('<button class="primary" type="button">Save changes</button>');
    expect(html).not.toContain('>Copy</span></button>');
    expect(html).toContain('aria-label="Close canvas" title="Close canvas" disabled=""');
    expect(count(html, 'disabled="" aria-label="Previous canvas version"') + count(html, 'disabled="" aria-label="Next canvas version"')).toBe(2);
  });

  it('does not open the editor when the kept draft matches the source', () => {
    const html = render([code], { unsavedSource: code.source });
    expect(html).not.toContain('Edit artifact source');
    expect(html).toContain('Original response · read only');
  });
});

describe('QuickPanel before it hears from Orbit', () => {
  it('asks for a model and keeps sending off', () => {
    const html = renderToStaticMarkup(<QuickPanel/>);
    expect(html).toContain('<main class="quick-panel" aria-label="Quick ask">');
    expect(html).toContain('<span class="quick-model">No model selected</span>');
    expect(html).toContain('aria-label="Ask Orbit" placeholder="Ask Orbit"');
    expect(html).toMatch(/aria-label="Send message" disabled=""/);
    expect(html).not.toContain('quick-content');
    expect(html).not.toContain('aria-label="Stop"');
  });
});
