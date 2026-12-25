import { describe, expect, it } from 'vitest';
import type { Attachment, Message } from '../src/shared';
import { cantReadImages, noImagesMessage } from '../src/friendly-error';
import { questionWithImages, rewritten } from '../src/unread-images';

const file = (kind: Attachment['kind'], name: string) => ({ id: name, kind, name, size: 1, mime: 'x' }) as Attachment;
const asked = { id: 'asked', role: 'user', text: 'What is this?', status: 'done', firstPhoto: 1, attachments: [file('image', 'heron.png'), file('pdf', 'guide.pdf')] } as Message;
const reply = { id: 'reply', role: 'assistant', text: '', status: 'error', error: noImagesMessage } as Message;

describe('images a model cannot read', () => {
  it('are recognised in new errors and in ones saved earlier', () => {
    expect(cantReadImages(noImagesMessage)).toBe(true);
    expect(cantReadImages("This model can't read images. Pick a vision model, or remove the image.")).toBe(true);
    expect(cantReadImages('OpenAI turned down the API key.')).toBe(false);
  });
  it('can be left out when words remain and nothing earlier brings images', () => {
    expect(questionWithImages([asked, reply], reply)).toBe(asked);
    const cases: Message[][] = [
      [{ ...asked, text: ' ' }, reply],
      [{ ...asked, attachments: [file('pdf', 'guide.pdf')] }, reply],
      [{ ...asked, id: 'earlier' }, { ...reply, id: 'answer' }, asked, reply],
      [reply],
    ];
    for (const messages of cases) expect(questionWithImages(messages, reply)).toBeUndefined();
  });
  it('leave the other files and the first question alone', () => {
    const next = rewritten(asked, 'next', 'What is this?', true);
    expect(next.attachments?.map(item => item.name)).toEqual(['guide.pdf']);
    expect(next).not.toHaveProperty('firstPhoto');
    expect(asked.attachments).toHaveLength(2);
    expect(rewritten({ ...asked, attachments: [file('image', 'heron.png')] }, 'next', 'Hi', true)).not.toHaveProperty('attachments');
    expect(rewritten(asked, 'next', 'Changed')).toEqual({ ...asked, id: 'next', text: 'Changed' });
  });
});
