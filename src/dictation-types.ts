export type DictationError = 'no_recognizer' | 'no_microphone' | 'failed' | 'silence';
export type SpeechEvent = { type: 'ready'; culture: string } | { type: 'level'; value: number }
  | { type: 'partial' | 'final'; text: string } | { type: 'error'; code: DictationError } | { type: 'done' };
export type SpeechProbe = { type: 'probe'; count: number; culture: string };
export type DictationEvent = SpeechEvent & { session: number };
