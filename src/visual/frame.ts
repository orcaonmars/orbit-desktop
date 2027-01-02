// Runs first on a visual's page. The page is in a sandbox with an opaque origin and a policy without any address, so this is
// only how the visual talks to Pagoda: its height, its first mistake, and a message the owner may choose to send.
import { visualHeight, visualSizes } from '../visual';

const host = window.parent;
const tell = (report: object) => host.postMessage(report, 'orbit://app');
const offset = Number(document.currentScript?.dataset.line ?? 0);
let told = false;

function problem(message: string, line?: number) {
  if (told) return;
  told = true;
  tell({ orbitVisual: 'problem', problem: { message: String(message).slice(0, 300), line: line && line > offset ? line - offset : undefined } });
}
window.addEventListener('error', event => {
  // The browser's note that a size change waits for the next frame. Charts cause it now and then, and nothing is wrong.
  if (!event.error && String(event.message).startsWith('ResizeObserver loop')) return;
  problem(event.message, event.lineno);
});
window.addEventListener('unhandledrejection', event => problem(String((event.reason as Error | undefined)?.message ?? event.reason)));
document.addEventListener('securitypolicyviolation', event => problem('Blocked: ' + event.blockedURI + ' (' + event.effectiveDirective + ')', event.lineNumber));

let sizes = 0;
function height() {
  const root = document.documentElement, high = Math.ceil(root.getBoundingClientRect().height);
  // A scrollbar that shows only until the frame has grown would make the page narrower, and so stay.
  root.style.overflowY = high > visualHeight || ++sizes >= visualSizes ? 'auto' : 'hidden';
  tell({ orbitVisual: 'height', height: high });
}
window.addEventListener('DOMContentLoaded', () => new ResizeObserver(height).observe(document.documentElement));
window.addEventListener('load', () => { tell({ orbitVisual: 'ready' }); height(); });

Object.defineProperty(window, 'orbit', { value: Object.freeze({ ask: (text: unknown) => tell({ orbitVisual: 'ask', text: String(text) }) }) });
