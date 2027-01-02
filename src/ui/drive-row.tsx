import { useEffect, useId, useRef, useState } from 'react';
import type { DriveAction, DriveShot } from '../drive-types';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Icon } from './visuals';
import './drive-row.css';

const views = { 'next-tab': en.drive_did_next_tab, 'previous-tab': en.drive_did_previous_tab,
  'zoom-in': en.drive_did_zoom_in, 'zoom-out': en.drive_did_zoom_out, 'zoom-reset': en.drive_did_zoom_reset } as const;

export function actionTitle({ op, target, detail = '' }: DriveAction) {
  switch (op) {
    case 'click': return uiText(en.activity_clicked, '“' + target + '”');
    case 'type': return uiText(en.activity_typed, '“' + target + '”');
    case 'press':
    case 'keys': return uiText(en.drive_did_press, detail);
    case 'scroll': return uiText(detail === 'up' ? en.activity_scrolled_up : en.activity_scrolled_down);
    case 'wait': return uiText(en.drive_did_wait, detail);
    case 'view': return uiText(views[detail as keyof typeof views] ?? en.drive_did_view);
  }
}

export function driveSummary(actions: readonly DriveAction[]) {
  const failed = actions.filter(item => item.failed).length;
  return [uiText(en.drive_used_your_pc), actions.length === 1 ? uiText(en.drive_action_one) : uiText(en.drive_action_many, actions.length),
    ...(failed ? [uiText(en.drive_action_failed, failed)] : [])].join(' · ');
}

export function DriveWarning() {
  return <p className="drive-warning"><Icon name="warning" size={16}/> {uiText(en.drive_instructed)}</p>;
}

/** How the session ended, without the steps that the model reads there. The list below has them in plain words. */
const outcome = (output: string) => output.replace(/(?:\. Done before that)?: [^]*$/, '.');

/** "Used your PC · 5 actions · 1 failed". `step` is the task's step; without one it is the last session from Settings. */
export default function DriveRow({ actions, output, step, open, instructed }: { actions: readonly DriveAction[]; instructed?: boolean; output?: string; step?: string; open?: boolean }) {
  const [shown, setShown] = useState(Boolean(open));
  const [shots, setShots] = useState<(DriveShot | null)[]>();
  const [at, setAt] = useState<number>();
  useEffect(() => {
    if (!shown) return;
    let active = true;
    void window.orbit.driveSteps(step).then(result => { if (active && result.ok) setShots(result.value); });
    return () => { active = false; };
  }, [shown, step, actions]);
  // What failed comes first. The numbers still tell the order.
  const order = actions.map((action, index) => ({ action, index })).sort((a, b) => Number(Boolean(b.action.failed)) - Number(Boolean(a.action.failed)));
  const failed = actions.some(action => action.failed);
  if (!actions.length) return <>{instructed && <DriveWarning/>}{output && <p className="tool-output">{output}</p>}</>;
  return <>{instructed && <DriveWarning/>}<details className="tool-output drive-row" open={open} onToggle={event => setShown(event.currentTarget.open)}>
    <summary><span className={failed ? 'negative' : 'positive'}><Icon name={failed ? 'warning' : 'check'} size={16}/></span> {driveSummary(actions)}</summary>
    {output && <p>{outcome(output)}</p>}
    <ol>{order.map(({ action, index }) => <li key={index} value={index + 1}>
      {actionTitle(action)}{action.failed && <span className="negative"> · {uiText(en.failed)}</span>}
    </li>)}</ol>
    {shots?.some(Boolean) && at === undefined && <button type="button" className="secondary" onClick={() => setAt(0)}>{uiText(en.drive_show_steps)}</button>}
    {shots?.some(Boolean) && at !== undefined && <StepViewer actions={actions} shots={shots} at={at} move={setAt}/>}
  </details></>;
}

/** One step at a time: the window, and a ring where Pagoda acted. */
export function StepViewer({ actions, shots, at, move }: { actions: readonly DriveAction[]; shots: readonly (DriveShot | null)[]; at: number; move: (index: number) => void }) {
  const title = useId(), box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.scrollIntoView({ block: 'center' }), []);
  const shot = shots[at], last = actions.length - 1;
  // As tall as the tallest step, so the buttons below never move.
  const tallest = Math.max(...shots.map(item => item ? item.height / item.width : 0));
  const go = (index: number) => { if (index >= 0 && index <= last) move(index); };
  return <section className="drive-viewer" aria-labelledby={title} onKeyDown={event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(at - 1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); go(at + 1); }
  }}>
    <div ref={box} className="drive-viewer-box" style={{ aspectRatio: String(1 / tallest) }}>
      {shot ? <svg viewBox={`0 0 ${shot.width} ${shot.height}`} role="img" aria-label={uiText(shot.picture ? en.drive_step_picture : en.drive_step_outline)}>
        {shot.picture ? <image href={shot.picture} width={shot.width} height={shot.height}/>
          : shot.boxes.map(([x, y, width, height], index) => <rect key={index} x={x} y={y} width={width} height={height}/>)}
      </svg> : <p>{uiText(en.drive_step_unseen)}</p>}
      {shot?.point && <Ring shot={shot} tallest={tallest}/>}
    </div>
    <div className="drive-viewer-bar">
      <p id={title} aria-live="polite"><strong>{uiText(en.step_of, at + 1, actions.length)}</strong> {actionTitle(actions[at]!)}</p>
      <button type="button" className="secondary" autoFocus aria-disabled={at === 0} onClick={() => go(at - 1)}>{uiText(en.drive_step_previous)}<kbd aria-hidden="true">←</kbd></button>
      <button type="button" className="secondary" aria-disabled={at === last} onClick={() => go(at + 1)}>{uiText(en.drive_step_next)}<kbd aria-hidden="true">→</kbd></button>
    </div>
    <p className="muted">{uiText(shots.some(item => item?.picture) ? en.drive_pictures_kept : en.drive_outlines_kept)}</p>
  </section>;
}

/** 20 px at any window size, so it is placed in the box and not drawn in the picture. */
function Ring({ shot, tallest }: { shot: DriveShot; tallest: number }) {
  // The box is 1 wide and `tallest` high. The window fills its width or its height and sits in the middle.
  const height = shot.height / shot.width, scale = Math.min(1, tallest / height);
  const left = (1 - scale) / 2 + shot.point!.x / shot.width * scale;
  const top = ((tallest - height * scale) / 2 + shot.point!.y / shot.width * scale) / tallest;
  return <span className="drive-viewer-ring" aria-hidden="true" style={{ left: left * 100 + '%', top: top * 100 + '%' }}/>;
}
