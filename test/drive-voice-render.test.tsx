import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TalkButton } from '../src/ui/drive-voice';

it('defaults to on-PC transcription without a provider or a way to send audio', () => {
  const html = renderToStaticMarkup(<TalkButton setGoal={vi.fn()} setActive={vi.fn()}/>);
  expect(html).toContain('Voice stays on this PC.');
  expect(html).toContain('Windows default');
  expect(html).toContain('Hold to talk');
  expect(html).not.toContain('Transcription model');
  expect(html).not.toContain('Send audio');
});

it('offers optional service transcription without selecting it', () => {
  const html = renderToStaticMarkup(<TalkButton connection={{ kind: 'openai', id: 'demo', name: 'Demo', model: 'fixture', url: '' }}
    setGoal={vi.fn()} setActive={vi.fn()}/>);
  expect(html).toContain('<option value="pc" selected="">On this PC</option>');
  expect(html).toContain('With the selected model');
  expect(html).not.toContain('Send audio');
});
