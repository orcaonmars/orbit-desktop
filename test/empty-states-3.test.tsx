import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ToolStep } from '../src/shared';
import { Fleet } from '../src/ui/fleet';
import { keyHints } from '../src/ui/fleet-keys';
import { VoiceDraft, VoiceNotice, type Recording } from '../src/ui/voice-input';
import { SubagentFailure, WorkActivity } from '../src/ui/work-activity';

const banned = /—|!/;
const noop = () => {};

describe('fleet while loading', () => {
  it('says the tasks are loading instead of showing an empty list', () => {
    const screen = renderToStaticMarkup(<Fleet close={noop} openSettings={noop}/>);
    expect(screen).toContain('<p class="fleet-note" role="status">Loading tasks…</p>');
    expect(screen).not.toContain('No keys yet.');
  });

  it('explains resting and turned off keys in their tooltips', () => {
    expect(keyHints.cooling).toBe('The provider asked Orbit to wait. Orbit uses this key again when the wait ends.');
    expect(keyHints.disabled).toBe('Orbit does not use this key. Choose Turn on to use it again.');
    for (const hint of Object.values(keyHints)) expect(hint).not.toMatch(banned);
  });
});

describe('voice input', () => {
  const recording = (phase: Recording['phase']): Recording => ({ id: 1, phase, base: '', words: '', guess: '', levels: [] });

  it('says when the microphone is starting and when it is listening', () => {
    expect(renderToStaticMarkup(<VoiceDraft recording={recording('starting')}/>)).toContain('Starting the microphone…');
    expect(renderToStaticMarkup(<VoiceDraft recording={recording('listening')}/>)).toContain('Listening…');
  });

  it('explains a missing or blocked microphone and a stopped speech service in plain words', () => {
    const microphone = renderToStaticMarkup(<VoiceNotice error="no_microphone"/>);
    expect(microphone).toContain('Check that one is connected, and that microphone access for desktop apps is on in Windows Settings, Privacy and security.');
    expect(microphone).toContain('Open microphone settings');
    const failed = renderToStaticMarkup(<VoiceNotice error="failed"/>);
    expect(failed).toContain('The Windows speech service stopped. Try again, and if it keeps happening, restart Orbit.');
    expect(microphone + failed).not.toMatch(banned);
  });
});

describe('sub-agent steps', () => {
  const step: ToolStep = { id: 's1', name: 'delegate', params: { agent: 'reviewer', task: 'Check the plan' }, status: 'failed',
    output: 'connect ECONNREFUSED 127.0.0.1:1234' };

  it('shows a failed sub-agent in plain words with the raw text in the tooltip', () => {
    const screen = renderToStaticMarkup(<WorkActivity steps={[step]}/>);
    expect(screen).toContain('Nothing answered at reviewer. If it runs on this PC, start it, then try again.');
    expect(screen).toContain('title="connect ECONNREFUSED 127.0.0.1:1234"');
    expect(screen).not.toContain('<pre');
  });

  it('keeps a written message and names the sub-agent', () => {
    const screen = renderToStaticMarkup(<SubagentFailure name="reviewer" error="Ask a sub-agent from a task."/>);
    expect(screen).toContain('Reviewer could not finish. Ask a sub-agent from a task.');
    expect(screen).not.toContain('title=');
  });

  it('still shows the output of a step that finished', () => {
    const screen = renderToStaticMarkup(<WorkActivity steps={[{ ...step, status: 'approved', output: 'Looks good' }]}/>);
    expect(screen).toContain('<pre class="scroll">Looks good</pre>');
  });
});
