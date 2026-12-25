import { useEffect, useRef, useState } from 'react';

/** What was under way when the person looked elsewhere. */
export interface Mark {
  /** The request or tasks that were running. The same ones are told about once. */
  asked: string;
  steps?: number;
  tasks?: string[];
}
export interface Back { mark: Mark; ms: number; at: number }

/** Shorter than this, people remember what they were looking at. */
export const awayMs = 180_000;

/** Remembers when each running chat or the task list was last looked at. */
export class Away {
  readonly #left = new Map<string, { mark: Mark; at: number }>();
  readonly #told = new Map<string, string>();

  leave(place: string, mark: Mark | undefined, now: number) {
    if (mark) this.#left.set(place, { mark, at: now }); else this.#left.delete(place);
  }

  /** The time away, when there is something to tell. Never twice in a row about the same work. */
  back(place: string, now: number): Back | undefined {
    const left = this.#left.get(place);
    this.#left.delete(place);
    if (!left || now - left.at < awayMs || this.#told.get(place) === left.mark.asked) return;
    this.#told.set(place, left.mark.asked);
    return { mark: left.mark, ms: now - left.at, at: now };
  }
}

/** Shared, because the task list goes away while another page is open. */
const away = new Away();

/** Set when the person comes back to work that ran without them. `mark` is what runs in this place now. */
export function useAway(place: string | undefined, mark: Mark | undefined): Back | undefined {
  const [back, setBack] = useState<Back>();
  const latest = useRef(mark);
  useEffect(() => {
    setBack(undefined);
    if (!place) return;
    let here = false;
    const look = () => {
      const looking = document.hasFocus() && !document.hidden;
      if (looking === here) return;
      here = looking;
      if (!here) { away.leave(place, latest.current, Date.now()); return; }
      const next = away.back(place, Date.now());
      if (next) setBack(next);
    };
    look();
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
      document.removeEventListener('visibilitychange', look);
      if (here) away.leave(place, latest.current, Date.now());
    };
  }, [place]);
  // After the effect above, so what ran in the place just left is still known while it is cleaned up.
  useEffect(() => { latest.current = mark; });
  return back;
}
