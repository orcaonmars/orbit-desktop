import { renderToStaticMarkup } from 'react-dom/server';
import { renderReady } from './render-ready';
import { describe, expect, it, vi } from 'vitest';
import type { Attachment, Connection, Message, Thread } from '../src/shared';
import { attachmentContent, confirmUploads, mentionedPhotos, photoReply } from '../src/main/attachment-turns';
import { defaultData, decodeHistory } from '../src/main/history-codec';
import { uploadReview, imageBatchLimit } from '../src/upload-sharing';
import { forkChat } from '../src/preferences';
import { chatJson } from '../src/chat-export';
import { photoLinks } from '../src/ui/photo-links';
import { contextTurns } from '../src/main/compaction';
import PhotoBatches from '../src/ui/photo-batch-review';
import { RenderMessage } from '../src/ui/visuals';

const model: Connection = { id: 'local', name: 'Demo', kind: 'custom', model: 'reader', url: 'http://127.0.0.1:8910/v1' };
const image = (n: number): Attachment => ({
  id: n.toString(16).padStart(32, '0'), kind: 'image', name: 'scan.png', mime: 'image/png', size: 3,
});
const share = (from: number, count: number, prior: Message[], destination = model): Message => {
  const files = Array.from({ length: count }, (_, index) => image(from + index));
  const review = uploadReview(files, destination)!;
  return { id: 'source-' + from, role: 'user', status: 'done', text: 'Check these',
    ...confirmUploads(files, destination, true, review.confirmation, prior) };
};
function conversation() {
  const messages: Message[] = [];
  for (const n of [1, 11, 21, 31]) messages.push(share(n, 10, messages));
  const reply = photoReply(messages, model, 'review');
  const answer: Message = { id: 'answer', role: 'assistant', status: 'done', model: model.model,
    text: 'See photo 37.', photoSources: reply.sources };
  const thread: Thread = { id: 'review', title: 'Review', updated: 0, mode: 'chat', messages: [...messages, answer] };
  return { messages, answer, reply, thread };
}

describe('isolated photo reviews', () => {
  it('links photo 37 only to its adjacent reviewed set, without including that exchange in later requests', () => {
    const attachments = Array.from({ length: 200 }, (_, n) => image(n + 1));
    const receipt = 'e'.repeat(64);
    const user: Message = { id: 'batch', role: 'user', text: 'Read these', status: 'done', displayOnly: true,
      photoBatch: true, firstPhoto: 1, uploadReceipt: receipt, attachments };
    const answer: Message = { id: 'final', role: 'assistant', text: 'See photo 37', model: 'reader', status: 'done',
      photoBatch: true, displayOnly: true, photoSources: { chat: 'one', model: 'reader', groups: [
        { turn: 'batch', receipt, first: 1, ids: attachments.map(file => file.id) },
      ] } };
    const turns = [user, answer];
    expect(photoLinks('one', turns).get('final')?.get(37)).toBe(attachments[36]);
    expect(contextTurns(turns)).toEqual([]);
    expect(photoReply(turns, model, 'one').sources).toBeUndefined();
    expect(share(1, 1, turns).firstPhoto).toBe(1);
    expect(photoLinks('elsewhere', turns).size).toBe(0);
    expect(photoLinks('one', [user, share(1, 1, []), answer]).size).toBe(0);
    for (const change of [{ photoBatch: false }, { displayOnly: false }, { uploadReceipt: 'changed' },
      { inherited: true }, { attachments: [...attachments].reverse() }]) {
      expect(photoLinks('one', [{ ...user, ...change }, answer]).size).toBe(0);
    }
    for (const change of [{ photoBatch: false }, { displayOnly: false }, { status: 'cancelled' as const }, { photoSources: undefined }]) {
      expect(photoLinks('one', [user, { ...answer, ...change }]).size).toBe(0);
    }
  });

  it('distinguishes the active request range from confirmed progress and the final text step', () => {
    const markup = renderToStaticMarkup(<PhotoBatches progress={{ completed: 80, last: 90, total: 214 }}/>);
    expect(markup).toContain('aria-valuenow="80"');
    expect(markup).toContain('aria-valuemax="214"');
    expect(markup).toContain('Reading 81 to 90 of 214');
    const end = renderToStaticMarkup(<PhotoBatches progress={{ completed: 214, total: 214 }}/>);
    expect(end).toContain('Combining notes from 214 photos');
    expect(end).not.toContain('Reading');
  });
});

describe('the photos actually sent for an answer', () => {
  it('numbers only approved image parts in the order read, without mutating the original user text', async () => {
    const { messages, reply, thread } = conversation();
    const read = vi.fn(async (id: string) => ({ data: Buffer.from('abc'), file: image(parseInt(id, 16)) }));
    const content = await attachmentContent(reply.turns, { image: read, text: vi.fn() });
    expect(content).toHaveLength(4);
    expect(content[3][0]).toEqual({ type: 'text', text: 'Check these\n\n[Images in order: photo 31, photo 32, photo 33, photo 34, photo 35, photo 36, photo 37, photo 38, photo 39, photo 40.]' });
    expect(read.mock.calls.map(call => call[0])).toEqual(messages.flatMap(m => m.attachments!.map(a => a.id)));
    expect(messages.every(m => m.text === 'Check these')).toBe(true);
    expect(photoLinks(thread.id, thread.messages).get('answer')?.get(37)).toBe(messages[3].attachments![6]);
    expect(JSON.stringify(content)).not.toContain(image(37).id);
    expect(mentionedPhotos(reply.sources, 'See photo 37.')?.groups.map(group => group.first)).toEqual([31]);
    expect(mentionedPhotos(reply.sources, 'See photo 47.')).toBeUndefined();
  });

  it('keeps numbers stable after the six-turn window slides and images are omitted for size', () => {
    const { messages } = conversation();
    const tail = Array.from({ length: 4 }, (_, i): Message => ({ role: 'user', id: 'later-' + i, text: 'Next' }));
    const recent = photoReply([...messages, ...tail], model, 'review');
    expect(recent.sources?.groups.map(group => group.first)).toEqual([21, 31]);
    const large = { ...image(41), size: imageBatchLimit };
    const last: Message = { id: 'large', role: 'user', text: 'Check this', status: 'done',
      ...confirmUploads([large], model, true, uploadReview([large], model)?.confirmation, messages) };
    const limited = photoReply([...messages, last], model, 'review');
    expect(limited.sources?.groups).toHaveLength(1);
    expect(limited.turns.at(-1)?.text).toContain('photo 41');
    expect(limited.turns[0].attachments).toEqual([]);
  });

  it('does not label files on fallback, changed endpoints, web search, or before numbering was supported', () => {
    const { messages } = conversation();
    for (const change of [{ model: 'backup' }, { url: 'https://example.org/v1' }, { webSearch: true }]) {
      const reply = photoReply(messages, { ...model, ...change }, 'review');
      expect(reply.sources).toBeUndefined();
      expect(reply.turns.flatMap(turn => turn.attachments)).toEqual([]);
    }
    expect(share(41, 1, messages, { ...model, model: 'backup' }).firstPhoto).toBe(1);
    expect(photoReply([{ ...messages[0], firstPhoto: undefined }, messages[1]], model, 'review').sources).toBeUndefined();
    expect(photoReply([messages[0], { ...messages[1], firstPhoto: 8 }], model, 'review').sources).toBeUndefined();
  });

  it('resolves after reopening, but not a fork, another branch or a malformed or stale answer', () => {
    const { thread, messages, answer } = conversation();
    const reopened = decodeHistory(JSON.stringify({ ...defaultData(), threads: [thread] })).data.threads[0];
    expect(photoLinks(reopened.id, reopened.messages).get('answer')?.get(37)).toEqual(image(37));
    expect(chatJson(thread)).not.toContain(image(37).id);
    expect(photoLinks('other', thread.messages).size).toBe(0);
    const fork = forkChat(thread, 'fork', 10);
    expect(fork.messages.at(-1)?.photoSources).toBeUndefined();
    expect(photoLinks(fork.id, fork.messages).size).toBe(0);
    expect(photoLinks(thread.id, [answer, ...messages]).size).toBe(0);
    for (const change of [{ id: 'sibling' }, { inherited: true }, { uploadReceipt: undefined }, { uploadReceipt: 'changed' },
      { firstPhoto: 32 }, { attachments: [...messages[3].attachments!].reverse() }]) {
      expect(photoLinks(thread.id, [...messages.slice(0, 3), { ...messages[3], ...change }, answer]).size).toBe(0);
    }
    for (const change of [{ status: 'streaming' as const }, { model: 'backup' }, { inherited: true }, { displayOnly: true },
      { photoSources: undefined }, { photoSources: { ...answer.photoSources!, groups: [null!] } }]) {
      expect(photoLinks(thread.id, [...messages, { ...answer, ...change }]).size).toBe(0);
    }
  });
});

describe('numbered photo references in an answer', () => {
  const { thread } = conversation();
  const photos = photoLinks(thread.id, thread.messages).get('answer');
  const render = (text: string, streaming = false) => renderReady(
    <RenderMessage text={text} photos={photos} openPhoto={() => {}} streaming={streaming}/>);
  it('keeps prose, emphasis and tables intact and inserts local buttons only for known numbers', async () => {
    const html = await render('**Photo 37** and photo #3. Not photo 41.\n\n| Receipt |\n|---|\n| PHOTO 1 |');
    expect(html.match(/class="photo-reference"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Open photo 37"');
    expect(html).toContain('>Photo 37</button></strong>');
    expect(html).toContain('>photo #3</button>');
    expect(html).toContain('>PHOTO 1</button></td>');
    expect(html).not.toContain('orbit-file:');
    expect(html).not.toContain(image(37).id);
  });
  it('opens a reference whose number alone is emphasised', async () => {
    for (const [text, label] of [['See photo **37**.', 'photo <strong>37</strong>'], ['See photo *37*.', 'photo <em>37</em>'],
      ['See photo **#37** and photo 3.', 'photo <strong>#37</strong>']]) {
      const html = await render(text);
      expect(html).toContain('aria-label="Open photo 37"');
      expect(html).toContain('>' + label + '</button>');
    }
    expect(await render('See photo **41**.')).not.toContain('photo-reference');
    expect(await render('See photo **37**b, photo **3**.4, photo **3**-9 and [photo **3**](https://example.org).')).not.toContain('photo-reference');
  });
  it('keeps the source group when the model emboldens only the number', () => {
    const { reply } = conversation();
    expect(mentionedPhotos(reply.sources, 'See photo **37**.')?.groups.map(group => group.first)).toEqual([31]);
    expect(mentionedPhotos(reply.sources, 'See photo __#37__ and **photo 38**.')?.groups.map(group => group.first)).toEqual([31]);
    expect(mentionedPhotos(reply.sources, 'See photo **37*.')).toBeUndefined();
    expect(mentionedPhotos(reply.sources, 'See photo **47**.')).toBeUndefined();
  });
  it('does not activate links, markup, code, prefixes, ranges or partial streamed numbers', async () => {
    expect(await render('photo 3', true)).not.toContain('photo-reference');
    expect(await render('photo 0 / photo 03 / photo 3.4 / photo 3-9 / photo 3.png / photo 3b / snapshotphoto 3')).not.toContain('photo-reference');
    expect(await render('[**photo 3**](https://example.org) and `photo 1`\n\n~~~\nphoto 4\n~~~')).not.toContain('photo-reference');
    expect(await render('<button value="1">photo 1</button>')).not.toContain('photo-reference');
    expect(await render('![photo 1](file:///not-a-photo)')).not.toContain('photo-reference');
  });
});
