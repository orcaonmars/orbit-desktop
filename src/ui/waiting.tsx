import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useState } from 'react';
import { OrbitIndicator } from './visuals';

// When each run began. The row can leave the screen and come back while its reply is still on the way.
const began = new WeakMap<object, number>();

/** Whole seconds since this run began. */
function useSeconds(run: object) {
  if (!began.has(run)) began.set(run, Date.now());
  const read = () => Math.floor((Date.now() - began.get(run)!) / 1000);
  const [seconds, setSeconds] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(read()), 250);
    return () => clearInterval(timer);
  }, [run]);
  return seconds;
}

/** What a wait looks like: nothing in the first second, then the dot, then the seconds from the third one on. */
export function waitText(seconds: number) {
  return seconds < 1 ? undefined : seconds < 3 ? uiText(en.thinking) : uiText(en.thinking_seconds, seconds);
}

/** Said aloud every five seconds. The same words twice would not be a change, so every other one ends in a space. */
export function waitSpoken(seconds: number) {
  const times = Math.floor(seconds / 5);
  return times ? uiText(en.still_working) + (times % 2 ? '' : ' ') : '';
}

export function WaitingMark({ run, writing }: { run: object; writing: boolean }) {
  const seconds = useSeconds(run);
  return writing || seconds >= 1 ? <OrbitIndicator writing={writing} quiet/> : null;
}

export function WaitingLine({ run, shown }: { run: object; shown: boolean }) {
  const seconds = useSeconds(run);
  const text = shown && waitText(seconds);
  return <>
    {text && <div className="thought-line" aria-hidden="true">{text}</div>}
    <span className="visually-hidden" role="status">{waitSpoken(seconds)}</span>
  </>;
}
