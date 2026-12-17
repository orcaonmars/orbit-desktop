import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VoiceDraft, VoiceNotice, VoiceToolbar, voiceHint, type Recording } from '../src/ui/voice-input';

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;
const recording = (extra: Partial<Recording> = {}): Recording =>
  ({ id: 1, phase: 'listening', base: '', words: '', guess: '', levels: [0, 5, 40, 100], ...extra });

describe('VoiceToolbar', () => {
  it('draws one bar per level with a visible minimum height and starts the clock at zero', () => {
    const html = renderToStaticMarkup(<VoiceToolbar recording={recording()} stop={noop}/>);
    expect(count(html, '<i style=')).toBe(4);
    expect(count(html, 'style="height:12%"')).toBe(2);
    expect(html).toContain('style="height:40%"');
    expect(html).toContain('style="height:100%"');
    expect(html).toContain('<time>0:00</time>');
    expect(html).not.toContain('disabled=""');
  });

  it('turns both buttons off while it stops', () => {
    const html = renderToStaticMarkup(<VoiceToolbar recording={recording({ phase: 'stopping' })} stop={noop}/>);
    expect(html).toMatch(/aria-label="Cancel recording" title="Cancel recording" disabled=""/);
    expect(html).toMatch(/aria-label="Stop and keep words" title="Stop and keep words" disabled=""/);
  });
});

describe('VoiceDraft', () => {
  it('joins earlier text and heard words, and shows the live guess apart', () => {
    const html = renderToStaticMarkup(<VoiceDraft recording={recording({ base: 'Hello', words: 'there', guess: 'friend' })}/>);
    expect(html).toBe('<div class="voice-draft" role="textbox" aria-label="Message Orbit" aria-readonly="true">Hello there<span> friend</span></div>');
  });

  it('shows only the guess when nothing is final yet', () => {
    const html = renderToStaticMarkup(<VoiceDraft recording={recording({ guess: 'maybe' })}/>);
    expect(html).toContain('<span>maybe</span>');
    expect(html).not.toContain('Listening…');
  });

  it('ignores blank words and keeps the draft when the guess is empty', () => {
    const html = renderToStaticMarkup(<VoiceDraft recording={recording({ base: 'Draft ', words: '   ' })}/>);
    expect(html).toContain('>Draft <span></span></div>');
  });
});

describe('VoiceNotice', () => {
  it('explains a missing recognizer without a settings button', () => {
    const html = renderToStaticMarkup(<VoiceNotice error="no_recognizer"/>);
    expect(html).toContain('<p class="error">' + voiceHint + '</p>');
    expect(html).not.toContain('<button');
  });

  it('asks the user to try again after silence', () => {
    const html = renderToStaticMarkup(<VoiceNotice error="silence"/>);
    expect(html).toContain('Didn&#x27;t catch that. Try again.');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('<button');
  });
});
