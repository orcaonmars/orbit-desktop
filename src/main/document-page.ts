import { createHash } from 'node:crypto';
import type { DocumentJob } from '../docgen/types';
import { languageOf } from '../docgen/language';
import { drawingKind } from '../drawing-kind';
import type { DrawingKind } from '../shared';
import { drawingScript, escaped, type PreviewPage } from './diagram-page';

/** Paper is always light, whatever the app looks like. Only fonts that come with the system, and KaTeX's own for formulas. */
const style = `:root{color-scheme:light}
@page{size:A4}
body{margin:0;color:#15181B;font:10.5pt/1.5 "Segoe UI",system-ui,"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;overflow-wrap:anywhere}
:lang(ja){font-family:"Segoe UI",system-ui,"Yu Gothic","Hiragino Sans","Noto Sans CJK JP",sans-serif}
:lang(ko){font-family:"Segoe UI",system-ui,"Malgun Gothic","Apple SD Gothic Neo","Noto Sans CJK KR",sans-serif}
h1,h2,h3,h4,h5,h6{margin:1.4em 0 .4em;font-weight:600;line-height:1.25;break-after:avoid}
h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12.5pt}h4,h5,h6{font-size:10.5pt}
#page>:first-child{margin-top:0}
p,ul,ol,pre,table,blockquote,figure,div.formula{margin:0 0 .8em}
p,li{orphans:2;widows:2}
ul,ol{padding-left:1.6em}li>p{margin-bottom:.3em}li>ul,li>ol{margin-bottom:0}
.contains-task-list{list-style:none;padding-left:0}.contains-task-list ul,.contains-task-list ol{padding-left:1.6em}
a{color:#0B5CAD}
code,pre{font-family:Consolas,"SF Mono",Menlo,"DejaVu Sans Mono","Microsoft YaHei",monospace;font-size:9pt}
code{background:#F1F3F4;padding:.1em .25em}
pre{background:#F1F3F4;padding:8pt 10pt;white-space:pre-wrap}pre code{padding:0;background:none}
blockquote{margin-left:0;padding-left:10pt;border-left:2pt solid #C9CDD2;color:#3D434A}
table{border-collapse:collapse;width:100%}
thead{display:table-header-group}tr{break-inside:avoid}
th,td{border:.75pt solid #C9CDD2;padding:4pt 6pt;vertical-align:top}th:not([align]){text-align:left}
th{background:#F1F3F4;font-weight:600}
hr{border:0;border-top:.75pt solid #C9CDD2;margin:1.2em 0}
figure{text-align:center;break-inside:avoid}figure pre{text-align:left}
figure img{max-width:100%;max-height:230mm;width:auto;height:auto}
div.formula{text-align:center;break-inside:avoid}
.sr-only{position:absolute;clip-path:inset(50%)}`;

/** The scripts a document needs. Most have no drawing, so most need only one. */
export function drawingsIn(markdown: string): DrawingKind[] {
  const found = new Set<DrawingKind>();
  for (const [, language] of markdown.matchAll(/^[ \t>*+\-\d.)]*(?:`{3,}|~{3,})[ \t]*([\w-]+)/gm)) {
    const kind = drawingKind(language);
    if (kind) found.add(kind);
  }
  return [...found];
}

/** The page that makes one document. Like a drawing's page it can't reach a network, a file or Pagoda, and runs only known scripts. */
export function documentPage(job: DocumentJob, scripts: readonly string[]): PreviewPage {
  for (const script of scripts) if (/<\/script|<!--|\r/i.test(script)) throw new Error('The document script cannot be placed in a page.');
  const hashes = scripts.map(script => "'sha256-" + createHash('sha256').update(script).digest('base64') + "'").join(' ');
  return {
    csp: "default-src 'none'; style-src 'unsafe-inline'; script-src " + hashes
      + "; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    body: '<!doctype html><html lang="' + languageOf(job.markdown) + '"><head><meta charset="utf-8"><title>' + escaped(job.title) + '</title><style>' + style
      + '</style></head><body><pre id="job" hidden>' + escaped(JSON.stringify(job)) + '</pre><main id="page"></main>'
      + scripts.map(script => '<script>' + script + '</script>').join('') + '</body></html>',
  };
}

export async function documentScripts({ format, markdown }: Pick<DocumentJob, 'format' | 'markdown'>, dist?: string): Promise<string[]> {
  if (format === 'pptx' || format === 'xlsx') return [await drawingScript('office', dist)];
  return Promise.all((['document', ...drawingsIn(markdown)] as const).map(kind => drawingScript(kind, dist)));
}
