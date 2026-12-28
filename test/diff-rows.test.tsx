import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Thread, ToolStep, WorkspaceChange } from '../src/shared';
import { ChangePreview, foldRows, lineCounts, type Row } from '../src/ui/diff';
import { EditedRow, WorkDone } from '../src/ui/edited-row';
import { mergeChanges } from '../src/work-changes';

const rows = (count: number, ...changed: number[]): Row[] => Array.from({ length: count }, (_, index) => ({ before: index + 1, after: index + 1, text: 'line ' + index, kind: changed.includes(index) ? 'added' as const : undefined }));
const outline = (shown: ReturnType<typeof foldRows>) => shown.map(row => 'gap' in row ? '⋮' + row.gap : row.text.slice(5)).join(' ');
const edit = (path: string, before: string | null, after: string | null, more: Partial<ToolStep> = {}): ToolStep =>
  ({ id: path + after, name: 'edit_file', args: { path }, status: 'approved', changes: [{ path, before, after }], ...more } as ToolStep);

describe('the lines of a diff', () => {
  it('keep three unchanged lines around a change and fold the rest', () => {
    expect(outline(foldRows(rows(30, 10)))).toBe('⋮7 7 8 9 10 11 12 13 ⋮16');
    expect(outline(foldRows(rows(30, 5, 20)))).toBe('⋮2 2 3 4 5 6 7 8 ⋮8 17 18 19 20 21 22 23 ⋮6');
  });

  it('are not folded for one line, or when nothing changed', () => {
    expect(outline(foldRows(rows(9, 4)))).toBe('0 1 2 3 4 5 6 7 8');
    expect(foldRows(rows(30))).toHaveLength(30);
  });

  it('come back when the mark is opened', () => {
    expect(outline(foldRows(rows(20, 10), new Set([0])))).toBe('0 1 2 3 4 5 6 7 8 9 10 11 12 13 ⋮6');
  });

  it('say how many are hidden, with a button for the keyboard', () => {
    const text = Array.from({ length: 30 }, (_, index) => 'line ' + index).join('\n');
    const html = renderToStaticMarkup(<ChangePreview changes={[{ path: 'a.md', before: text, after: text.replace('line 15', 'new') }]}/>);
    expect(html).toContain('aria-label="Show 12 unchanged lines"');
    expect(html).not.toContain('line 2<');
  });
});

describe('the count of changed lines', () => {
  it('adds up every file', () => {
    expect(lineCounts([{ path: 'a', before: '1\n2\n', after: '1\n3\n4\n' }, { path: 'b', before: null, after: 'x\ny\n' }])).toEqual({ added: 4, removed: 1 });
  });
});

describe('the end of a task', () => {
  const thread = (status: string, ...steps: ToolStep[]) => ({ id: 't', messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }, { id: 'a', role: 'assistant', text: 'There.', status }], steps }) as unknown as Thread;
  const html = (item: Thread) => renderToStaticMarkup(<WorkDone thread={item} open={() => undefined}/>);
  const changed = edit('a.md', '1\n', '2\n', { checkpoint: true, turn: 'q' });

  it('says Done and offers the review when files changed', () => {
    expect(html(thread('done', changed)).replace(/<[^>]+>/g, '|')).toMatch(/Done.*Review changes · 1 file/);
  });

  it('does not call a stopped task done', () => {
    expect(html(thread('cancelled', changed))).toContain('work-pill');
    expect(html(thread('cancelled', changed))).not.toContain('Done');
  });

  it('shows nothing when no file changed', () => {
    expect(html(thread('done'))).toBe('');
    expect(html(thread('done', changed, edit('a.md', '2\n', '1\n', { checkpoint: true, turn: 'q' })))).toBe('');
    expect(html(thread('done', edit('a.md', '1\n', '2\n', { checkpoint: true, turn: 'earlier' })))).toBe('');
  });
});

describe('edits in a row', () => {
  it('read as one change for each file', () => {
    expect(mergeChanges([edit('a', '1', '2'), edit('b', null, 'x'), edit('a', '2', '3')])).toEqual<WorkspaceChange[]>([{ path: 'a', before: '1', after: '3' }, { path: 'b', before: null, after: 'x' }]);
    expect(mergeChanges([edit('a', '1', '2'), edit('a', '2', '1')])).toEqual([]);
  });

  it('name one file, and count more', () => {
    const text = (steps: ToolStep[]) => renderToStaticMarkup(<EditedRow steps={steps}/>).split('</summary>')[0]!.replace(/<[^>]+>/g, '').trim();
    expect(text([edit('a.md', '1\n', '2\n')])).toContain('Edited a.md');
    expect(text([edit('a.md', null, '2\n')])).toContain('Wrote a.md');
    expect(text([edit('a.md', '1\n', '2\n'), edit('b.md', '1\n', '2\n')])).toContain('Edited 2 files');
    expect(text([edit('a.md', '1\n', '2\n'), edit('a.md', '2\n', '1\n')])).toBe('Edited a file and put it back as it was');
  });

  it('keep the check of a person who allowed them', () => {
    expect(renderToStaticMarkup(<EditedRow steps={[edit('a', '1', '2', { decision: 'once' })]}/>)).toContain('class="positive"');
    expect(renderToStaticMarkup(<EditedRow steps={[edit('a', '1', '2')]}/>).split('</summary>')[0]).not.toContain('<span class="positive"><svg');
  });
});
