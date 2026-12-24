import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { diagramLimit } from '../shared';

export interface PreviewPage { body: string; csp: string }

const style = `:root{color-scheme:light dark}
body{margin:0;padding:16px;color:CanvasText;font:14px/1.4 "Segoe UI",system-ui,sans-serif}
#source{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%)}
#drawing svg{display:block;height:auto;margin:auto}`;

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A Canvas page that draws one Mermaid diagram. The diagram's text is only ever escaped text on it, and is what screen
 * readers get. Its policy is the Canvas policy with less in it: no images or fonts, and one script, known by its hash.
 */
export function diagramPage(source: string, script: string, still = false): PreviewPage {
  if (source.length > diagramLimit) throw new Error('This diagram is too large to draw.');
  if (/<\/script|<!--|\r/i.test(script)) throw new Error('The diagram script cannot be placed in a page.');
  const hash = createHash('sha256').update(script).digest('base64');
  return {
    csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + hash
      + "'; img-src 'none'; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'",
    // A page drops the first line break inside <pre>, so this one keeps the diagram's own.
    body: '<!doctype html><html' + (still ? ' data-motion="reduced"' : '') + '><head><meta charset="utf-8"><title>Diagram</title><style>' + style + '</style></head><body><pre id="source">\n'
      + escaped(source) + '</pre><div id="drawing" aria-hidden="true"></div><script>' + script + '</script></body></html>',
  };
}

let loading: Promise<string> | undefined;
/** Mermaid is read from disk when the first diagram opens, never at startup. */
export function diagramScript(folder = join(__dirname, '..', 'diagram')): Promise<string> {
  loading ??= readFile(join(folder, 'index.js'), 'utf8').catch(error => { loading = undefined; throw error; });
  return loading;
}
