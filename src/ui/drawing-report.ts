import { problemLimit, type DrawingKind, type DrawingProblem, type DrawingReport } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';

const place = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1_000_000 ? value : undefined;

/** Reads what a sandboxed drawing page sent. The page is not trusted, so every part is checked and cut to size. */
export function readReport(data: unknown): DrawingReport | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const { orbitDiagram: state, height, problem } = data as Record<string, unknown>;
  if (state === 'ready') return { orbitDiagram: state, height: typeof height === 'number' && height > 0 && height < 100_000 ? Math.ceil(height) : undefined };
  if (state !== 'invalid' && state !== 'large') return undefined;
  if (state === 'large' || !problem || typeof problem !== 'object') return { orbitDiagram: state };
  const { message, line, column } = problem as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim()) return { orbitDiagram: state };
  return { orbitDiagram: state, problem: { message: message.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, problemLimit), line: place(line), column: place(column) } };
}

export function problemText({ message, line, column }: DrawingProblem): string {
  return line === undefined ? message : uiText(en.drawing_problem_at, line, column ?? 1, message);
}

const quoted = 4000;
/** The message that asks the model for a corrected drawing. It quotes the text, because a reply can hold several drawings. */
export function fixRequest(kind: DrawingKind, language: string, source: string, problem?: DrawingProblem): string {
  const reason = problem ? problemText(problem) : uiText(en.drawing_no_reason);
  const longest = Math.max(2, ...[...source.matchAll(/`+/g)].map(run => run[0].length));
  const fence = '`'.repeat(longest + 1);
  const block = fence + language + '\n' + source.slice(0, quoted) + (source.length > quoted ? '\n…' : '') + '\n' + fence;
  return uiText(kind === 'chart' ? en.fix_chart_request : en.fix_diagram_request, reason) + '\n\n' + block;
}
