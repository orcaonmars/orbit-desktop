/**
 * A program's last message is a report, not a review. The lead still inspects the
 * actual files and runs the owner's checks before anything can join the result.
 */
export interface ProgramHandoff {
  version: 1;
  taskId: string;
  status: 'done' | 'blocked';
  summary: string;
}

const marker = 'ORBIT_HANDOFF ';
const summaryLimit = 1000;
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/u;

/** Append to the same goal the lead gives a model worker, not in place of it. */
export function programHandoffInstruction(taskId: string): string {
  if (!idPattern.test(taskId)) throw new Error('Invalid task identifier.');
  return [
    'End your response with one handoff line. Start it with ORBIT_HANDOFF followed by a space and one JSON object.',
    'Use exactly the fields in this example, with the given version and taskId:',
    marker + JSON.stringify({ version: 1, taskId, status: 'done', summary: 'Describe the result.' }),
    'Use "done" only if you finished your part, or "blocked" if you could not. In "summary", state what changed or what blocked you.',
    'Keep the summary to one line of at most ' + summaryLimit + ' characters. Do not wrap the handoff in a code block or add anything after it.',
  ].join('\n');
}

/** Read one terminal record from this attempt. Never scan prose for JSON or accept a stale, partial or ambiguous report. */
export function readProgramHandoff(text: string, taskId: string): ProgramHandoff | undefined {
  if (!idPattern.test(taskId) || typeof text !== 'string' || text.length > 20_000) return;
  const lines = text.trimEnd().split(/\r?\n/u), last = lines.pop();
  if (!last?.startsWith(marker) || lines.some(line => line.startsWith(marker)) || last.length > 4096) return;
  try {
    const body = last.slice(marker.length);
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length !== 4 || record.version !== 1 || record.taskId !== taskId
      || (record.status !== 'done' && record.status !== 'blocked') || typeof record.summary !== 'string'
      || record.summary.length > summaryLimit || /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(record.summary)) return;
    // JSON.parse keeps the last of two identically named fields. This flat schema
    // has exactly four member separators; skip quoted strings (including escapes)
    // so a colon in the summary does not count. Extra separators mean an ambiguous report.
    const tokens = body.match(/"(?:\\.|[^"\\])*"|:/gu) ?? [];
    if (tokens.filter(token => token === ':').length !== 4) return;
    const summary = record.summary.trim();
    if (!summary) return;
    return { version: 1, taskId, status: record.status, summary };
  } catch { return; }
}
