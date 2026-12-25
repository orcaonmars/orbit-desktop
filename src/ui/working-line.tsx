import { useEffect, useRef, useState } from 'react';
import type { RunStep } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { keysOf } from './shortcuts';
import { OrbitIndicator } from './visuals';
import { controlName, short, siteName, stepTitle } from './work-activity';

/** One reply on its way. The window writes to it as words and steps arrive; this line reads it a few times a second. */
export interface Run {
  /** When the newest word arrived. */
  wrote?: number;
  step?: RunStep;
  /** Work done before a wait for approval. The wait itself is not counted. */
  before?: number;
}

const two = (value: number) => String(value).padStart(2, '0');

/** 59s, 1m 05s, 1h 02m 03s. The width only changes when a new unit starts. */
export function elapsedText(ms: number) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? uiText(en.elapsed_hours, hours, two(minutes % 60), two(seconds % 60))
    : minutes ? uiText(en.elapsed_minutes, minutes, two(seconds % 60)) : uiText(en.elapsed_seconds, seconds);
}

/** The same in a sentence, where nothing ticks: 2m 5s. */
function lengthText(ms: number) {
  const seconds = Math.round(ms / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? uiText(en.elapsed_hours, hours, minutes % 60, seconds % 60)
    : minutes ? uiText(en.elapsed_minutes, minutes, seconds % 60) : uiText(en.elapsed_seconds, seconds);
}

/** What a step is doing right now. Afterwards `stepTitle` has the same step in the past tense. */
export function workingTitle({ name, params, count }: Pick<RunStep, 'name' | 'params' | 'count'>): string {
  const path = params.path && params.path !== '.' ? short(params.path) : '';
  switch (name) {
    case 'read_file': return count > 1 ? uiText(en.working_reading_files, count) : path ? uiText(en.working_reading, path) : uiText(en.working_reading_file);
    case 'list_files': return path ? uiText(en.working_listing, path) : uiText(en.working_listing_folder);
    case 'search_files': {
      const action = params.pattern ? uiText(en.working_searching_for, short(params.pattern, 40)) : uiText(en.working_searching);
      return path ? uiText(en.activity_searched_path, action, path) : action;
    }
    case 'write_file': return path ? uiText(en.working_writing, path) : uiText(en.working_writing_file);
    case 'edit_file': return path ? uiText(en.working_editing, path) : uiText(en.working_editing_file);
    case 'run_command': return params.command ? uiText(en.working_running, short(params.command)) : uiText(en.working_running_command);
    case 'delegate': return uiText(en.working_asking, String(params.agent));
    case 'browse_page': return uiText(params.new_tab === 'yes' ? en.working_opening_tab : en.working_opening, siteName(params.url));
    case 'drive_app': return uiText(params.preview !== 'no' ? en.working_drive_preview : en.working_drive);
    case 'restore': return uiText(en.working_restoring);
    case 'browser_action': switch (params.action) {
      case 'screenshot': return uiText(en.working_screenshot);
      case 'click': return uiText(en.working_clicking, controlName(params.label));
      case 'type': return uiText(en.working_typing, controlName(params.label));
      case 'select': return uiText(en.working_choosing, controlName(params.label));
      case 'wait': return uiText(en.working_waiting_page);
      case 'scroll_down': case 'scroll_up': return uiText(en.working_scrolling);
      case 'back': return uiText(en.working_going_back);
      default: return uiText(en.working_tabs);
    }
    default: return uiText(en.working_using, name.startsWith('mcp__') ? params.server + ' · ' + params.tool : name.replaceAll('_', ' '));
  }
}

/** Words stay this long before the next ones replace them. */
export const wordsStay = 3500;
const showAfter = 300, showFor = 500, writingFor = 3000;

function runWords(run: Run, now: number) {
  const { step, wrote } = run;
  if (step && !step.ended) return workingTitle(step);
  if (step?.ended && now - step.ended < wordsStay) return step.name === 'read_file' && step.count > 1 ? uiText(en.working_read_files, step.count) : stepTitle(step);
  return uiText(wrote && now - wrote < writingFor ? en.writing : en.thinking);
}

export interface Line { run: Run; began: number; shown?: number; words: string; since: number; was?: string; ms: number }

/**
 * The line a moment later. The same object comes back when nothing on screen changes.
 * It appears after 0.3 s, stays at least 0.5 s, and its words change at most every 3.5 s.
 */
export function nextLine(line: Line | undefined, run: Run | undefined, now: number): Line | undefined {
  if (!run) return line?.shown && now - line.shown < showFor ? line : undefined;
  const next: Line = line?.run === run ? { ...line } : { run, began: now, shown: line?.shown, words: runWords(run, now), since: now, ms: 0 };
  if (!next.shown && now - next.began >= showAfter) next.shown = next.since = now;
  const words = runWords(run, now);
  if (words !== next.words && (!next.shown || now - next.since >= wordsStay)) Object.assign(next, { was: next.shown && next.words, words, since: now });
  next.ms = Math.floor(((run.before ?? 0) + now - next.began) / 1000) * 1000;
  return line && line.run === run && line.shown === next.shown && line.words === next.words && line.ms === next.ms ? line : next;
}

/** Said aloud: each step's words, and every five seconds that the work goes on. The same words twice would not be a change, so every other one ends in a space. */
export function spoken(line: Line) {
  if (line.words !== uiText(en.thinking) && line.words !== uiText(en.writing)) return line.words;
  const times = Math.floor(line.ms / 5000);
  return times ? uiText(en.still_working) + (times % 2 ? '' : ' ') : '';
}

/** The one line above the message box that says what is happening: the turning dot, the step, the time and how to stop. */
export function WorkingLine({ run }: { run?: Run }) {
  const [line, setLine] = useState<Line>();
  const active = Boolean(run || line);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!active) return;
    const step = () => setLine(current => nextLine(current, latest.current, Date.now()));
    step();
    const timer = setInterval(step, 100);
    return () => clearInterval(timer);
  }, [active]);
  return <>
    <span className="visually-hidden" role="status">{line && run ? spoken(line) : ''}</span>
    {line?.shown && <div className="working-line">
      <span aria-hidden="true"><OrbitIndicator size={16} quiet first/></span>
      <span className="working-words">{line.was && <span key={'was ' + line.since} className="working-was" aria-hidden="true">{line.was}</span>}
        <span key={line.since} className="working-now">{line.words}</span></span>
      <span className="working-tail">(<span className="working-time">{line.ms >= 3000 && elapsedText(line.ms) + ' · '}</span>{uiText(en.working_stop, keysOf('escape'))})</span>
    </div>}
  </>;
}

/** Under the end of a longer turn. */
export const WorkedFor = ({ ms }: { ms: number }) => <p className="worked-for">{uiText(en.worked_for, lengthText(ms))}</p>;
