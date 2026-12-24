import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMermaid } from 'mermaid';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { diagramOptions } from '../src/diagram/options';
import { CanvasPreviews, previewCsp } from '../src/main/canvas-preview';
import { diagramPage } from '../src/main/diagram-page';
import { diagramLimit } from '../src/shared';
import { Canvas, DiagramProblem } from '../src/ui/canvas';
import { codeCanvases } from '../src/ui/canvas-content';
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
    const html = renderToStaticMarkup(<DiagramProblem state={state} source={'flowchart LR\n  A["<b>"]'}/>);
    expect(html).toMatch(new RegExp('role="alert">[^<]*' + words));
    expect(html).toContain('canvas-source');
    expect(html).toContain('&lt;b&gt;');
  });

  it('keeps Mermaid out of the interface and the main program', async () => {
    const imports = async (folder: string): Promise<string[]> => (await Promise.all((await readdir(folder, { withFileTypes: true, recursive: true }))
      .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map(async entry => /(?:from|import\()\s*'(?:mermaid|@mermaid-js|[^']*\/diagram\/)/.test(await readFile(join(entry.parentPath, entry.name), 'utf8')) ? entry.name : ''))).filter(Boolean);
    expect([...await imports('src/ui'), ...await imports('src/main')]).toEqual([]);
  });
});
