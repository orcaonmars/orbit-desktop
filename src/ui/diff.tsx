import { diffLines } from 'diff';
import type { WorkspaceChange } from '../shared';

type Row = { before?: number; after?: number; text: string; kind?: 'added' | 'removed' };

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

function DiffRows({ rows, side, empty }: {
  rows: Row[]; side?: 'before' | 'after'; empty: string;
}) {
  return <pre className="scroll diff-code" tabIndex={0} aria-label={side === 'before' ? 'Before' : side === 'after' ? 'After' : 'Inline diff'}>
    {rows.length ? rows.map((row, index) => <span className={['diff-row', row.kind, side ? 'diff-one-number' : 'diff-two-numbers'].filter(Boolean).join(' ')} key={index}>
      {side
        ? <span className="diff-line-number" aria-hidden="true">{row[side]}</span>
        : <><span className="diff-line-number" aria-hidden="true">{row.before}</span><span className="diff-line-number" aria-hidden="true">{row.after}</span></>}
      <span className="diff-sign" aria-label={row.kind ? row.kind + ' line' : undefined}>{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</span>
      <span>{row.text || ' '}</span>
    </span>) : <span className="diff-empty">{empty}</span>}
  </pre>;
}

export function ChangePreview({ changes }: { changes: WorkspaceChange[] }) {
  return <div className="diff-list">{changes.map(change => {
    const rows = changesBetween(change.before, change.after);
    const before = rows?.filter(row => row.before !== undefined) ??
      lines(change.before ?? '').map((text, index) => ({ text, before: index + 1 }));
    const after = rows?.filter(row => row.after !== undefined) ??
      lines(change.after ?? '').map((text, index) => ({ text, after: index + 1 }));
    return <section className="diff-file" key={change.path}>
      <div className="diff-label"><strong>{change.path}</strong><span>{change.before === null ? 'New file' : change.after === null ? 'Remove file' : 'Edit'}</span></div>
      <div className="diff-columns">
        <div><p>Before</p><DiffRows rows={before} side="before" empty={change.before === null ? '(file does not exist)' : '(empty file)'}/></div>
        <div><p>After</p><DiffRows rows={after} side="after" empty={change.after === null ? '(file does not exist)' : '(empty file)'}/></div>
      </div>
      <div className="diff-inline">
        <DiffRows rows={rows ?? []} empty={rows ? '(empty file)' : 'Diff is too large for inline display.'}/>
      </div>
    </section>;
  })}</div>;
}
