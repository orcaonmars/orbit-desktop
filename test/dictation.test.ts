import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { SpeechEvent, SpeechProbe } from '../src/dictation-types';
import { Dictation, dictationScript, parseSpeechLine, SpeechLines, speechCommand } from '../src/main/dictation';
import { readVoice, voiceEnabled, withWords, type Recording } from '../src/ui/voice-input';

afterEach(() => vi.useRealTimers());
const parse = (value: unknown) => parseSpeechLine(Buffer.from(JSON.stringify(value)));

it('accepts the expected bounded recognizer messages and ignores malformed output', () => {
  expect(parse({ type: 'ready', culture: 'en-US' })).toEqual({ type: 'ready', culture: 'en-US' });
  expect(parse({ type: 'probe', culture: 'en-US', count: 0 })).toEqual({ type: 'probe', culture: 'en-US', count: 0 });
  expect(parse({ type: 'final', text: 'Pagoda café' })).toEqual({ type: 'final', text: 'Pagoda café' });
  expect(parse({ type: 'level', value: 55 })).toEqual({ type: 'level', value: 55 });
  for (const value of [null, {}, { type: 'partial', text: 3 }, { type: 'level', value: 101 },
    { type: 'error', code: 'anything' }, { type: 'final', text: 'x'.repeat(8193) }]) {
    expect(parse(value)).toBeUndefined();
  }
});

it('reassembles chunks and discards a whole oversize line', () => {
  const wire = Buffer.from('junk\n{"type":"partial","text":"café"}\r\n{"type":"done"}\n');
  const lines = new SpeechLines();
  const events: unknown[] = [];
  for (const byte of wire) lines.push(Buffer.from([byte]), event => events.push(event));
  lines.push(Buffer.from('x'.repeat(8193)), event => events.push(event));
  lines.push(Buffer.from('{"type":"ready","culture":"en-US"}\n{"type":"done"}\n'), event => events.push(event));
  expect(events).toEqual([{ type: 'partial', text: 'café' }, { type: 'done' }, { type: 'done' }]);
});

it('uses an absolute Windows PowerShell path and one fixed command statement', () => {
  expect(speechCommand('D:\\Windows')).toEqual({
    exe: 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', '-'], hide: true,
  });
  expect(() => speechCommand('Windows')).toThrow();
  expect(dictationScript.trim().split('\n')).toHaveLength(1);
  expect(dictationScript).not.toContain('$' + '{');
  expect(dictationScript).toContain('DictationGrammar');
  expect(dictationScript).toContain('RecognizeAsync(RecognizeMode.Multiple)');
});

function mock() {
  vi.useFakeTimers();
  let signal: (event: SpeechEvent | SpeechProbe) => void = () => undefined;
  let ended = () => {};
  const child = { write: vi.fn(), kill: vi.fn() };
  const open = vi.fn((_mode, receive: typeof signal, end: typeof ended) => {
    signal = receive;
    ended = end;
    return child;
  });
  const service = new Dictation(open);
  return { service, open, child, signal: (event: SpeechEvent | SpeechProbe) => signal(event), ended: () => ended() };
}
const ready: SpeechEvent = { type: 'ready', culture: 'en-US' };

it('caches the probe and hides the microphone for zero recognizers', async () => {
  const fixture = mock();
  const first = fixture.service.probe();
  fixture.signal({ type: 'probe', count: 0, culture: 'en-US' });
  fixture.ended();
  expect(await fixture.service.probe()).toBe(await first);
  expect(fixture.open).toHaveBeenCalledTimes(1);
  expect(voiceEnabled(0)).toBe(false);
  expect(voiceEnabled(1)).toBe(true);
});

it('opens the microphone only for voice typing, never to look for a recognizer', () => {
  const fixture = mock();
  void fixture.service.probe();
  expect(fixture.open.mock.calls.map(([mode]) => mode)).toEqual(['probe']);
  fixture.ended();
  fixture.service.start(vi.fn());
  expect(fixture.open.mock.calls.map(([mode]) => mode)).toEqual(['probe', 'listen']);
  // The Windows side answers a probe and returns before it touches the audio device.
  const probe = dictationScript.indexOf('if (mode == "probe")'), audio = dictationScript.indexOf('SetInputToDefaultAudioDevice');
  expect(probe).toBeGreaterThan(-1);
  expect(audio).toBeGreaterThan(probe);
  expect(dictationScript.slice(probe, audio)).toContain('return;');
  expect(dictationScript.match(/SetInputToDefaultAudioDevice/g)).toHaveLength(1);
  fixture.service.close();
});

it('runs one child and flushes final words after Stop', () => {
  const fixture = mock();
  const emit = vi.fn();
  expect(fixture.service.start(emit)).toBe(true);
  expect(fixture.service.start(emit)).toBe(false);
  fixture.signal(ready);
  fixture.service.stop();
  expect(fixture.child.write).toHaveBeenCalledWith('stop');
  fixture.signal({ type: 'final', text: 'last words' });
  fixture.signal({ type: 'done' });
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(['ready', 'final', 'done']);
  expect(fixture.child.kill).toHaveBeenCalledTimes(1);
});

it('discards a cancelled final and kills a stuck recognizer when stop times out', () => {
  const fixture = mock();
  const emit = vi.fn();
  fixture.service.start(emit);
  fixture.service.stop(true);
  expect(fixture.child.write).toHaveBeenCalledWith('cancel');
  fixture.signal({ type: 'final', text: 'ignored' });
  vi.advanceTimersByTime(3000);
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(['done']);
  expect(fixture.child.kill).toHaveBeenCalledTimes(1);
});

it('keeps the last recognized words at two minutes and releases the child', () => {
  const fixture = mock();
  const emit = vi.fn();
  fixture.service.start(emit);
  fixture.signal(ready);
  fixture.signal({ type: 'partial', text: 'last syllables' });
  vi.advanceTimersByTime(120_000);
  expect(emit.mock.calls.at(-2)).toEqual([{ type: 'final', text: 'last syllables' }]);
  expect(emit.mock.calls.at(-1)).toEqual([{ type: 'done' }]);
  expect(fixture.child.kill).toHaveBeenCalledTimes(1);
});

it('reports eight seconds of silence and kills a child when its window closes', () => {
  const fixture = mock();
  const emit = vi.fn();
  fixture.service.start(emit);
  fixture.signal(ready);
  vi.advanceTimersByTime(8000);
  expect(emit).toHaveBeenCalledWith({ type: 'error', code: 'silence' });
  fixture.service.start(emit);
  fixture.service.close();
  expect(fixture.child.kill).toHaveBeenCalledTimes(2);
});

it('preserves the draft, separates guessed text, and freezes the state on cancellation', () => {
  const initial: Recording = { id: 1, phase: 'starting', base: 'Original  ', guess: '', words: '', levels: Array(24).fill(0) };
  const listening = readVoice(initial, { ...ready, session: 1 }, 100);
  expect(listening).toMatchObject({ phase: 'listening', startedAt: 100 });
  const partial = readVoice(listening, { type: 'partial', text: 'hi', session: 1 });
  expect(partial).toMatchObject({ guess: 'hi', words: '' });
  const final = readVoice(partial, { type: 'final', text: 'hello there', session: 1 });
  expect(withWords(final.base, final.words)).toBe('Original  hello there');
  expect(withWords(initial.base, '')).toBe(initial.base);
  const cancelled = { ...final, cancelled: true };
  expect(readVoice(cancelled, { type: 'final', text: 'ignored', session: 1 })).toBe(cancelled);
});

it('uses static waveform bars for reduced motion', () => {
  const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
  expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.voice-wave i\s*\{\s*height:40%/);
});
