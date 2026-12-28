import type { Message, ToolStep } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';

/** What a failed step says about the ones around it. */
export interface StepNote {
  /** How often this error came back since the last message, with this one. */
  times: number;
  /** The same thing worked later, so the error needs nobody. */
  corrected?: boolean;
}

/** "Same error again". A single error speaks for itself. */
export function noteText(note: StepNote | undefined) {
  if (!note) return '';
  if (note.corrected) return uiText(en.step_corrected);
  return note.times > 2 ? uiText(en.step_stuck, note.times) : note.times > 1 ? uiText(en.step_again) : '';
}

const failed = (step: ToolStep) => !step.typed && (step.status === 'failed' || step.status === 'approved' && (Boolean(step.exitCode) || step.commandState === 'failed' || step.commandState === 'timed-out'));
/** Writing a file corrects an edit of it that did not fit. */
const target = ({ name, params }: ToolStep) => (name === 'write_file' ? 'edit_file' : name) + ' ' + String(params.path ?? params.command ?? '').trim();
/** Times, line numbers and addresses differ between two runs of the same mistake. */
const error = (step: ToolStep) => step.name + ' ' + (step.output ?? '').replace(/\b(?:0x)?[\da-f]*\d[\da-f]*\b/gi, '#').replace(/\s+/g, ' ').trim().slice(0, 600);

export function stepNotes(messages: readonly Message[], stepOf: (id: string | undefined) => ToolStep | undefined): Map<string, StepNote> {
  const notes = new Map<string, StepNote>();
  let open: { note: StepNote; target: string; error: string }[] = [];
  for (const message of messages) {
    if (message.role === 'user' && !message.displayOnly) open = [];
    const step = message.role === 'tool' ? stepOf(message.toolId ?? message.text) : undefined;
    if (!step) continue;
    if (failed(step)) {
      const item = { target: target(step), error: error(step) };
      const note = { times: open.filter(other => other.error === item.error).length + 1 };
      open.push({ note, ...item });
      notes.set(message.id, note);
    } else if (step.status === 'approved') {
      const done = target(step);
      for (const item of open) if (item.target === done) item.note.corrected = true;
      open = open.filter(item => item.target !== done);
    }
  }
  return notes;
}
