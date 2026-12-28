import * as en from './locales/en';
import { message as uiText } from './locale';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { diffLines } from 'diff';
import type { WorkspaceChange } from '../shared';

export type Row = { before?: number; after?: number; text: string; kind?: 'added' | 'removed' };
/** Unchanged lines left out between two changes, from the line at `at`. */
export type Gap = { gap: number; at: number };
const context = 3;

function lines(value: string): string[] {
  return value ? value.replace(/\r?\n$/, '').split(/\r?\n/) : [];
}

function changesBetween(before: string | null, after: string | null): Row[] | undefined {
  const changes = diffLines(before ?? '', after ?? '', { timeout: 150, maxEditLength: 2000 });
  let previousLine = 0;
  let nextLine = 0;
  return changes?.flatMap(change => lines(change.value).map(text => ({
    before: change.added ? undefined : ++previousLine,
    after: change.removed ? undefined : ++nextLine,
    text,
    kind: change.added ? 'added' : change.removed ? 'removed' : undefined,
  })));
}

/** Three lines around each change stay. A shorter stretch than the mark would save is shown. */
export function foldRows(rows: Row[], opened: ReadonlySet<number> = new Set()): (Row | Gap)[] {
  if (!rows.some(row => row.kind)) return rows;
  const near = new Set<number>();
  rows.forEach((row, index) => { if (row.kind) for (let at = index - context; at <= index + context; at++) near.add(at); });
  const shown: (Row | Gap)[] = [];
  for (let at = 0; at < rows.length;) {
    let end = at;
    while (end < rows.length && !near.has(end)) end++;
    if (end - at > 1 && !opened.has(at)) shown.push({ gap: end - at, at });
    else shown.push(...rows.slice(at, end));
    at = end;
    while (at < rows.length && near.has(at)) shown.push(rows[at++]!);
  }
  return shown;
}

/** Added and removed lines, or nothing when the files are too different to compare quickly. */
export function lineCounts(changes: readonly WorkspaceChange[]): { added: number; removed: number } | undefined {
  let added = 0, removed = 0;
  for (const change of changes) {
    const rows = changesBetween(change.before, change.after);
    if (!rows) return undefined;
    for (const { kind } of rows) if (kind === 'added') added++; else if (kind) removed++;
  }
  return { added, removed };
}

/** "+42 −7" beside the name of what changed. */
export function LineCounts({ changes }: { changes: readonly WorkspaceChange[] }) {
  const counts = useMemo(() => lineCounts(changes), [changes]);
  return counts && <span className="diff-counts"><span className="positive"><span aria-hidden="true">+{counts.added}</span><span className="visually-hidden">{uiText(en.diff_added_count, counts.added)}</span></span> <span className="negative"><span aria-hidden="true">−{counts.removed}</span><span className="visually-hidden">{uiText(en.diff_removed_count, counts.removed)}</span></span></span>;
}

const number = (line?: number) => <span className="diff-line-number" aria-hidden="true">{line}</span>;

/** A line number that starts a comment. */
export function LineNumber({ line, pick }: { line: number; pick: () => void }) {
  return <button type="button" className="diff-line-number diff-line-pick" tabIndex={-1} aria-label={uiText(en.fleet_lead_comment_line, line)} title={uiText(en.fleet_lead_comment_line, line)} onClick={pick}>{line}</button>;
}

/** Where each changed stretch ends, in the order `reviewHunks` finds them. */
function runEnds(rows: readonly (Row | Gap)[]): Map<number, number> {
  const ends = new Map<number, number>();
  rows.forEach((row, index) => {
    const next = rows[index + 1];
    if ('kind' in row && row.kind && !(next && 'kind' in next && next.kind)) ends.set(index, ends.size);
  });
  return ends;
}

function DiffRows({ rows, side, empty, mark, unfold, under }: {
  rows: (Row | Gap)[]; unfold: (at: number) => void; side?: 'before' | 'after'; empty: string; mark?: (line: number) => ReactNode;
  /** Goes under each changed stretch, by its number. */
  under?: (change: number) => ReactNode;
}) {
  const ends = under && runEnds(rows);
  return <pre className="scroll diff-code" tabIndex={0} role="region" aria-label={side === 'before' ? uiText(en.before) : side === 'after' ? uiText(en.after) : uiText(en.inline_diff)}>
    {rows.length ? rows.map((row, index) => <Fragment key={index}>{'gap' in row ? <button type="button" className="diff-gap" aria-label={uiText(en.diff_show_unchanged, row.gap)} title={uiText(en.diff_show_unchanged, row.gap)} onClick={() => unfold(row.at)}>⋮</button> : <span className={['diff-row', row.kind, side ? 'diff-one-number' : 'diff-two-numbers'].filter(Boolean).join(' ')}>
      {side !== 'after' && number(row.before)}
      {side !== 'before' && (mark && row.after ? mark(row.after) : number(row.after))}
      <span className="diff-sign" role={row.kind ? 'img' : undefined} aria-label={row.kind ? uiText(row.kind === 'added' ? en.diff_added_line : en.diff_removed_line) : undefined}>{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</span>
      <span>{row.text || ' '}</span>
    </span>}{ends?.has(index) && under!(ends.get(index)!)}</Fragment>) : <span className="diff-empty">{empty}</span>}
  </pre>;
}

/** `mark` draws the new file's line numbers. `footer` adds something under each file. */
export function ChangePreview({ changes, mark, footer }: { changes: WorkspaceChange[]; mark?: (path: string, line: number) => ReactNode; footer?: (path: string) => ReactNode }) {
  return <div className="diff-list">{changes.map(change => <DiffFile key={change.path} change={change} mark={mark && (line => mark(change.path, line))} footer={footer?.(change.path)}/>)}</div>;
}

/** One changed file. `actions` sits beside its name, and `under` puts the lines in one column with something below each change. */
export function DiffFile({ change, mark, footer, actions, under }: {
  change: WorkspaceChange; mark?: (line: number) => ReactNode; footer?: ReactNode; actions?: ReactNode; under?: (change: number) => ReactNode;
}) {
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const all = useMemo(() => changesBetween(change.before, change.after), [change.before, change.after]);
  const rows = all && foldRows(all, opened), unfold = (at: number) => setOpened(new Set([...opened, at]));
  const before = rows?.filter(row => 'gap' in row || row.before !== undefined) ??
    lines(change.before ?? '').map((text, index) => ({ text, before: index + 1 }));
  const after = rows?.filter(row => 'gap' in row || row.after !== undefined) ??
    lines(change.after ?? '').map((text, index) => ({ text, after: index + 1 }));
  return <section className="diff-file">
    <div className="diff-label"><strong role="heading" aria-level={3}>{change.path}</strong><span>{change.before === null ? uiText(en.new_file) : change.after === null ? uiText(en.remove_file) : uiText(en.edit)}</span>{actions}</div>
    {!under && <div className="diff-columns">
      <div><p>{uiText(en.before)}</p><DiffRows rows={before} unfold={unfold} side="before" empty={uiText(change.before === null ? en.diff_file_absent : en.diff_file_empty)}/></div>
      <div><p>{uiText(en.after)}</p><DiffRows rows={after} unfold={unfold} side="after" mark={mark} empty={uiText(change.after === null ? en.diff_file_absent : en.diff_file_empty)}/></div>
    </div>}
    <div className={under ? undefined : 'diff-inline'}>
      <DiffRows rows={rows ?? []} unfold={unfold} mark={mark} under={under} empty={uiText(rows ? en.diff_file_empty : en.diff_too_large_inline)}/>
    </div>
    {footer}
  </section>;
}
