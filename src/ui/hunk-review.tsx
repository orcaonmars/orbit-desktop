import * as en from './locales/en';
import { message as uiText } from './locale';
import { useMemo, useState } from 'react';
import { projectHunks, reviewHunks, selectionText, type Hunk, type HunkSelection } from '../hunks';
import type { ToolStep, WorkspaceChange } from '../shared';

export async function reviewSelection(thread: string, step: string, source: WorkspaceChange[], indices: number[], selected: WorkspaceChange[]): Promise<HunkSelection> {
  const text = selectionText(thread, step, source, indices, selected);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return { indices, checksum };
}

export function HunkChoices({ changes, hunks, indices, toggle }: {
  changes: WorkspaceChange[]; hunks: Hunk[]; indices: number[]; toggle: (index: number) => void;
}) {
  return <details className="tool-output">
    <summary>{uiText(en.choose_changes_of_selected, indices.length, hunks.length)}</summary>
    <div role="group" aria-label={uiText(en.changes_to_include)}>
      {hunks.map(({ file, line, cut, add }, index) => {
        const source = changes[file];
        const where = source.before === null ? 'new file' : source.after === null ? 'remove file' : 'line ' + line;
        const sample = (add || cut).trim().split(/\r?\n/, 1)[0].slice(0, 72);
        return <label key={index} className="checkbox">
          <input type="checkbox" checked={indices.includes(index)} onChange={() => toggle(index)}/>
          <span className="path-text">{source.path}, {where}{sample && ': ' + sample}</span>
        </label>;
      })}
    </div>
    <p className="muted">{uiText(en.only_the_checked_changes_appear_in_the_preview_nothing)}</p>
  </details>;
}

export function useHunkReview(step?: ToolStep) {
  const [choice, setChoice] = useState<{ step: string; source: string; indices: number[] }>();
  const source = step?.changes;
  const hunks = useMemo(() => source ? reviewHunks(source) : [], [source]);
  if (!step || !source) return;
  const chosen = choice?.step === step.id ? choice.indices : undefined;
  if (hunks.length < 2 && !chosen) return;
  // A timed-out re-diff must never widen a prior selection to the full proposal.
  if (chosen && (choice?.source !== JSON.stringify(source) || hunks.length < 2 || chosen.some(index => index >= hunks.length))) {
    return { preview: [], choices: <p role="alert">{uiText(en.this_preview_changed_reject_it_and_request_a_fresh)}</p> };
  }
  const all = hunks.map((_, index) => index);
  const indices = chosen ?? all;
  const preview = chosen ? projectHunks(source, hunks, indices) : source;
  const toggle = (index: number) => {
    const next = all.filter(i => indices.includes(i) !== (i === index));
    setChoice(next.length === all.length ? undefined : { step: step.id, source: JSON.stringify(source), indices: next });
  };
  return {
    choices: <HunkChoices changes={source} hunks={hunks} indices={indices} toggle={toggle}/>,
    preview, label: uiText(en.review_copy_31, indices.length, hunks.length),
    selection: chosen ? (thread: string) => reviewSelection(thread, step.id, source, indices, preview) : undefined,
  };
}
