import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useLayoutEffect, useState } from 'react';
import { FullAutoLabel } from './drive-full-auto';
import { companionText, type DriveView } from '../drive-types';
import { defaultAccent } from '../shared';
import { Icon, Mark } from './visuals';
import './drive-companion.css';

export default function DriveCompanion({ pill = false }: { pill?: boolean }) {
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
    if (pill || !view || (view.state !== 'confirm' && view.state !== 'countdown' && view.state !== 'running')) return;
    const id = view.proposalId;
    if (id === undefined) return;
    const frame = requestAnimationFrame(() => void window.orbit.drivePresented(id));
    return () => cancelAnimationFrame(frame);
  }, [view, pill]);
  return !view ? null : pill ? <DrivePill view={view}/> : <DrivePanel view={view}/>;
}

/** Stop never moves. Pause turns off in place, because Resume there would catch a click meant for Pause. */
export function DrivePill({ view }: { view: DriveView }) {
  const id = view.controlId;
  if (id === undefined) return null;
  const paused = view.state === 'paused';
  const buttons = { onPointerEnter: () => void window.orbit.driveCompanionHover(true, true),
    onPointerLeave: () => void window.orbit.driveCompanionHover(false, true) };
  return <section className={'drive-pill' + (paused ? ' paused' : '')} aria-label={uiText(en.drive)}>
    <Mark size={18}/>
    <strong>{view.fullAuto ? <FullAutoLabel/> : uiText(paused ? en.paused : en.drive_using_your_pc)}</strong>
    <button type="button" {...buttons} aria-disabled={paused}
      onClick={() => { if (!paused) void window.orbit.driveControl('pause', id); }}>{uiText(en.pause)}</button>
    <button type="button" {...buttons} onClick={() => void window.orbit.driveStop()}>
      <Icon name="stop" size={14}/>{uiText(en.stop)}<span className="visually-hidden">{', '}{uiText(en.drive_stop_keys)}</span>
      <kbd aria-hidden="true">Esc Esc</kbd></button>
  </section>;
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
      {view.fullAuto && <span className="drive-companion-badge"><FullAutoLabel/></span>}
      {view.preview && <span className="drive-companion-badge">{uiText(en.preview)}</span>}
      {/* A session that can send input has Pause and Stop in the pill. */}
      {text.working && (view.preview || id === undefined) && <button type="button" className="drive-companion-stop" aria-label={uiText(en.stop_drive)} {...buttons}
        onClick={() => void window.orbit.driveStop()}><Icon name="stop" size={14}/>{uiText(en.stop)}</button>}
    </header>
    <div className="drive-companion-line">
      <p className="drive-companion-heading" role="status">{text.heading}</p>
      {view.state === 'countdown' && view.seconds !== undefined && <Countdown key={proposal} seconds={view.seconds}/>}
      {text.budget && <span className="drive-companion-budget">{text.budget}</span>}
    </div>
    {view.instructed && text.working && <p className="drive-companion-warning" role="alert"><Icon name="warning" size={16}/> {uiText(en.drive_instructed)}</p>}
    {text.next && <p className="drive-companion-next" key={proposal}>{text.next}</p>}
    {view.text !== undefined && text.working && <blockquote className="drive-companion-text">{view.text}</blockquote>}
    {view.state === 'guiding' && Boolean(view.marks?.length) &&
      <ol className="drive-companion-steps" aria-label={uiText(en.guide_steps)}>
        {view.marks?.map((mark, index) => <li key={index}>{index + 1}. {mark}</li>)}
      </ol>}
    {view.steps.length > 0 && text.working && <ol className="drive-companion-steps" aria-label={uiText(en.steps_completed)}>
      {view.steps.slice(view.instructed ? -1 : -3).map((step, index) => <li key={index + step}>{step}</li>)}
    </ol>}
    {(text.hint || paused) && <footer>
      {text.hint && <p className="drive-companion-hint">{text.hint}</p>}
      {proposal !== undefined && <button type="button" {...buttons} className="drive-companion-stop reject"
        aria-label={uiText(en.reject_this_step_and_stop_drive)} onClick={() => void window.orbit.driveControl('reject', proposal)}>{uiText(en.reject)}</button>}
      {/* Mouse movement pauses at once, so these stay far from Pause and Stop in the pill. */}
      {paused && id !== undefined && <>
        <button type="button" {...buttons} className="drive-companion-stop resume"
          onClick={() => void window.orbit.driveControl('resume', id)}>{uiText(en.drive_resume_same)}</button>
        <button type="button" {...buttons} className="drive-companion-stop resume"
          onClick={() => void window.orbit.driveControl('changed', id)}>{uiText(en.drive_resume_changed)}</button></>}
    </footer>}
  </section>;
}
