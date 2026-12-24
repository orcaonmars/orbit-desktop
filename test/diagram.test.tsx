import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMermaid } from 'mermaid';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { diagramOptions } from '../src/diagram/options';
import { CanvasPreviews, previewCsp } from '../src/main/canvas-preview';
import { diagramPage } from '../src/main/diagram-page';
import { diagramLimit } from '../src/shared';
import { Canvas } from '../src/ui/canvas';
import { codeCanvases } from '../src/ui/canvas-content';
import { DrawingError } from '../src/ui/drawing';
import { fixRequest, readReport } from '../src/ui/drawing-report';
import { RenderMessage } from '../src/ui/visuals';
import { chartSvg } from '../src/diagram/chart-view';
// @ts-expect-error The Electron flow's sample chats are plain JavaScript.
import chats from './ui-flows/diagram-chats.cjs';

const hostile: Record<string, string> = chats.hostile;
const huge: Record<string, string> = chats.huge;
const directives = (csp: string) => new Map(csp.split('; ').map(part => [part.split(' ')[0], part.split(' ').slice(1)]));

describe('the diagram page', () => {
  it('keeps the Canvas policy and only takes things away from it', () => {
    const script = 'console.log(1)';
    const policy = directives(diagramPage('flowchart LR', script).csp);
    const canvas = directives(previewCsp);
    expect(policy.get('script-src')).toEqual(["'sha256-" + createHash('sha256').update(script).digest('base64') + "'"]);
    for (const [name, values] of canvas) {
      if (name === 'script-src') continue; // One known script instead of any inline script.
      expect(policy.get(name)?.every(value => value === "'none'" || values.includes(value)), name).toBe(true);
    }
    expect([...policy.keys()].filter(name => !canvas.has(name))).toEqual([]);
    expect(policy.get('img-src')).toEqual(["'none'"]);
  });

  it('is served with its own policy while HTML previews keep theirs', () => {
    const previews = new CanvasPreviews();
    const { body, csp } = diagramPage('flowchart LR', 'let a');
    expect(body).not.toContain('data-motion');
    expect(diagramPage('flowchart LR', 'let a', true).body).toContain('<html data-motion="reduced">');
    const served = (id: string) => previews.handle('orbit-preview://' + id + '/').headers.get('content-security-policy');
    expect(served(previews.add(body, csp))).toBe(csp);
    expect(served(previews.add('<p>Hi</p>'))).toBe(previewCsp);
  });

  it('puts the text on the page as text only', () => {
    for (const source of [...Object.values(hostile), '\n\nflowchart LR\n  A["a & b"]']) {
      const { body } = diagramPage(source, 'let a');
      expect(body.match(/<(?!\/)[a-z!]+/gi)).toEqual(['<!doctype', '<html', '<head', '<meta', '<title', '<style', '<body', '<pre', '<div', '<script']);
      const text = /<pre id="source">\n([^]*?)<\/pre>/.exec(body)![1];
      expect(text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')).toBe(source);
    }
  });

  it('refuses text over the limit, and a script that would end its own tag', () => {
    expect(() => diagramPage('a'.repeat(diagramLimit + 1), 'let a')).toThrow('too large');
    for (const script of ['"</script>"', '"<!--"', 'a\r\nb']) expect(() => diagramPage('', script)).toThrow('cannot be placed');
  });
});

describe('Mermaid with Orbit\'s options', () => {
  const mermaid = createMermaid();
  const render = (text: string, dark = true) => {
    mermaid.initialize(diagramOptions(dark));
    return mermaid.render('diagram', text);
  };

  it.each(Object.entries(hostile))('makes nothing active from: %s', async (_name, text) => {
    const result = await render(text).catch((error: { code: string }) => error);
    if (!('svg' in result)) { expect(['SYNTAX', 'UNSUPPORTED_DIAGRAM']).toContain(result.code); return; }
    const tags = [...result.svg.matchAll(/<([a-z]+)([^>]*)>/gi)];
    for (const [, tag, attributes] of tags) {
      expect(['script', 'foreignobject', 'iframe', 'img', 'style']).not.toContain(tag.toLowerCase());
      // No handler, no address with a scheme or a host, and no style that loads something. Orbit then drops every link.
      expect(attributes).not.toMatch(/\son\w+=|(?:href|src)="\s*(?:[a-z][a-z0-9+.-]*:|[\\/]{2})|url\((?!["']?#)/i);
    }
  });

  it('ignores security, limit and theme settings written in the diagram', async () => {
    const plain = 'flowchart LR\n  A[One] --> B[Two]';
    const wish = '{"securityLevel":"loose","secure":[],"maxTextSize":9999999,"maxEdges":99999,"theme":"forest","themeCSS":"*{fill:red}","fontFamily":"Far"}';
    const [normal, tried] = [await render(plain), await render('%%{init: ' + wish + '}%%\n' + plain)];
    expect(tried.svg).toBe(normal.svg);
    expect(tried.warnings.filter(warning => warning.code === 'CONFIG_SECURE_KEY').map(warning => 'path' in warning && warning.path))
      .toEqual(expect.arrayContaining(['securityLevel', 'secure', 'maxTextSize', 'maxEdges', 'theme', 'themeCSS', 'fontFamily']));
  });

  it.each(Object.entries(huge))('stops at the limit: %s', async (_name, text) => {
    await expect(render(text)).rejects.toMatchObject({ code: 'LIMIT' });
  });

  it('draws in both themes', async () => {
    const [dark, light] = [await render('flowchart LR\n  A --> B'), await render('flowchart LR\n  A --> B', false)];
    expect(dark.svg).toContain('#272B30');
    expect(light.svg).toContain('#ECEEF0');
  });
});

describe('diagrams in Canvas', () => {
  const item = codeCanvases('```mermaid\nflowchart LR\n  A --> B\n```')[0];
  const noop = () => {};

  it('opens a mermaid block as a drawing, with its text one step away', () => {
    expect(item).toMatchObject({ kind: 'diagram', language: 'mermaid', source: 'flowchart LR\n  A --> B' });
    const html = renderToStaticMarkup(<Canvas versions={[item]} selected={0} change={noop} close={noop} copy={noop} save={noop}
      resize={noop} storeWidth={noop} saveEdit={async () => true} saveDraft={noop}/>);
    expect(html).toContain('<h2>Diagram</h2>');
    expect(html).toContain('aria-pressed="false">Code</button>');
    expect(html).toContain('aria-pressed="true">Preview</button>');
    expect(html).toContain('role="status">Drawing the diagram…</p>');
    expect(html).toContain('>Copy</button>');
  });

  it.each([['invalid', 'be drawn'], ['large', 'too large to draw'], ['slow', 'too long to draw']] as const)('says why a drawing is missing and shows the text: %s', (state, words) => {
    const html = renderToStaticMarkup(<DrawingError failure={{ state }} kind="diagram" language="mermaid" source={'flowchart LR\n  A["<b>"]'}/>);
    expect(html).toMatch(new RegExp('role="alert"><p>[^<]*' + words));
    expect(html).toContain('canvas-source');
    expect(html).toContain('&lt;b&gt;');
  });

  it('keeps Mermaid and Vega out of the interface and the main program', async () => {
    const imports = async (folder: string): Promise<string[]> => (await Promise.all((await readdir(folder, { withFileTypes: true, recursive: true }))
      .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map(async entry => /(?:from|import\()\s*'(?:mermaid|@mermaid-js|vega|dompurify|[^']*\/diagram\/)/.test(await readFile(join(entry.parentPath, entry.name), 'utf8')) ? entry.name : ''))).filter(Boolean);
    expect([...await imports('src/ui'), ...await imports('src/main')]).toEqual([]);
  });
});

const text = (await readFile('test/fixtures/drawings.md', 'utf8')).replace(/\r/g, '');
const samples = Object.fromEntries(codeCanvases(text).map((item, index) => [item.fileName ?? item.language + ' ' + index, item]));

describe('the sample drawings', () => {
  const mermaid = createMermaid();
  const drawings = Object.entries(samples);
  it('hold the five diagram kinds and two charts', () => {
    expect(drawings.map(([, item]) => item.kind)).toEqual(['diagram', 'diagram', 'diagram', 'diagram', 'diagram', 'chart', 'chart']);
  });
  it.each(drawings)('draws %s', async (_name, { kind, source }) => {
    mermaid.initialize(diagramOptions(true));
    const { svg } = kind === 'chart' ? await chartSvg(source, true, 600) : await mermaid.render('diagram', source);
    expect(svg).toMatch(/^<svg/);
    expect(svg.match(/<text/g)!.length).toBeGreaterThan(2);
  });
});

describe('charts', () => {
  it('draw without the nearest-point hover a model may ask for', async () => {
    const line = (select: object) => JSON.stringify({ data: { values: [{ day: 1, runs: 3 }, { day: 2, runs: 5 }] },
      encoding: { x: { field: 'day', type: 'quantitative' }, y: { field: 'runs', type: 'quantitative' } },
      layer: [{ mark: 'line' }, { mark: 'point', params: [{ name: 'hover', select: { type: 'point', on: 'pointerover', ...select } }] }] });
    const { svg } = await chartSvg(line({ nearest: true }), true, 500);
    expect(svg).toContain('<path');
    expect(svg).toBe((await chartSvg(line({}), true, 500)).svg);
  });
  const bars = '{"data":{"values":[{"a":"One","b":2},{"a":"Two","b":5}]},"mark":"bar","encoding":{"x":{"field":"a"},"y":{"field":"b","type":"quantitative"}}}';
  it('fit the width they get and follow the theme', async () => {
    const [dark, light] = [await chartSvg(bars, true, 500), await chartSvg(bars, false, 500)];
    expect(dark.width).toBe(500);
    expect(dark.svg).toContain('#338CED');
    expect(light.svg).toContain('#257DE0');
  });
  it('say where broken JSON goes wrong', async () => {
    await expect(chartSvg('{\n  "mark": "bar",\n  oops\n}', true, 500)).rejects.toMatchObject({ message: expect.stringContaining('not valid JSON'), line: 3, column: 3 });
    await expect(chartSvg('[1]', true, 500)).rejects.toThrow('one JSON object');
    await expect(chartSvg('{"data":{"values":[]}}', true, 500)).rejects.toThrow('no "mark"');
  });
  it('read no address, wherever it is written', async () => {
    const url = { url: 'https://outside.invalid/a.csv' };
    const mark = { mark: 'point', encoding: { x: { field: 'a' } } };
    for (const spec of [{ data: url, ...mark }, { layer: [{ data: url, ...mark }] },
      { ...mark, data: { values: [{ a: 1 }] }, transform: [{ lookup: 'a', from: { data: url, key: 'a', fields: ['b'] } }] }]) {
      await expect(chartSvg(JSON.stringify(spec), true, 500)).rejects.toThrow('only use data written in it');
    }
  });
  it('calculate without eval', async () => {
    const { Function: real } = globalThis;
    globalThis.Function = (() => { throw new Error('eval'); }) as unknown as FunctionConstructor;
    try {
      const sums = JSON.stringify({ ...JSON.parse(bars), transform: [{ calculate: 'datum.b * 2', as: 'c' }, { filter: 'datum.c > 4' }] });
      expect((await chartSvg(sums, true, 500)).svg).toContain('Two');
    } finally { globalThis.Function = real; }
  });
});

describe('drawings in a reply', () => {
  const inReply = (markdown: string, streaming = false) => renderToStaticMarkup(<RenderMessage text={markdown} streaming={streaming}/>);
  it('trusts nothing a drawing page says', () => {
    expect(readReport({ orbitDiagram: 'ready', height: 120.2 })).toEqual({ orbitDiagram: 'ready', height: 121 });
    expect(readReport({ orbitDiagram: 'ready', height: 1e9 })).toEqual({ orbitDiagram: 'ready', height: undefined });
    for (const data of [undefined, 'ready', { orbitDiagram: 'other' }, { orbitDiagram: ['ready'] }]) expect(readReport(data)).toBeUndefined();
    expect(readReport({ orbitDiagram: 'invalid', problem: { message: 'a\n\u202Eb' + 'c'.repeat(999), line: -1, column: '2' } }))
      .toEqual({ orbitDiagram: 'invalid', problem: { message: ('a b' + 'c'.repeat(999)).slice(0, 400), line: undefined, column: undefined } });
  });
  it('asks for a fix with the place, the reason and the whole block', () => {
    const request = fixRequest('diagram', 'mermaid', 'flowchart LR\n  A[One', { message: 'No closing bracket.', line: 2, column: 4 });
    expect(request).toBe('This diagram can’t be drawn. Line 2, column 4: No closing bracket. Send the whole diagram again, corrected.\n\n```mermaid\nflowchart LR\n  A[One\n```');
    expect(fixRequest('chart', 'chart', '````')).toMatch(/^This chart can’t be drawn\. No reason was given\.[^]*\n`{5}chart\n````\n`{5}$/);
  });
  it('shows the text while a block is being written', async () => {
    const open = '```mermaid\nflowchart LR\n  A --> B', closed = open + '\n```';
    const drawn = /class="code-block drawing-block"/;
    // The Markdown part and the drawing block load on demand, so the first renders only start them.
    await vi.waitFor(() => expect(inReply(closed)).toMatch(drawn));
    for (const streaming of [true, false]) {
      expect(inReply(open, streaming)).not.toMatch(drawn);
      expect(inReply(open + '\n``', streaming)).not.toMatch(drawn);
      expect(inReply(closed, streaming)).toMatch(drawn);
    }
    expect(inReply('```python\na\n```')).not.toMatch(drawn);
  });
});
