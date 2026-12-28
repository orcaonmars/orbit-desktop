import DOMPurify from 'dompurify';

/** What a drawing never needs: anything that can open, load, style the page or run. */
const refused = ['a', 'script', 'style', 'foreignObject', 'image', 'feImage', 'use', 'animate', 'animateMotion', 'animateTransform', 'set'];

/** Drops every address that isn't a place inside the drawing itself, such as an arrowhead. */
function local(svg: Element): void {
  for (const item of [svg, ...svg.querySelectorAll('*')]) {
    for (const { name, value } of [...item.attributes]) {
      if (/^on|href$/i.test(name) || /url\((?!\s*["']?#)/i.test(value)) item.removeAttribute(name);
    }
  }
}

/** A library's drawing again, as plain shapes and text. The page's own policy blocks loading and running too. */
export function inert(text: string): SVGSVGElement {
  // A link keeps the shapes inside it, so it is unwrapped before links are refused.
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  for (const link of [...parsed.querySelectorAll('a')]) link.replaceWith(...link.childNodes);
  // Read as HTML, where the parser keeps names such as viewBox. DOMPurify knows them in lower case only.
  const clean = DOMPurify.sanitize(new XMLSerializer().serializeToString(parsed.documentElement), {
    USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: refused, ALLOW_DATA_ATTR: false, ALLOW_UNKNOWN_PROTOCOLS: false,
    RETURN_DOM_FRAGMENT: true,
  });
  const svg = clean?.firstElementChild;
  if (!(svg instanceof SVGSVGElement)) throw new Error('No drawing.');
  local(svg);
  return svg;
}
