const tracking = { heading: '-.02em', number: '-.015em', title: '-.01em' };

/** Links, the focus ring, the logo and progress. The one primary button uses --accent-fill, and so do ticked boxes. */
const accent = /\.(?:text-link|key-page|photo-reference|mark|todo-meter|spend-meter|fleet-unread|drive-viewer-ring|todo-item|fleet-turn-arc)\b|:focus|^::selection$|^::highlight\(/;

/** Sizes, colors and layers come from the tokens in :root, so a new rule can't drift from the rest. */
export function cssProblems(text) {
  const found = [];
  // Comments go first, but their line breaks stay, so the line numbers still fit.
  const css = text.replace(/\/\*[^]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
  for (const block of css.matchAll(/([^{};]*)\{([^{}]*)\}/g)) {
    const selector = block[1].trim();
    const tokens = selector.startsWith(':root');
    // One rule in theme.css draws the chevron of every disclosure. A place may only move it.
    const disclosure = /\bsummary\b/.test(selector) && !/^(?::where\(details[^]*\)|details) > summary(?:::[\w-]+)?$/.test(selector);
    // A checkbox, a slider and a color or file field draw themselves. A field inside a larger box may only drop its own box.
    const field = /(?:^|[\s>+~,(])(?:input|select|textarea)\b/.test(selector) && !/^input:where\(|^select:not\(\[multiple\]\)$|^\.composer textarea,|type=["']?(?:checkbox|radio|range|color|file)|::(?!placeholder)/.test(selector);
    for (const rule of block[2].matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) {
      const [, name, value] = rule;
      const line = css.slice(0, block.index + block[1].length + 1 + rule.index).split('\n').length;
      const add = problem => found.push({ line, problem: problem + ': ' + name + ': ' + value.trim() });
      if (/^(?:scroll-)?(?:padding|margin)(?:-|$)|(?:^|-)gap$/.test(name) && /\d(?:px|r?em)\b/.test(value)) add('spacing outside the --space scale');
      if (/^font(?:-size)?$/.test(name) && /\d(?:rem|em)\b/.test(value)) add('font size in rem or em');
      if (!(tokens && name.startsWith('--')) && /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|\b(?:white|black)\b/i.test(value) && !/url\(/.test(value)) add('color outside :root');
      if (/^font(?:-size)?$/.test(name) && /\b(?:\d|1[01])px\b/.test(value)) add('text smaller than 12 px');
      if (/^font(?:-size)?$/.test(name)) {
        const size = /var\(--type-(heading|number|title)\)/.exec(value)?.[1];
        if (size && !block[2].includes('letter-spacing:' + tracking[size])) add('title without its tracking, ' + tracking[size]);
      }
      if (/^transition(?:-property)?$/.test(name) && /(?:^|[\s,])all\b/.test(value)) add('transition: all');
      if (disclosure && (name === 'list-style' || /summary::(?:before|marker|-webkit-details-marker)/.test(selector) && !/^margin|^order$/.test(name))) add('disclosure mark outside the one rule');
      if (field && /^(?:border|background)/.test(name) && !/^(?:0|none|transparent)$/.test(value.trim())) add('field look outside the one input rule');
      if (/^(?:color|background(?:-color)?|border(?:-|$)[\w-]*|fill)$/.test(name) && /var\(--accent\)/.test(value) && !accent.test(selector)) add('accent on something other than a link, focus or progress');
      if (/^(?:-webkit-)?backdrop-filter$/.test(name)) add('blur behind content');
      if (name === 'z-index' && !/^(?:[0-3]|auto|calc\(var\(--z-.*|var\(--z-.*)$/.test(value.trim())) add('layer outside the --z scale');
    }
  }
  return found;
}
