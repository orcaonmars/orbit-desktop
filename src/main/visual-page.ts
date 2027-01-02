import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { visualTooLarge, type VisualLibrary } from '../visual';
import type { PreviewPage } from './diagram-page';

/**
 * A visual writes its own scripts and styles, so both may be inline. Everything that has an address is off, and so is eval.
 * WebRTC isn't covered by a policy: closed-session.ts closes it.
 */
export const visualCsp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; "
  + "connect-src 'none'; form-action 'none'; base-uri 'none'";

const style = `:root{color-scheme:light dark;--text:light-dark(#15181B,#ECEEF0);--muted:light-dark(#5F666E,#9BA2AA);--line:light-dark(#DDE0E3,#33383E);--accent:light-dark(#1F6FD0,#5AA2F5)}
body{margin:0;padding:16px;box-sizing:border-box;color:var(--text);font:14px/1.5 "Segoe UI",system-ui,sans-serif}`;

type Script = 'frame' | VisualLibrary;
const loading = new Map<Script, Promise<string>>();
/** Pagoda's own copy of a library, read when the first visual asks for it. */
function visualScript(name: Script, dist: string): Promise<string> {
  const known = loading.get(name);
  if (known) return known;
  const script = readFile(join(dist, 'visual', name === 'chart.js' ? 'chart' : name, 'index.js'), 'utf8')
    .catch(error => { loading.delete(name); throw error; });
  loading.set(name, script);
  return script;
}

/** The sandboxed page for one interactive visual. */
export async function visualPage(html: string, libraries: readonly VisualLibrary[], dist = join(__dirname, '..')): Promise<PreviewPage> {
  if (visualTooLarge(html)) throw new Error('This visual is too large to show.');
  const [frame, ...scripts] = await Promise.all((['frame', ...libraries] as const).map(name => visualScript(name, dist)));
  const page = (line: number) => '<!doctype html><html><head><meta charset="utf-8"><title>Visual</title><style>' + style + '</style>'
    + '<script data-line="' + line + '">' + frame + '</script>' + scripts.map(script => '<script>' + script + '</script>').join('') + '</head><body>\n';
  // A mistake is reported with its line in the visual's own text.
  const above = page(0).split('\n').length - 1;
  return { csp: visualCsp, body: page(above) + html + '\n</body></html>' };
}
