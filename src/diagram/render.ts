import mermaid from 'mermaid';
import { diagramOptions } from './options';

// The only script on a diagram page. It runs in the Canvas sandbox: an opaque origin, no Orbit access and no network.
// Built into dist/diagram/index.js, and allowed there by its hash (src/main/diagram-page.ts).

const source = document.getElementById('source')?.textContent ?? '';
const drawing = document.getElementById('drawing');
const night = matchMedia('(prefers-color-scheme: dark)');

/** Mermaid's output again, without anything that can open, load or run something. The page's own policy blocks those too. */
function inert(text: string): SVGSVGElement {
  const svg = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true);
  if (!(svg instanceof SVGSVGElement)) throw new Error('No drawing.');
  for (const link of [...svg.querySelectorAll('a')]) link.replaceWith(...link.childNodes);
  for (const item of [...svg.querySelectorAll('script, foreignObject, image, use, style')]) item.remove();
  for (const item of [svg, ...svg.querySelectorAll('*')]) {
    for (const { name, value } of [...item.attributes]) {
      if (/^on|href$/i.test(name) || /url\((?!\s*["']?#)/i.test(value)) item.removeAttribute(name);
    }
  }
  return svg;
}

let latest = 0;
async function draw() {
  const turn = ++latest;
  let state = 'ready';
  try {
    mermaid.initialize(diagramOptions(night.matches));
    const { svg, width } = await mermaid.render('diagram', source);
    if (turn !== latest) return;
    const picture = inert(svg);
    // A wide diagram shrinks to three quarters at most, then scrolls, so its labels stay readable.
    picture.style.minWidth = width * .75 + 'px';
    drawing!.replaceChildren(picture);
    if (document.documentElement.dataset.motion || matchMedia('(prefers-reduced-motion: reduce)').matches) picture.pauseAnimations();
  } catch (error) {
    if (turn !== latest) return;
    drawing?.replaceChildren();
    state = error instanceof Error && 'code' in error && error.code === 'LIMIT' ? 'large' : 'invalid';
  }
  // Only one of three fixed words leaves the page, never diagram text.
  parent.postMessage({ orbitDiagram: state }, 'orbit://app');
}
night.addEventListener('change', () => void draw());
void draw();
