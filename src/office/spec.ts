import { columnName, readFormula, type Area } from './formula';
import { readJson } from './json';

// Everything in this folder but page.ts is the same in both apps: scripts/drawings/office in Pagoda for Android. An old
// WebView runs it there, so it uses no newer methods, such as at() on a list.

/** What a model writes between slides or sheets tags, read and checked. */
export type OfficeKind = 'slides' | 'sheets';
export interface Item { text: string; level: number }
export interface Chart { type: 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut'; labels: string[]; series: { name: string; values: (number | null)[] }[] }
export type Body = { is: 'title' | 'section' } | { is: 'bullets'; items: Item[] } | { is: 'columns'; columns: { heading: string; items: Item[] }[] }
  | { is: 'table'; header: string[]; rows: string[][] } | { is: 'chart'; chart: Chart; items: Item[] } | { is: 'quote'; text: string; by: string };
export interface Slide { title: string; subtitle: string; notes: string; body: Body }
export type Cell = null | string | number | boolean | { date: string } | { formula: string };
export type Format = 'general' | 'text' | 'integer' | 'number' | 'percent' | 'date' | { money: string };
export interface Column { header: string; format: Format; width?: number }
export interface Sheet { name: string; columns: Column[]; rows: Cell[][] }
export type Spec = { kind: 'slides'; slides: Slide[] } | { kind: 'sheets'; sheets: Sheet[] };

/** Why a file can't be made, in words for the model that wrote it. */
export class SpecError extends Error {
  constructor(readonly problems: readonly string[]) { super(problems.join(' ')); }
}

const most = { slides: 100, sheets: 20, rows: 5000, columns: 100, cells: 200_000, points: 200, series: 8, problems: 8 };
type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
/** One line of plain text. A number or a yes is written out; anything else gives nothing. */
const words = (value: unknown, limit = 4000): string => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
  ? String(value).replace(/\r\n?/g, '\n').replace(/[^\P{C}\n‍]/gu, '').trim().slice(0, limit) : '';

export function readSpec(kind: OfficeKind, text: string): Spec {
  const problems: string[] = [];
  const add = (problem: string) => { if (problems.length < most.problems) problems.push(problem); };
  let value: unknown;
  try { value = readJson(text); } catch (error) {
    throw new SpecError(['The JSON can’t be read: ' + (error instanceof Error ? error.message : '').replace(/\s+/g, ' ').slice(0, 200)]);
  }
  const parts = Array.isArray(value) ? value : list(fields(value)?.[kind]);
  if (!parts.length) throw new SpecError(['There is no list named “' + kind + '”.']);
  if (parts.length > most[kind]) throw new SpecError(['There are more than ' + most[kind] + ' ' + kind + '.']);
  const spec: Spec = kind === 'slides' ? { kind, slides: parts.flatMap((part, index) => readSlide(part, index, add)) } : { kind, sheets: readSheets(parts, add) };
  if (problems.length) throw new SpecError(problems);
  return spec;
}

function readItems(value: unknown, level = 0): Item[] {
  return list(value).flatMap(part => {
    if (Array.isArray(part)) return readItems(part, level + 1);
    const about = fields(part);
    if (!about) { const text = words(part).replace(/^[-*•]\s+/, ''); return text ? [{ text, level: Math.min(2, level) }] : []; }
    const text = words(about.text), own = typeof about.level === 'number' ? Math.max(0, Math.floor(about.level)) : level;
    return [...text ? [{ text, level: Math.min(2, own) }] : [], ...readItems(about.bullets ?? about.sub, own + 1)];
  });
}

/** One slide, or several with the same title when a model put more on it than fits side by side. */
function readSlide(value: unknown, index: number, add: (problem: string) => void): Slide[] {
  const about = fields(value), where = 'Slide ' + (index + 1);
  if (!about) { add(where + ' is not an object.'); return []; }
  const title = words(about.title, 300), subtitle = words(about.subtitle, 500), notes = words(about.notes, 20_000);
  const items = readItems(about.bullets ?? about.text);
  const bodies: Body[] = [];
  if (about.chart !== undefined) {
    const chart = readChart(about.chart, where, add);
    if (chart) bodies.push({ is: 'chart', chart, items });
  } else if (items.length) bodies.push({ is: 'bullets', items });
  const columns = list(about.columns).map(column => ({ heading: words(fields(column)?.heading ?? fields(column)?.title, 200),
    items: readItems(fields(column) ? fields(column)!.bullets ?? fields(column)!.text : column) })).filter(column => column.heading || column.items.length);
  if (columns.length > 3) add(where + ' has more than three columns.');
  if (columns.length) bodies.push({ is: 'columns', columns });
  if (about.table !== undefined) {
    const table = readTable(about.table, where, add);
    if (table) bodies.push(table);
  }
  if (about.quote !== undefined) {
    const quote = fields(about.quote), text = words(quote ? quote.text : about.quote, 1000);
    if (text) bodies.push({ is: 'quote', text, by: words(quote?.by, 200) });
  }
  if (!bodies.length) {
    if (!title) { add(where + ' has no title and nothing on it.'); return []; }
    return [{ title, subtitle, notes, body: { is: index ? 'section' : 'title' } }];
  }
  return bodies.map((body, number) => ({ title, subtitle: number ? '' : subtitle, notes: number ? '' : notes, body }));
}

function readTable(value: unknown, where: string, add: (problem: string) => void): Body | undefined {
  const about = fields(value), rows = list(about ? about.rows : value).map(row => list(row).map(cell => words(cell, 1000)));
  const header = about?.header === undefined ? rows.shift() ?? [] : list(about.header).map(cell => words(cell, 300));
  if (!header.length || !rows.length) { add(where + ' has a table without a header or rows.'); return undefined; }
  const wide = Math.max(header.length, ...rows.map(row => row.length));
  if (wide > 8) { add(where + ' has a table with more than 8 columns.'); return undefined; }
  const full = (row: string[]) => Array.from({ length: wide }, (_, column) => row[column] ?? '');
  return { is: 'table', header: full(header), rows: rows.slice(0, most.points).map(full) };
}

const chartTypes: Record<string, Chart['type']> = { column: 'column', bar: 'bar', line: 'line', area: 'area', pie: 'pie', doughnut: 'doughnut', donut: 'doughnut' };
function readChart(value: unknown, where: string, add: (problem: string) => void): Chart | undefined {
  const about = fields(value), type = chartTypes[words(about?.type ?? 'column').toLowerCase()];
  if (!about || !type) { add(where + ' has a chart whose type is not column, bar, line, area, pie or doughnut.'); return undefined; }
  const labels = list(about.labels).map(label => words(label, 200));
  const series = list(about.series).map((part, index) => ({ name: words(fields(part)?.name, 200) || 'Series ' + (index + 1),
    values: list(fields(part)?.values).map(number) }));
  const round = type === 'pie' || type === 'doughnut';
  if (!labels.length || !series.length) add(where + ' has a chart without labels or series.');
  else if (labels.length > most.points || series.length > most.series) add(where + ' has a chart with more than ' + most.points + ' labels or ' + most.series + ' series.');
  else if (series.some(part => part.values.length !== labels.length)) add(where + ' has a chart with a series that doesn’t have one value for each label.');
  else if (series.some(part => part.values.includes(undefined))) add(where + ' has a chart with a value that is not a number.');
  else if (round && (series.length > 1 || series[0].values.some(part => (part ?? 0) < 0))) add(where + ' has a ' + type + ' chart that needs one series without negative values.');
  else return { type, labels, series: series as Chart['series'] };
  return undefined;
}

/** A number, also one that was written as text. Nothing for a gap, undefined for anything else. */
function number(value: unknown): number | null | undefined {
  if (value === null || value === '') return null;
  const found = typeof value === 'string' && /^\s*-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\s*$/.test(value) ? Number(value.replace(/,/g, '')) : value;
  return typeof found === 'number' && Number.isFinite(found) ? found : undefined;
}

function readSheets(parts: unknown[], add: (problem: string) => void): Sheet[] {
  const names = new Map<string, string>(), taken = new Set<string>();
  const named = parts.map((part, index) => {
    const own = words(fields(part)?.name, 200) || 'Sheet ' + (index + 1);
    // Excel allows 31 letters, not these signs, and no name twice.
    const plain = own.replace(/[\\/?*[\]:\n]+/g, ' ').replace(/\s+/g, ' ').replace(/^[' ]+|[' ]+$/g, '') || 'Sheet ' + (index + 1);
    let name = plain.slice(0, 31).trim();
    for (let copy = 2; taken.has(name.toLowerCase()) || name.toLowerCase() === 'history'; copy++) name = plain.slice(0, 27).trim() + ' ' + copy;
    taken.add(name.toLowerCase());
    if (!names.has(own.toLowerCase())) names.set(own.toLowerCase(), name);
    return name;
  });
  for (const name of named) if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  const reads = new Map<string, Area[]>();
  let cells = 0;
  const sheets = parts.flatMap((part, index): Sheet[] => {
    const about = fields(part), name = named[index];
    if (!about) { add(name + ' is not an object.'); return []; }
    const columns = list(about.columns).map(readColumn), rows = list(about.rows);
    const wide = Math.max(columns.length, ...rows.map(row => list(row).length));
    cells += wide * rows.length;
    if (!columns.length) { add('The sheet “' + name + '” has no columns.'); return []; }
    if (wide > most.columns || rows.length > most.rows || cells > most.cells) { add('The sheet “' + name + '” is too large.'); return []; }
    while (columns.length < wide) columns.push({ header: '', format: 'general' });
    return [{ name, columns, rows: rows.map((row, line) => list(row).map((cell, column) => {
      const place = columnName(column + 1) + (line + 2);
      try {
        const read = readCell(cell, columns[column].format, sheet => names.get(sheet.toLowerCase()));
        if (read && typeof read === 'object' && 'reads' in read) {
          reads.set(name + '!' + place, read.reads.map(area => ({ ...area, sheet: area.sheet ?? name })));
          return { formula: read.text };
        }
        return read;
      } catch (error) {
        add('Cell ' + place + ' of “' + name + '”: ' + (error as Error).message);
        return null;
      }
    })) }];
  });
  const loop = circle(reads);
  if (loop) add('Cell ' + loop.replace(/^(.*)!(.*)$/, '$2 of “$1”') + ' uses its own result.');
  return sheets;
}

function readColumn(value: unknown): Column {
  const about = fields(value);
  if (!about) return { header: words(value, 1000), format: 'general' };
  const width = number(about.width), format = words(about.format, 40).toLowerCase(), money = /^(?:money|currency)[: ]*([a-z]{3})?$/.exec(format);
  return { header: words(about.header ?? about.name, 1000), ...(width && width > 0 && { width: Math.min(100, Math.max(4, width)) }),
    format: money ? { money: (money[1] ?? 'usd').toUpperCase() } : (['text', 'integer', 'number', 'percent', 'date'] as const).find(name => name === format) ?? 'general' };
}

function readCell(value: unknown, format: Format, sheet: (name: string) => string | undefined) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') throw new Error('A cell holds text, a number, true, false or null.');
  if (/^\s*=/.test(value) && format !== 'text') return readFormula(value, sheet);
  if (value.length > 32_000) throw new Error('The text is too long for one cell.');
  if (format === 'date') {
    const [, year, month, day] = /^\s*(\d{4})-(\d\d)-(\d\d)(?:T.*)?\s*$/.exec(value) ?? [];
    // Excel counts its days from 1900, and the first two months of that year wrongly.
    if (year && Number(year) > 1900 && new Date(year + '-' + month + '-' + day).getUTCDate() === Number(day)) return { date: year + '-' + month + '-' + day };
  }
  if (format === 'percent' && /^\s*-?\d+(?:\.\d+)?\s*%\s*$/.test(value)) return Number((parseFloat(value) / 100).toPrecision(12));
  if (format !== 'text' && format !== 'general' && format !== 'date') { const found = number(value); if (found !== undefined) return found; }
  return words(value, 32_000);
}

/** The first formula that reads its own result, by itself or through others. Excel shows a warning and a zero for those. */
function circle(reads: Map<string, Area[]>): string | undefined {
  /** For each sheet and column, the rows that hold a formula, from top to bottom. */
  const columns = new Map<string, number[]>();
  for (const id of reads.keys()) {
    const [, column, row] = /^(.*![A-Z]+)(\d+)$/.exec(id)!, rows = columns.get(column);
    if (rows) rows.push(Number(row)); else columns.set(column, [Number(row)]);
  }
  const state = new Map<string, 'open' | 'done'>();
  for (const start of reads.keys()) {
    if (state.has(start)) continue;
    const path = [{ id: start, next: inside(start) }];
    state.set(start, 'open');
    while (path.length) {
      const top = path[path.length - 1], step = top.next.next();
      if (step.done) { state.set(top.id, 'done'); path.pop(); continue; }
      const seen = state.get(step.value);
      if (seen === 'open') return step.value;
      if (!seen) { state.set(step.value, 'open'); path.push({ id: step.value, next: inside(step.value) }); }
    }
  }
  return undefined;
  function* inside(id: string): Generator<string, undefined> {
    for (const area of reads.get(id)!) for (let at = area.left; at <= Math.min(area.right, most.columns); at++) {
      const column = area.sheet + '!' + columnName(at);
      for (const row of columns.get(column) ?? []) if (row >= area.top && row <= area.bottom) yield column + row;
    }
    return undefined;
  }
}

const escaped = (text: string) => text.replace(/[\\`*_[\]<>$|#~]/g, '\\$&').replace(/\n+/g, ' ');
/** Bold is the one mark that slides keep. */
export const runs = (text: string) => text.split(/\*\*(.+?)\*\*/s).map((part, index) => ({ text: part, bold: index % 2 === 1 })).filter(part => part.text);
const marked = (text: string) => runs(text).map(run => run.bold && run.text.trim() === run.text ? '**' + escaped(run.text) + '**' : escaped(run.text)).join('');
const bullets = (items: Item[]) => items.map(item => '  '.repeat(item.level) + '- ' + marked(item.text)).join('\n');
const table = (rows: string[][]) => [rows[0], rows[0].map(() => '---'), ...rows.slice(1)].map(row => '| ' + row.join(' | ') + ' |').join('\n');

/** The same content as Markdown, for reading it in the chat, copying it and saving a whole chat. [rows] is the most of a sheet it holds. */
export function asMarkdown(spec: Spec, rows = Infinity): string {
  if (spec.kind === 'slides') return spec.slides.map((slide, index) => {
    const { body } = slide, head = '## ' + (index + 1) + '. ' + escaped(slide.title || '…');
    const inside = body.is === 'bullets' ? bullets(body.items)
      : body.is === 'columns' ? body.columns.map(column => [column.heading && '**' + escaped(column.heading) + '**', bullets(column.items)].filter(Boolean).join('\n\n')).join('\n\n')
      : body.is === 'table' ? table([body.header, ...body.rows].map(row => row.map(marked)))
      : body.is === 'chart' ? [table([['', ...body.chart.series.map(part => escaped(part.name))],
        ...body.chart.labels.map((label, at) => [escaped(label), ...body.chart.series.map(part => String(part.values[at] ?? ''))])]), bullets(body.items)].filter(Boolean).join('\n\n')
      : body.is === 'quote' ? '> ' + marked(body.text) + (body.by && '\n>\n> ' + escaped(body.by)) : '';
    return [head, escaped(slide.subtitle), inside, slide.notes && '*' + escaped(slide.notes) + '*'].filter(Boolean).join('\n\n');
  }).join('\n\n');
  return spec.sheets.map(sheet => {
    const shown = sheet.rows.slice(0, rows).map(row => sheet.columns.map((_, column) => {
      const cell = row[column] ?? null;
      return cell === null ? '' : typeof cell === 'object' ? 'date' in cell ? cell.date : '`=' + cell.formula.replace(/_xlfn\./g, '').replace(/\|/g, '\\|') + '`' : escaped(String(cell));
    }));
    return '## ' + escaped(sheet.name) + '\n\n' + table([sheet.columns.map(column => escaped(column.header)), ...shown])
      + (sheet.rows.length > rows ? '\n\n… +' + (sheet.rows.length - rows) : '');
  }).join('\n\n');
}
