import { useState } from 'react';
import type { ToolStep } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { answered, Receipt } from './receipt';
import { noteText, type StepNote } from './step-errors';
import { rich } from './text';
import { StepStatus } from './utility-panels';
import { happened, stepTitle } from './work-activity';
import { elapsedText } from './working-line';

export interface Preview { head: string[]; hidden: number; tail: string[] }
/** The first lines say what ran and the last ones how it went. A command the owner typed shows more of itself. */
export function outputPreview(output: string, typed = false): Preview {
  const lines = output.split('\n'), head = typed ? 25 : 2, tail = typed ? 25 : 3;
  // One line is never hidden: the line that says so takes the same room.
  if (lines.length <= head + tail + 1) return { head: lines, hidden: 0, tail: [] };
  return { head: lines.slice(0, head), hidden: lines.length - head - tail, tail: lines.slice(-tail) };
}

/** What the command itself wrote, without the line Orbit puts first for the model. */
export function commandOutput(text: string) {
  const output = text.replace(/^Orbit tool result \(run_command\):\n/, '').replace(/^Command (?:completed|stopped|timed-out|failed)\.(?: Exit code -?\d+\.)?(?:\r?\n|$)/, '')
    .replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
  return output === '(No output)' ? '' : output;
}

/** "exit 1 · 4.2 s", for a command that failed or took a second or more. */
export function commandEnd({ exitCode, commandState, ms }: Pick<ToolStep, 'exitCode' | 'commandState' | 'ms'>) {
  const how = commandState === 'stopped' ? uiText(en.command_was_stopped) : commandState === 'timed-out' ? uiText(en.command_timed_out) : exitCode ? uiText(en.command_exit, exitCode) : '';
  const time = ms === undefined || !how && ms < 1000 ? '' : ms < 9950 ? uiText(en.s, (ms / 1000).toFixed(1)) : elapsedText(ms);
  return { how, time };
}

/** What an error means for the work: corrected since, back again, or going around in circles. */
export function StepNoteLine({ note }: { note?: StepNote }) {
  const words = noteText(note);
  return words ? <p className={'step-note' + (!note!.corrected && note!.times > 2 ? ' warning' : '')}>{words}</p> : null;
}

export function CommandRow({ step, text, open = false, note }: { step: ToolStep; text: string; open?: boolean; note?: StepNote }) {
  const [all, setAll] = useState(open);
  const output = commandOutput(text), { head, hidden, tail } = outputPreview(output, step.typed), { how, time } = commandEnd(step);
  const command = String(step.params.command ?? '').replace(/\s+/g, ' ').trim();
  return <div className="tool-output command-row">
    <div className="command-line">
      <span className="command-name">{answered(step) ? <Receipt step={step}/> : <><StepStatus state={exitedBadly(step) ? 'failed' : step.status} quiet={note?.corrected}/> {command ? rich(happened(step) ? en.activity_ran_command : en.activity_run_command, <code title={command}>{command}</code>) : stepTitle(step)}</>}</span>
      {(how || time) && <span className="command-end">{how && <span className={note?.corrected ? undefined : 'negative'}>{how}</span>}{how && time && ' · '}{time}</span>}
    </div>
    <StepNoteLine note={note}/>
    {output && <pre className={all ? 'scroll' : undefined} tabIndex={all ? 0 : undefined}>{all || !hidden ? output : <>{head.join('\n')}{'\n'}
      <span className="command-hidden">{uiText(en.command_more_lines, hidden)}</span>{'\n'}{tail.join('\n')}</>}</pre>}
    {hidden > 0 && <button type="button" className="fleet-toggle" aria-expanded={all} onClick={() => setAll(!all)}>{uiText(all ? en.queue_less : en.command_show_all)}</button>}
  </div>;
}
const exitedBadly = (step: ToolStep) => Boolean(step.exitCode);
