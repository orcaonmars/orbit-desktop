import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { DictationError, DictationEvent } from '../dictation-types';
import { Icon } from './visuals';

const errors: Record<DictationError, string> = {
  no_recognizer: 'Voice typing needs a Windows speech recognizer for your language. Add one in Windows Settings, Time and language, Speech.',
  no_microphone: "Orbit can't use a microphone. Check that one is connected, and that microphone access for desktop apps is on in Windows Settings, Privacy and security.",
  failed: 'The Windows speech service stopped. Try again, and if it keeps happening, restart Orbit.',
  silence: "Didn't catch that. Try again.",
};

export const voiceHint = errors.no_recognizer;
export const voiceEnabled = (count: number | undefined) => Boolean(count && count > 0);
export type Recording = {
  id: number; phase: 'starting' | 'listening' | 'stopping'; base: string; words: string; guess: string;
  startedAt?: number; levels: number[]; cancelled?: boolean;
};

export function withWords(base: string, words: string) {
  const newWords = words.trim();
  if (!newWords) return base;
  const combined = base + (base && !/\s$/.test(base) ? ' ' : '') + newWords;
  return combined.slice(0, 64_000);
}

export function readVoice(current: Recording, event: DictationEvent, now = Date.now()): Recording {
  if (current.id !== event.session || current.cancelled) return current;
  if (event.type === 'ready' && current.phase === 'starting') return { ...current, phase: 'listening', startedAt: now };
  if (event.type === 'level') return { ...current, levels: [...current.levels.slice(1), event.value] };
  if (event.type === 'partial') return { ...current, guess: event.text };
  if (event.type === 'final') return { ...current, words: withWords(current.words, event.text), guess: '' };
  return current;
}

export function useVoiceInput(enabled: boolean, owner: string, draft: string, keep: (text: string) => void, focus: () => void) {
  const [count, setCount] = useState<number>();
  const [recording, setRecording] = useState<Recording>();
  const [error, setError] = useState<DictationError>();
  const current = useRef<Recording>();
  const nextId = useRef(0);
  const handlers = useRef({ keep, focus });
  handlers.current = { keep, focus };

  function update(value: Recording | undefined) {
    current.current = value;
    setRecording(value);
  }
  useEffect(() => {
    if (!enabled || count !== undefined) return;
    let valid = true;
    void window.orbit.dictationProbe().then(result => { if (valid && result.ok) setCount(result.value.count); });
    return () => { valid = false; };
  }, [enabled, count]);
  useEffect(() => window.orbit.onDictation(event => {
    const active = current.current;
    if (!active || active.id !== event.session) return;
    if (event.type === 'error' || event.type === 'done') {
      if (event.type === 'error') {
        if (!active.cancelled) setError(event.code);
      } else if (!active.cancelled) handlers.current.keep(withWords(active.base, active.words));
      update(undefined);
      handlers.current.focus();
    } else update(readVoice(active, event));
  }), []);
  useEffect(() => () => {
    if (!current.current) return;
    const id = current.current.id;
    update(undefined);
    void window.orbit.dictationStop(id, true);
  }, [owner, enabled]);

  async function toggle() {
    const active = current.current;
    if (active) { stop(false); return; }
    if (!enabled || !voiceEnabled(count)) return;
    const id = ++nextId.current;
    setError(undefined);
    update({ id, phase: 'starting', base: draft, words: '', guess: '', levels: Array(24).fill(0) });
    const result = await window.orbit.dictationStart(id).catch(() => undefined);
    if (!result?.ok && current.current?.id === id) {
      update(undefined);
      setError('failed');
      handlers.current.focus();
    }
  }
  function stop(cancel: boolean) {
    const active = current.current;
    if (!active || active.phase === 'stopping') return;
    update({ ...active, phase: 'stopping', cancelled: cancel });
    void window.orbit.dictationStop(active.id, cancel).then(result => {
      if (!result.ok && current.current?.id === active.id) {
        update(undefined);
        if (!cancel) setError('failed');
        handlers.current.focus();
      }
    });
  }

  return { count, recording, error, toggle, stop, clearError: () => setError(undefined) };
}

export function VoiceToolbar({ recording, stop }: { recording: Recording; stop: (cancel: boolean) => void }) {
  const [elapsed, setElapsed] = useState(0);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => { done.current?.focus(); }, []);
  useEffect(() => {
    if (recording.startedAt === undefined) return;
    const start = recording.startedAt;
    const interval = setInterval(() => setElapsed(Math.min(120, Math.floor((Date.now() - start) / 1000))), 250);
    return () => clearInterval(interval);
  }, [recording.startedAt]);
  const stopping = recording.phase === 'stopping';
  const time = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
  return <div className="voice-toolbar">
    <button type="button" className="icon-plain" aria-label={uiText(en.cancel_recording)} title={uiText(en.cancel_recording)}
      disabled={stopping} onClick={() => stop(true)}><Icon name="close" size={19}/></button>
    <div className="voice-wave" aria-hidden="true">{recording.levels.map((value, index) =>
      <i key={index} style={{ height: Math.max(12, value) + '%' }}/>)}</div>
    <time>{time}</time>
    <button ref={done} type="button" className="send-button" aria-label={uiText(en.stop_and_keep_words)} title={uiText(en.stop_and_keep_words)}
      disabled={stopping} onClick={() => stop(false)}><Icon name="check" size={19}/></button>
  </div>;
}

export function VoiceDraft({ recording }: { recording: Recording }) {
  const text = withWords(recording.base, recording.words);
  const preview = withWords(text, recording.guess).slice(text.length);
  return <div className="voice-draft" role="textbox" aria-label={uiText(en.message_orbit)} aria-readonly="true">
    {text || preview ? <>{text}<span>{preview}</span></> : <span>{recording.phase === 'starting' ? uiText(en.starting_the_microphone) : uiText(en.listening)}</span>}
  </div>;
}

export function VoiceNotice({ error }: { error: DictationError }) {
  return <div className="voice-notice" role="status"><p className="error">{errors[error]}</p>
    {error === 'no_microphone' && <button type="button" className="secondary"
      onClick={() => void window.orbit.openMicrophoneSettings()}>{uiText(en.open_microphone_settings)}</button>}
  </div>;
}
