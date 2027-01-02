import { problemLimit, type DrawingKind, type DrawingProblem, type DrawingReport } from '../shared';

/** A finished drawing, and the width at which its text has the size it was meant to have. */
export interface Drawn { svg: SVGSVGElement; width: number }

/** Thrown for a source that is over a limit, not wrong. */
export class TooLarge extends Error {}

type Draw = (source: string, dark: boolean) => Promise<Drawn>;
/** A document page holds several drawings. It sets this first, and then asks for each one itself. */
export type Drawers = Partial<Record<DrawingKind, Draw>>;
declare global { interface Window { orbitDrawers?: Drawers } }

const night = matchMedia('(prefers-color-scheme: dark)');

function problemOf(error: unknown): DrawingProblem {
  const found = error as { shortMessage?: unknown; message?: unknown; line?: unknown; column?: unknown } | undefined;
  const text = [found?.shortMessage, found?.message].find(value => typeof value === 'string' && value.trim()) as string | undefined;
  const place = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
  return { message: (text ?? '').split('\n')[0].slice(0, problemLimit), line: place(found?.line), column: place(found?.column) };
}

/**
 * Runs one drawing page. It sits in a sandbox with an opaque origin, no Pagoda access and no network, and is allowed there by
 * its hash (src/main/diagram-page.ts). Pagoda hears one of three words, the height, and for a mistake where it is.
 */
export function drawPage(kind: DrawingKind, draw: Draw): void {
  if (window.orbitDrawers) { window.orbitDrawers[kind] = draw; return; }
  const source = document.getElementById('source')?.textContent ?? '';
  const drawing = document.getElementById('drawing')!;
  const tell = (report: DrawingReport) => parent.postMessage(report, 'orbit://app');
  let latest = 0, drawnAt = 0, state: DrawingReport['orbitDiagram'] | undefined;
  async function run() {
    const turn = ++latest;
    drawnAt = document.body.clientWidth;
    try {
      const { svg, width } = await draw(source, night.matches);
      if (turn !== latest) return;
      // A wide drawing shrinks to three quarters at most, then scrolls, so its labels stay readable.
      svg.style.minWidth = width * .75 + 'px';
      drawing.replaceChildren(svg);
      if (document.documentElement.dataset.motion || matchMedia('(prefers-reduced-motion: reduce)').matches) svg.pauseAnimations();
      state = 'ready';
      tell({ orbitDiagram: state, height: document.body.scrollHeight });
    } catch (error) {
      if (turn !== latest) return;
      drawing.replaceChildren();
      state = error instanceof TooLarge ? 'large' : 'invalid';
      tell({ orbitDiagram: state, problem: state === 'invalid' ? problemOf(error) : undefined });
    }
  }
  new ResizeObserver(() => { if (state === 'ready') tell({ orbitDiagram: state, height: document.body.scrollHeight }); }).observe(drawing);
  // A chart is drawn for the width of its page, and a page that is out of view may not have one yet. Draw it again once the width settles.
  let settle: ReturnType<typeof setTimeout> | undefined;
  if (kind === 'chart') new ResizeObserver(() => {
    clearTimeout(settle);
    settle = setTimeout(() => { if (document.body.clientWidth !== drawnAt) void run(); }, 100);
  }).observe(document.body);
  night.addEventListener('change', () => void run());
  void run();
}
