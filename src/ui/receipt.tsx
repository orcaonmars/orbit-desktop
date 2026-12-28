import type { ToolStep } from '../shared';
import { message as uiText } from './locale';
import * as en from './locales/en';
import { rich } from './text';
import { Icon } from './visuals';
import { stepTitle } from './work-activity';

/** One line on what a person answered, in place of the card. */
export function Receipt({ step }: { step: ToolStep }) {
  const yes = step.status === 'approved', { command, path } = step.params;
  const line = String(command ?? '').replace(/\s+/g, ' ').trim();
  const code = <code title={line.length > 80 ? line : undefined}>{line.length > 80 ? line.slice(0, 79) + '…' : line}</code>;
  return <span className={'receipt' + (yes ? ' yes' : '')}><Icon name={yes ? 'check' : 'close'} size={16}/><span>{command !== undefined ? rich(!yes ? en.receipt_not_run : step.decision === 'project' ? en.receipt_project : en.receipt_ran, code)
    : yes ? stepTitle(step) : (step.name === 'edit_file' || step.name === 'write_file') && path ? rich(en.receipt_not_edited, <code>{path}</code>)
      : uiText(en.receipt_not_allowed)}</span></span>;
}
/** A step that failed after a yes keeps its own state, because a check would read as success. */
export const answered = (step?: ToolStep) => Boolean(step?.decision) && (step!.status === 'approved' || step!.status === 'rejected');
