import type { DrawingKind } from './shared';

/** What a fence draws, if anything: Mermaid, or a Vega-Lite chart. */
export function drawingKind(language: string): DrawingKind | undefined {
  return /^mermaid$/i.test(language) ? 'diagram' : /^(?:chart|vega-?lite)$/i.test(language) ? 'chart' : undefined;
}
