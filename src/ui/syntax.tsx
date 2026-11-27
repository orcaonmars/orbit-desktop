import { useEffect, useState, type ReactNode } from 'react';
import type { RootContent } from 'hast';

type Highlight = (source: string) => RootContent[];

function tokens(nodes: RootContent[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === 'text') return node.value;
    if (node.type !== 'element') return null;
    const classes = node.properties.className;
    return <span key={index} className={Array.isArray(classes) ? classes.join(' ') : undefined}>{tokens(node.children)}</span>;
  });
}

export function Syntax({ code, language }: { code: string; language: string }) {
  const name = language.toLowerCase();
  const enabled = code.length <= 24_000 && name !== 'text' && name !== 'plaintext' && name !== '';
  const [ready, setReady] = useState<{ name: string; highlight: Highlight }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void import('./syntax-engine').then(module => module.syntaxFor(name)).then(highlight => {
      if (active && highlight) setReady({ name, highlight });
    }).catch(() => { /* Keep the code readable if highlighting is unavailable. */ });
    return () => { active = false; };
  }, [enabled, name]);

  if (enabled && ready?.name === name) {
    try { return tokens(ready.highlight(code)); } catch { /* Display the original code. */ }
  }
  return code;
}
