import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentStore } from '../src/main/attachments';
import { attachmentContent, confirmUploads, uploadsForReply } from '../src/main/attachment-turns';
import { imageBatchLimit, uploadReview } from '../src/upload-sharing';
import { ImageViewer } from '../src/ui/image-viewer';
import { UploadReview } from '../src/ui/uploads';
import { chooseLanguage, localizedUploadReview } from '../src/ui/locale';
import { maxDraftUploads } from '../src/shared';
import type { Attachment, Connection, Message } from '../src/shared';

const model: Connection = { id: 'local', name: 'Local', kind: 'custom', url: 'http://127.0.0.1:8910/v1', model: 'reader' };
const photo: Attachment = { id: 'picture', kind: 'image', name: 'night.png', mime: 'image/png', size: 6, width: 24, height: 32 };
const note: Attachment = { id: 'note', kind: 'text', name: 'private.txt', mime: 'text/plain', size: 4, chars: 4 };
function shared(files: Attachment[]): Message {
  const review = uploadReview(files, model)!;
  return { id: files[0].id, text: 'Read this', role: 'user', ...confirmUploads(files, model, true, review.confirmation) };
}

describe('review before sending a photo or document', () => {
  it('names the recipient and duration, starts unchecked and previews actual image dimensions', () => {
    const review = uploadReview([photo, note], model)!;
    const markup = renderToStaticMarkup(<UploadReview review={review} confirmed={false} change={() => {}}/>);
    expect(markup).toContain('Share 2 files with reader at 127.0.0.1:8910 for up to six turns in this chat.');
    expect(markup).toContain('type="checkbox"');
    expect(markup).not.toContain('checked');
    expect(renderToStaticMarkup(<ImageViewer file={photo} close={() => {}} save={() => {}}/>)).toContain('24 × 32');
  });

  it('localizes the exact consent without widening the file, destination or time scope', async () => {
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    try {
      await chooseLanguage('zh-CN');
      const files = [photo, note];
      const review = uploadReview(files, model)!;
      const translated = localizedUploadReview(review, files.length, model)!;
      expect(translated.confirmation).toBe(review.confirmation);
      expect(translated.note).toBe('将 2 个文件共享给 reader（127.0.0.1:8910）。此对话最多六轮可使用这些文件。');
      expect(localizedUploadReview(review, files.length, { ...model, model: 'another' })).toEqual(review);
      expect(localizedUploadReview(review, files.length, { ...model, url: 'http://127.0.0.1:9999/v1' })).toEqual(review);
      const markup = renderToStaticMarkup(<UploadReview review={translated} confirmed={false} change={() => {}}/>);
      expect(markup).toContain(translated.note);
      expect(markup).not.toContain('checked');
      expect(() => confirmUploads(files, model, false, translated.confirmation)).toThrow(/Check the files/);
      const search = { ...model, webSearch: true };
      const blocked = localizedUploadReview(uploadReview(files, search), files.length, search);
      expect(blocked).toEqual({ note: '分享文件前请关闭网页搜索。' });
      const many = Array.from({ length: maxDraftUploads + 1 }, (_, id) => ({ ...photo, id: String(id) }));
      expect(localizedUploadReview(uploadReview(many, model), many.length, model)?.note).toContain('尚未发送任何内容。');
    } finally {
      await chooseLanguage('en');
      vi.unstubAllGlobals();
    }
  });

  it('requires a direct confirmation for that file list and destination', () => {
    const files = [photo, note];
    const review = uploadReview(files, model)!;
    expect(confirmUploads([], model, false, undefined)).toEqual({});
    expect(() => confirmUploads(files, model, false, review.confirmation)).toThrow(/Check the files/);
    expect(() => confirmUploads(files, model, true, undefined)).toThrow(/Check the files/);
    expect(() => confirmUploads([photo], model, true, review.confirmation)).toThrow(/Check the files/);
    expect(() => confirmUploads(files, { ...model, model: 'another' }, true, review.confirmation)).toThrow(/Check the files/);
    expect(() => confirmUploads(files, { ...model, webSearch: true }, true, review.confirmation)).toThrow(/web search/);
    expect(() => confirmUploads(files, { ...model, kind: 'codex' }, true, review.confirmation)).toThrow(/accepts images/);
    expect(uploadReview(files, { ...model, kind: 'openai', model: 'gpt-5-search-api' })?.confirmation).toBeUndefined();
    expect(uploadReview(files, { ...model, kind: 'openrouter', model: 'reader:online' })?.confirmation).toBeUndefined();
    expect(shared(files).uploadReceipt).toMatch(/^[a-f0-9]{64}$/);
  });

  it('never loads file contents or names for an unconfirmed destination or an older chat without a receipt', async () => {
    const turn = shared([photo, note]);
    const reader = { text: vi.fn(), image: vi.fn() };
    for (const change of [{ id: 'other' }, { url: 'https://example.org/v1' }, { model: 'fallback' }, { webSearch: true }]) {
      const filtered = uploadsForReply([turn], { ...model, ...change });
      expect(await attachmentContent(filtered, reader)).toEqual(['Read this\n\n[Files not shared with this model.]']);
    }
    await attachmentContent(uploadsForReply([{ ...turn, uploadReceipt: undefined }], model), reader);
    expect(reader.text).not.toHaveBeenCalled();
    expect(reader.image).not.toHaveBeenCalled();
    expect(turn.attachments).toEqual([photo, note]);
  });

  it('preserves recent documents and newest images without building an oversized request', async () => {
    const big = { ...photo, size: imageBatchLimit };
    const last = shared([{ ...photo, id: 'next' }]);
    expect(() => shared([big, photo])).toThrow(/12 MB/);
    expect(uploadsForReply([shared([big, note]), last], model).map(m => m.attachments)).toEqual([[note], last.attachments]);
    const reader = { text: vi.fn(), image: async () => ({ file: photo, data: Buffer.alloc(imageBatchLimit + 1) }) };
    await expect(attachmentContent([last], reader)).rejects.toThrow(/12 MB/);
  });

  it('shares the normalized bytes only and detects a changed stored copy even after a restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orbit-reviewed-'));
    try {
      const inspect = () => ({ width: 1, height: 1, thumbnail: new Uint8Array([1]) });
      const store = new AttachmentStore(root, inspect);
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
      const file = await store.add('photo.png', bytes, true);
      const document = await store.add('notes.txt', Buffer.from('first'), false);
      const message = shared([file, document]);
      store.commit([file, document]);
      await store.close();
      const reopened = new AttachmentStore(root, inspect);
      reopened.register([file, document]);
      const content = await attachmentContent(uploadsForReply([message], model), reopened);
      expect(content[0]).toContainEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + bytes.toString('base64') } });
      await writeFile(join(root, 'attachments', file.id + '.png'), Buffer.alloc(4));
      await writeFile(join(root, 'attachments', document.id + '.txt'), 'later');
      await expect(reopened.image(file.id)).rejects.toThrow(/attachment/);
      await expect(reopened.text(document.id)).rejects.toThrow(/attachment/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
