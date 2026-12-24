import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Message, Thread } from '../shared';
import type { Orbiting } from './motion';

/** Undefined until the first screen is up, and never needed for a change to happen. */
export let motions: typeof import('./motion') | undefined;
void import('./motion').then(loaded => { motions = loaded; }, () => {});

const motion = '(prefers-reduced-motion: no-preference) and (forced-colors: none)';
export const reduced = () => document.documentElement.dataset.motion === 'reduced';
type Turn = { thread?: string; pending?: string; sending: boolean; streaming: boolean; user?: string; reply?: string };
type Entry = { thread: string; before: Pick<Turn, 'user' | 'reply'>; user: boolean; reply: boolean };

export function messageEntries(messages: readonly Message[]) {
  const tail = messages.at(-1);
  let user = messages.length - 1;
  while (user >= 0 && messages[user].role !== 'user') user--;
  return {
    user: messages[user]?.id,
    reply: tail?.role === 'assistant' && tail.text ? tail.id : undefined,
  };
}

/** A request can enter; a row remount from history or navigation cannot. */
export function enteringMessages(before: Turn, now: Turn) {
  const here = now.pending && now.pending === now.thread;
  const start = before.pending !== now.pending;
  return {
    sent: Boolean(here && start && now.sending),
    stream: Boolean(here && now.streaming && !before.streaming && (!start || now.sending)),
  };
}

/** A reply that ended while its chat was open. Opening a chat, or a failed send, is not one. */
export function finishedReply(before: Turn, now: Turn) {
  return Boolean(before.pending && before.pending === before.thread && before.thread === now.thread && !now.pending && now.reply && now.reply !== before.reply);
}

/** Only replace entrances that did not get to paint, never a reused row. */
export function unpaintedEntries(entry: Entry, now: Turn) {
  if (now.pending || entry.thread !== now.thread) return [];
  return [
    entry.user && now.user !== entry.before.user ? now.user : undefined,
    entry.reply && now.reply !== entry.before.reply ? now.reply : undefined,
  ].filter((id): id is string => Boolean(id));
}

function enter(node: HTMLElement | null | undefined, name: 'message-in' | 'panel-in', onPlay?: () => void) {
  if (!node || reduced() || !matchMedia(motion).matches) return;
  const attr = name === 'message-in' ? 'data-arriving' : 'data-panel-entering';
  node.setAttribute(attr, '');
  const owns = (event: AnimationEvent) => event.target === node && event.animationName === name;
  const start = (event: AnimationEvent) => { if (owns(event) && node.isConnected) onPlay?.(); };
  const finish = (event: AnimationEvent) => {
    if (!owns(event)) return;
    if (node.isConnected) onPlay?.();
    clear();
  };
  const clear = () => {
    node.removeEventListener('animationstart', start);
    node.removeEventListener('animationend', finish);
    node.removeEventListener('animationcancel', finish);
    node.removeAttribute(attr);
  };
  node.addEventListener('animationstart', start);
  node.addEventListener('animationend', finish);
  node.addEventListener('animationcancel', finish);
  return clear;
}

/** A motion preference can stop a panel entrance, not start one on an open panel. */
export function usePanelEntry(panel?: { current: HTMLElement | null }) {
  const cleanup = useRef<() => void>();
  return useCallback((node: HTMLElement | null) => {
    cleanup.current?.();
    if (panel) panel.current = node;
    const allowed = matchMedia(motion);
    const stop = node && enter(node, 'panel-in');
    if (!stop) { cleanup.current = undefined; return; }
    const clear = () => { allowed.removeEventListener('change', clear); stop(); };
    allowed.addEventListener('change', clear, { once: true });
    cleanup.current = clear;
  }, [panel]);
}

export function useMessageEntry(log: RefObject<HTMLDivElement | null>, { thread, pending, sending, streaming, user, reply }: Turn) {
  const sentEntry = useRef<HTMLDivElement>(null);
  const replyEntry = useRef<HTMLDivElement>(null);
  const previous = useRef<Turn>({ sending: false, streaming: false });
  const entry = useRef<Entry>();
  const orbiting = useRef<Orbiting>();

  function beginMessageEntry(target: Thread) {
    const allowed = !reduced() && matchMedia(motion).matches;
    entry.current = { thread: target.id, before: messageEntries(target.messages), user: allowed, reply: allowed };
  }

  useLayoutEffect(() => {
    const now = { thread, pending, sending, streaming, user, reply };
    const before = previous.current;
    const arrival = enteringMessages(before, now);
    previous.current = now;
    const row = (id: string) => log.current?.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(id) + '"]');
    if (finishedReply(before, now)) motions?.land(row(reply!), orbiting.current);
    const svg = pending && log.current?.querySelector('.orbit-indicator svg');
    if (!svg) orbiting.current = undefined;
    else if (svg !== orbiting.current?.svg) orbiting.current = { svg, since: performance.now() };

    if (entry.current?.thread !== thread) entry.current = undefined;
    const current = entry.current;
    if (arrival.sent) {
      const stop = enter(sentEntry.current, 'message-in', () => { if (current) current.user = false; });
      if (current && !stop) current.user = false;
    }
    if (arrival.stream) {
      const stop = enter(replyEntry.current, 'message-in', () => { if (current) current.reply = false; });
      if (current) current.reply = Boolean(stop);
    }
    if (!pending && current) {
      entry.current = undefined;
      // The IPC result can replace the transient row before Chromium paints it.
      // Look for the new saved IDs only; draft failures and old branches stay still.
      for (const id of unpaintedEntries(current, now)) {
        enter(row(id), 'message-in');
      }
    }
  }, [log, thread, pending, sending, streaming, user, reply]);
  return { sentEntry, replyEntry, beginMessageEntry };
}
