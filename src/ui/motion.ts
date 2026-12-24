import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// Loaded after the first screen. Everything here is decoration: without it, or with less motion, the same change just happens.

const easing = 'cubic-bezier(.22,.75,.24,1)';
const systemCalm = '(prefers-reduced-motion: reduce)';

export const lessMotion = () => document.documentElement.dataset.motion === 'reduced' || matchMedia(systemCalm).matches;
const canMove = () => !lessMotion() && !matchMedia('(forced-colors: active)').matches;

/** Moving around with the keyboard is instant. Only a press of the pointer may animate a switch. */
let pressed = false;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { pressed = true; }, true);
  document.addEventListener('keydown', () => { pressed = false; }, true);
}

let latest: ViewTransition | undefined;

/** Change the main view. The old and new picture cross over in 200 ms. The sidebar takes no part and stays live. */
export function switchView(change: () => void) {
  const main = document.getElementById('orbit-main');
  if (!main || !pressed || document.hidden || !canMove() || !document.startViewTransition) { change(); return; }
  main.style.viewTransitionName = 'orbit-view';
  // A second switch, or a window that is hidden meanwhile, ends the picture early. The change itself always happens.
  const transition = latest = document.startViewTransition(() => flushSync(change));
  transition.ready.catch(() => {});
  // The browser takes no presses for a view while its picture shows: they land on what is behind it.
  // Such a press ends the picture, and its click is passed on to the control under it.
  const press = (event: PointerEvent) => {
    const behind = (target: EventTarget | null) => (target as Node).contains(main);
    if (!behind(event.target)) return;
    document.removeEventListener('pointerdown', press, true);
    transition.skipTransition();
    document.addEventListener('click', click => {
      if (behind(click.target)) transition.finished.then(() => {
        const control = document.elementFromPoint(click.clientX, click.clientY)?.closest<HTMLElement>('button,summary,input,select,textarea,a,label');
        control?.focus();
        control?.click();
      });
    }, { capture: true, once: true });
  };
  document.addEventListener('pointerdown', press, true);
  const end = () => {
    document.removeEventListener('pointerdown', press, true);
    if (latest === transition) main.style.viewTransitionName = '';
  };
  transition.finished.then(end, end);
}

/** The words just sent rise out of the message box as their bubble arrives. */
export function liftText(box: HTMLTextAreaElement | null) {
  if (!box?.value || !canMove()) return;
  const words = document.createElement('div');
  const { left, top, width, height } = box.getBoundingClientRect();
  words.className = 'sent-words';
  words.setAttribute('aria-hidden', 'true');
  words.textContent = box.value;
  Object.assign(words.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px', font: getComputedStyle(box).font });
  document.body.append(words);
  words.scrollTop = box.scrollTop;
  const remove = () => words.remove();
  words.animate({ opacity: [1, 0], transform: ['none', 'translateY(-4px)'] }, { duration: 150, easing }).finished.then(remove, remove);
}

/** Where the dot is on its way to the right end of the ellipse, starting `turn` (0 to 1) of the way round and slowing down. */
export function restingPath(turn: number, steps = 12) {
  return Array.from({ length: steps + 1 }, (_, step) => {
    const angle = 2 * Math.PI * (turn + (1 - turn) * (1 - (1 - step / steps) ** 2));
    return `translate(${(9.6 * Math.cos(angle)).toFixed(2)}px,${(4 * Math.sin(angle)).toFixed(2)}px)`;
  });
}

export interface Orbiting { svg: Element; since: number }

/** A reply has just finished: its dot finishes the turn and rests, then the row under the reply appears. */
export function land(row: HTMLElement | null | undefined, orbiting?: Orbiting) {
  if (!row || row.querySelector('.reply-error') || !canMove()) return;
  row.dataset.landed = '';
  setTimeout(() => { delete row.dataset.landed; }, 700);
  const mark = row.querySelector('.assistant-marker .mark');
  const dot = orbiting?.svg.querySelector('.orbit-across');
  if (!mark || !dot) return;
  const { svg, since } = orbiting!;
  svg.classList.add('settling');
  mark.append(svg);
  dot.animate({ transform: restingPath((performance.now() - since) / 1200 % 1) }, { duration: 200, fill: 'forwards' });
  const remove = () => svg.remove();
  svg.animate({ opacity: [1, 0] }, { delay: 200, duration: 150, easing, fill: 'forwards' }).finished.then(remove, remove);
}

/** Put the result on a tab's panel. Choosing another tab with the pointer fades its content in. */
export function useTabFade(tab: string) {
  const panel = useRef<HTMLDivElement>(null);
  const shown = useRef(tab);
  useLayoutEffect(() => {
    if (shown.current === tab) return;
    shown.current = tab;
    if (pressed && canMove()) panel.current?.animate({ opacity: [0, 1] }, { duration: 128, easing });
  }, [tab]);
  return panel;
}

/** True while the computer itself asks for less motion. */
export function useSystemCalm() {
  const [calm, setCalm] = useState(() => typeof matchMedia === 'function' && matchMedia(systemCalm).matches);
  useEffect(() => {
    const query = matchMedia(systemCalm);
    const change = () => setCalm(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return calm;
}
