import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { reduced as asked } from './use-message-entry';

/** Follow changes in the rendered height, never the network token rate. */
export function useChatFollow(log: RefObject<HTMLDivElement | null>, thread: string | undefined, view: string, hasContent: boolean) {
  const following = useRef(true);
  const jump = useRef<() => void>(undefined);
  const jumpToEnd = useCallback(() => {
    if (jump.current) jump.current();
    else if (log.current) { following.current = true; log.current.scrollTop = log.current.scrollHeight; }
  }, [log]);
  useLayoutEffect(() => {
    const pane = log.current;
    const messages = pane?.querySelector('.messages');
    if (!pane || !messages || !hasContent) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const duration = parseFloat(getComputedStyle(pane).getPropertyValue('--motion-follow'));
    let frame = 0;
    let previous = 0;
    let target = 0;
    let from = 0;
    let start = 0;
    function tick(now: number) {
      const t = reduced.matches || asked() ? 1 : Math.min(1, Math.max(0, now - start) / duration);
      pane!.scrollTop = from + (target - from) * (1 - (1 - t) ** 3);
      frame = t < 1 ? requestAnimationFrame(tick) : 0;
    }
    // A grouped answer or Stop receipt arrives all at once. Show its first line, not the
    // usage footer. Anchor once per result, without moving focus or fighting a reader.
    let anchored: Element | null = null;
    function photoResult() {
      const answer = messages!.hasAttribute('data-photo-result') ? messages!.querySelector('.last-reply .markdown') : null;
      if (answer && answer !== anchored) {
        cancelAnimationFrame(frame);
        frame = 0;
        pane!.scrollTop += answer.getBoundingClientRect().top - pane!.getBoundingClientRect().top - 4;
        previous = pane!.scrollTop;
      }
      anchored = answer;
      return !!answer;
    }
    // A request longer than the window is read from its question down, not from its answers up.
    let opened: Element | null = null;
    function longCard() {
      const card = messages!.querySelector('.review-card');
      if (!card || card === opened || card.clientHeight <= pane!.clientHeight) return false;
      opened = card;
      cancelAnimationFrame(frame);
      frame = 0;
      pane!.scrollTop += card.getBoundingClientRect().top - pane!.getBoundingClientRect().top - 4;
      previous = pane!.scrollTop;
      following.current = false;
      return true;
    }
    // Opening a step is reading, not a reply that grew, so its row stays under the pointer.
    let held: { row: Element; top: number; until: number } | undefined;
    function press(event: Event) {
      const row = event.target instanceof Element ? event.target.closest('summary, [aria-expanded]') : null;
      // A menu floats over the chat and doesn't change its height.
      if (row && !row.closest('.message-menu')) held = { row, top: row.getBoundingClientRect().top, until: performance.now() + 400 };
    }
    function hold() {
      if (!held || performance.now() > held.until || !held.row.isConnected) { held = undefined; return false; }
      cancelAnimationFrame(frame);
      frame = 0;
      pane!.scrollTop += held.row.getBoundingClientRect().top - held.top;
      previous = pane!.scrollTop;
      following.current = pane!.scrollHeight - pane!.clientHeight - previous < 60;
      // Nothing scrolled, but the button that jumps to the latest message may be needed now.
      pane!.dispatchEvent(new Event('scroll'));
      return true;
    }
    function resize() {
      // When a line goes away the browser moves the end of the chat up. Take that as the new place at once:
      // if the reply grows before the scroll event arrives, it would look like the reader stepping up.
      if (hold()) return;
      const top = pane!.scrollTop;
      if (top < previous && pane!.scrollHeight - pane!.clientHeight - top < 2) previous = top;
      if (!following.current || photoResult() || longCard()) return;
      glide();
    }
    function glide() {
      const bottom = Math.max(0, pane!.scrollHeight - pane!.clientHeight);
      if (target === bottom && frame) return;
      target = bottom;
      from = pane!.scrollTop;
      cancelAnimationFrame(frame);
      start = performance.now();
      if (target - from > 1 && !reduced.matches && !asked()) frame = requestAnimationFrame(tick);
      else { pane!.scrollTop = target; frame = 0; }
    }
    // A reader can jump into older replies while the local formatter is loading.
    // Hold their focused or first visible row, not the old height of the whole chat.
    let reading: { row: Element; top: number } | undefined;
    const formatted = new MutationObserver(() => {
      if (messages.querySelector('[data-formatting]')) return;
      formatted.disconnect();
      if (reading && !following.current && messages.contains(reading.row)) {
        pane.scrollTop += reading.row.getBoundingClientRect().top - reading.top;
        previous = pane.scrollTop;
      }
      reading = undefined;
    });
    function scroll() {
      const wasFollowing = following.current;
      const top = pane!.scrollTop;
      const below = pane!.scrollHeight - pane!.clientHeight - top;
      // Coming back near the end follows again. Any step up stops it, however small.
      if (below < 2 || top >= previous && below < 60) following.current = true;
      else if (top < previous) {
        following.current = false;
        cancelAnimationFrame(frame);
        frame = 0;
      }
      previous = top;
      if (following.current && reading) { formatted.disconnect(); reading = undefined; }
      if (following.current || !(reading || wasFollowing && messages!.querySelector('[data-formatting]'))) return;
      const view = pane!.getBoundingClientRect();
      const visible = (row: Element) => {
        const bounds = row.getBoundingClientRect();
        return bounds.bottom > view.top && bounds.top < view.bottom;
      };
      const focus = document.activeElement?.closest('[data-message-id]');
      const row = focus && messages!.contains(focus) && visible(focus) ? focus
        : [...messages!.querySelectorAll('[data-message-id]')].find(visible);
      if (row) {
        reading = { row, top: row.getBoundingClientRect().top };
        formatted.observe(messages!, { childList: true, subtree: true, attributeFilter: ['data-formatting'] });
      }
    }
    // Establish the correct position before the first paint, including returning from settings.
    following.current = true;
    if (!photoResult() && !longCard()) pane.scrollTop = pane.scrollHeight;
    previous = pane.scrollTop;
    pane.addEventListener('scroll', scroll);
    messages.addEventListener('click', press, true);
    // Jump to latest uses the same glide as following, so a reply that grows or older
    // history that loads mid-jump retargets it instead of cancelling a native smooth scroll.
    jump.current = () => { following.current = true; glide(); };
    const observer = new ResizeObserver(resize);
    observer.observe(messages);
    observer.observe(pane);
    return () => {
      jump.current = undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      pane.removeEventListener('scroll', scroll);
      messages.removeEventListener('click', press, true);
      formatted.disconnect();
    };
  }, [log, thread, view, hasContent]);
  return { following, jumpToEnd };
}
