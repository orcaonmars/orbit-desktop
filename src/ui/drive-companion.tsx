import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useLayoutEffect, useState } from 'react';
import { companionText, type DriveView } from '../drive-types';
import { defaultAccent } from '../shared';
import { Icon, Mark } from './visuals';
import './drive-companion.css';

export default function DriveCompanion() {
  const [view, setView] = useState<DriveView>();
  const [look, setLook] = useState<{ theme: string; accent?: string; reduceMotion?: boolean }>({ theme: 'dark' });
  useEffect(() => window.orbit.onDriveView((next, nextLook) => { setView(next); setLook(nextLook); }), []);
  useLayoutEffect(() => {
    document.documentElement.classList.add('quick-document');
    document.documentElement.dataset.theme = look.theme;
    document.documentElement.dataset.accent = look.accent ?? defaultAccent;
    document.documentElement.dataset.motion = look.reduceMotion ? 'reduced' : '';
  }, [look]);
  useEffect(() => {
    if (!view || (view.state !== 'confirm' && view.state !== 'countdown' && view.state !== 'running')) return;
    const id = view.proposalId;
    if (id === undefined) return;
    const frame = requestAnimationFrame(() => void window.orbit.drivePresented(id));
    return () => cancelAnimationFrame(frame);
  }, [view]);
  return view ? <DrivePanel view={view}/> : null;
}

/** Whole seconds left. The Windows helper keeps the real time, so this only informs. */
function Countdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const timer = setInterval(() => setLeft(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="drive-companion-count" aria-hidden="true">{left}</span>;
}

export function DrivePanel({ view }: { view: DriveView }) {
  const id = view.controlId;
  const proposal = view.proposalId;
  const paused = view.state === 'paused';
  const text = companionText(view);
  const hover = (over: boolean) => void window.orbit.driveCompanionHover(over);
  const buttons = { onPointerEnter: () => hover(true), onPointerLeave: () => hover(false) };
  return <section className={'drive-companion ' + view.state} aria-label={uiText(en.drive)}>
    <header>
      <Mark size={18} orbiting={text.working}/>
      <strong>{text.title}</strong>
      {view.preview && <span className="drive-companion-badge">{uiText(en.preview)}</span>}
      {text.working && !view.preview && id !== undefined &&
        <button type="button" className="drive-companion-stop hold" {...buttons} aria-disabled={paused}
          onClick={() => { if (!paused) void window.orbit.driveControl('pause', id); }}>{paused ? uiText(en.paused) : uiText(en.pause)}</button>}
      {text.working && <button type="button" className="drive-companion-stop" aria-label={uiText(en.stop_drive)} {...buttons}
        onClick={() => void window.orbit.driveStop()}><Icon name="stop" size={14}/>{uiText(en.stop)}</button>}
    </header>
    <div className="drive-companion-line">
      <p className="drive-companion-heading" role="status">{text.heading}</p>
      {view.state === 'countdown' && view.seconds !== undefined && <Countdown key={proposal} seconds={view.seconds}/>}
      {text.budget && <span className="drive-companion-budget">{text.budget}</span>}
    </div>
    {text.next && <p className="drive-companion-next" key={proposal}>{text.next}</p>}
    {view.state === 'guiding' && Boolean(view.marks?.length) &&
      <ol className="drive-companion-steps" aria-label={uiText(en.guide_steps)}>
        {view.marks?.map((mark, index) => <li key={index}>{index + 1}. {mark}</li>)}
      </ol>}
    {view.steps.length > 0 && text.working && <ol className="drive-companion-steps" aria-label={uiText(en.steps_completed)}>
      {view.steps.slice(-3).map((step, index) => <li key={index + step}>{step}</li>)}
    </ol>}
    {text.hint && <footer>
      <p className="drive-companion-hint">{text.hint}</p>
      {proposal !== undefined && <button type="button" {...buttons} className="drive-companion-stop reject"
        aria-label={uiText(en.reject_this_step_and_stop_drive)} onClick={() => void window.orbit.driveControl('reject', proposal)}>{uiText(en.reject)}</button>}
      {/* Mouse movement pauses immediately. Never put Resume under the old Pause button. */}
      {paused && id !== undefined && <button type="button" {...buttons} className="drive-companion-stop resume"
        onClick={() => void window.orbit.driveControl('resume', id)}>{uiText(en.resume)}</button>}
    </footer>}
  </section>;
}
