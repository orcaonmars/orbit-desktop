import { hintFrom } from './shortcuts';

/** The wait before the first tooltip, and how long its neighbours open without one after it is gone. */
export const tooltipWait = 500, tooltipWarm = 300;
const gap = 6, edge = 8;

/** The words a tooltip would add. A name that is already there in full says nothing new. */
export function tooltipText(title: string, shown: string, cut: boolean, keys: string) {
  const text = title.trim();
  return text && (cut || keys || text !== shown.trim()) ? text : '';
}

/** Under the control, or over it when the window ends there, and never past a side. */
export function tooltipPlace(control: { left: number; top: number; bottom: number; width: number }, tip: { width: number; height: number }, view: { width: number; height: number }) {
  const below = control.bottom + gap, fits = below + tip.height + edge <= view.height;
  return {
    left: Math.round(Math.max(edge, Math.min(view.width - tip.width - edge, control.left + (control.width - tip.width) / 2))),
    top: Math.round(fits ? below : Math.max(edge, control.top - gap - tip.height)),
  };
}

/** Draws every `title` in the app's own style. While the pointer rests on a control its title is empty, so the system shows none. */
export function startTooltips() {
  const tip = document.createElement('div');
  tip.id = 'tooltip'; tip.className = 'tooltip'; tip.role = 'tooltip'; tip.popover = 'manual';
  document.body.append(tip);
  let held: HTMLElement | undefined, title = '', timer = 0, closed = -Infinity, described = false;

  const hide = () => {
    clearTimeout(timer);
    if (!tip.matches(':popover-open')) return;
    tip.hidePopover();
    closed = performance.now();
    if (described) held?.removeAttribute('aria-describedby');
    described = false;
  };
  const show = () => {
    if (!held?.isConnected) return hide();
    const keys = hintFrom(held.getAttribute('aria-keyshortcuts'));
    const cut = [held, ...held.querySelectorAll('*')].some(part => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible');
    const text = tooltipText(title, held.innerText ?? '', cut, keys);
    if (!text) return hide();
    tip.textContent = text;
    if (keys) { const kbd = document.createElement('kbd'); kbd.textContent = keys; tip.append(kbd); }
    // Shown again each time, so it is over a dialog that opened later.
    if (tip.matches(':popover-open')) tip.hidePopover();
    tip.showPopover();
    const place = tooltipPlace(held.getBoundingClientRect(), tip.getBoundingClientRect(), { width: innerWidth, height: innerHeight });
    tip.style.left = place.left + 'px'; tip.style.top = place.top + 'px';
    // A screen reader hears it only when it says more than the control's name.
    if (!held.hasAttribute('aria-describedby') && text !== (held.getAttribute('aria-label') ?? held.innerText).trim()) { held.setAttribute('aria-describedby', tip.id); described = true; }
  };
  // The app can change or drop the title while the pointer is there, as when Copy becomes Copied.
  const watch = new MutationObserver(() => {
    const now = held?.getAttribute('title');
    if (!held || now === '') return;
    title = now ?? '';
    if (now) held.setAttribute('title', '');
    if (tip.matches(':popover-open')) show();
  });
  const leave = () => {
    hide(); watch.disconnect();
    if (held?.getAttribute('title') === '') held.setAttribute('title', title);
    held = undefined;
  };
  const enter = (target: EventTarget | null) => {
    const next = target instanceof Element ? target.closest<HTMLElement>('[title]') : null;
    if (next === held) return;
    // Something moved under a resting pointer. The control that has keyboard focus keeps its tooltip.
    if (!next && held?.matches(':focus-visible')) return;
    leave();
    if (!next?.title || next.tagName === 'IFRAME') return;
    held = next; title = next.title;
    next.setAttribute('title', '');
    watch.observe(next, { attributeFilter: ['title'] });
    timer = window.setTimeout(show, performance.now() - closed < tooltipWarm ? 0 : tooltipWait);
  };
  document.addEventListener('pointerover', event => { if (event.pointerType !== 'touch') enter(event.target); });
  document.documentElement.addEventListener('pointerleave', leave);
  document.addEventListener('focusin', event => { if (event.target instanceof Element && event.target.matches(':focus-visible')) enter(event.target); });
  document.addEventListener('focusout', event => { if (held && held === event.target && !held.matches(':hover')) leave(); });
  for (const name of ['pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(name, hide, { capture: true, passive: true });
  window.addEventListener('blur', leave);
}
