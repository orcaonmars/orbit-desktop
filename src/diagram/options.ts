import type { InitializeConfig } from 'mermaid';
import { diagramLimit } from '../shared';

/** Keys a diagram may not set for itself. Mermaid already refuses its security and limit keys from diagram text. */
const ownerOnly = ['theme', 'themeVariables', 'themeCSS', 'fontFamily', 'altFontFamily', 'look', 'htmlLabels'];

// Orbit's own neutral surfaces (docs/DESIGN.md, src/ui/theme.css). The sandboxed page can't read the app's styles.
const colors = {
  dark: { background: '#222428', mainBkg: '#2D3034', border: '#ABA499', text: '#F3F0EA' },
  light: { background: '#FFFDF9', mainBkg: '#EFEAE1', border: '#6F675A', text: '#1E1B16' },
};

/** One fixed setup for every diagram. "stricter" is Mermaid's tightest level: no HTML, no callbacks, no outside addresses. */
export function diagramOptions(dark: boolean): InitializeConfig {
  const { background, mainBkg, border, text } = colors[dark ? 'dark' : 'light'];
  return {
    startOnLoad: false,
    securityLevel: 'stricter',
    secure: ownerOnly,
    linkSchemes: [],
    limits: { maxSourceLength: diagramLimit, maxEdges: 1000, maxNodes: 2000, maxDepth: 50, maxOutputLength: 2_000_000 },
    theme: dark ? 'dark' : 'default',
    themeVariables: {
      background, mainBkg, primaryBorderColor: border, nodeBorder: border, lineColor: border, primaryTextColor: text,
      textColor: text, nodeTextColor: text, titleColor: text, dropShadow: 'none',
    },
    // Installed fonts only.
    fontFamily: '"Segoe UI", system-ui, sans-serif',
  };
}
