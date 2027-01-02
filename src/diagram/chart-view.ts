import { parse, View, type Config, type Loader, type Spec } from 'vega';
import { compile, type TopLevelSpec } from 'vega-lite';
import { expressionInterpreter } from 'vega-interpreter';
import { drawingColors } from './options';

/** Series colors in a fixed order. Neighbours stay apart for color-blind readers on Pagoda's own surfaces. */
const series = {
  dark: ['#338CED', '#E76624', '#00A888', '#D28E05', '#E24D8B', '#0AAC23', '#9887EF', '#EB6263'],
  light: ['#257DE0', '#F47230', '#00B894', '#F2A600', '#EE7FAC', '#008A17', '#6A4CE2', '#EC4647'],
};
const grid = { dark: '#33383E', light: '#DDE0E3' };
const font = '"Segoe UI", system-ui, sans-serif';

export function chartConfig(dark: boolean): Config {
  const theme = dark ? 'dark' : 'light';
  const { text, border } = drawingColors[theme];
  const words = { labelColor: text, titleColor: text, labelFont: font, titleFont: font, labelFontSize: 12, titleFontSize: 12, titleFontWeight: 600 };
  return {
    background: 'transparent',
    range: { category: series[theme] },
    axis: { ...words, gridColor: grid[theme], domainColor: border, tickColor: border },
    legend: words,
    title: { color: text, subtitleColor: text, font, subtitleFont: font, fontSize: 14, fontWeight: 600, anchor: 'start' },
    style: { 'guide-label': { fill: text, font }, 'guide-title': { fill: text, font } },
    // The parts of a Vega-Lite setup that Vega itself doesn't know.
    ...{ view: { stroke: null }, header: words, mark: { color: series[theme][0] }, text: { color: text },
      line: { strokeWidth: 2 }, point: { size: 64 }, bar: { cornerRadiusEnd: 4 },
      scale: { barBandPaddingInner: .4 }, axisXDiscrete: { labelAngle: -35 } },
  } as Config;
}

const refuse = () => Promise.reject(new Error('A chart in Pagoda can only use data written in it.'));
/** Charts hold their own data. Nothing is fetched, opened or linked. */
const closed: Loader = { options: undefined, load: refuse, sanitize: refuse, http: refuse, file: refuse } as unknown as Loader;

function readSpec(source: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(source); } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const at = Number(/position (\d+)/.exec(message)?.[1] ?? NaN);
    const before = Number.isNaN(at) ? [] : source.slice(0, at).split('\n');
    throw Object.assign(new Error('This is not valid JSON: ' + message.replace(/\s*(?:in JSON )?at position.*$/s, '')),
      before.length ? { line: before.length, column: before.at(-1)!.length + 1 } : {});
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A chart is one JSON object in the Vega-Lite format.');
  return value as Record<string, unknown>;
}

/** Whether a data source anywhere in the chart points outside it. Checked first, so the reason is a clear one. */
function outside(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(outside);
  if (!value || typeof value !== 'object') return false;
  const { data, values: _rows, ...rest } = value as Record<string, unknown>;
  return Boolean(data && typeof data === 'object' && 'url' in data) || Object.values(rest).some(outside);
}

/** Leaves out "nearest" from point selections. It only finds the point under a mouse, and these charts are still pictures. */
function still(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(still);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (key === 'data' || key === 'datasets') return [key, item];
    if (key !== 'select' || !item || typeof item !== 'object') return [key, still(item)];
    const { nearest: _nearest, ...select } = item as Record<string, unknown>;
    return [key, select];
  }));
}

/** Draws a Vega-Lite chart as SVG text. Its formulas are read by an interpreter, because the page allows no eval. */
export async function chartSvg(source: string, dark: boolean, width: number): Promise<{ svg: string; width: number }> {
  const spec = readSpec(source);
  if (outside(spec)) await refuse();
  const single = 'mark' in spec || 'layer' in spec;
  if (!single && !['hconcat', 'vconcat', 'concat', 'facet', 'repeat', 'spec'].some(key => key in spec)) {
    throw new Error('The chart has no "mark", so there is nothing to draw.');
  }
  const lite = { ...still(spec) as object, ...(single && (spec.width === undefined || spec.width === 'container') ? { width, autosize: { type: 'fit-x', contains: 'padding' } } : {}),
    ...(spec.height === 'container' ? { height: 260 } : {}) } as unknown as TopLevelSpec;
  const problems: string[] = [];
  const logger = { warn: () => logger, info: () => logger, debug: () => logger, level: () => logger,
    error: (...args: unknown[]) => { problems.push(args.map(String).join(' ')); return logger; } };
  const compiled = compile(lite, { config: chartConfig(dark) as never, logger: logger as never }).spec as Spec;
  const view = new View(parse(compiled, undefined, { ast: true } as never), { expr: expressionInterpreter, loader: closed, renderer: 'none', logger: logger as never } as never);
  try {
    const svg = await view.toSVG();
    if (problems.length) throw new Error(problems[0]);
    return { svg, width: Number(/^<svg[^>]*\swidth="([\d.]+)"/.exec(svg)?.[1] ?? width) };
  } finally { view.finalize(); }
}
