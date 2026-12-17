import { describe, expect, it } from 'vitest';
import { confirmUploads, mentionedPhotos, photoReply } from '../src/main/attachment-turns';
import { screenshotDraft, screenshotFile, screenshotPreset, screenshotResult } from '../src/screenshot-results';
import type { Attachment, Connection, Message } from '../src/shared';
import { uploadReview } from '../src/upload-sharing';

const model: Connection = { id: 'demo', name: 'Demo', kind: 'custom', model: 'reader', url: 'http://127.0.0.1:8910/v1' };
const images = (count: number, offset = 0): Attachment[] => Array.from({ length: count }, (_, i) => ({
  id: (offset + i + 1).toString(16).padStart(32, '0'), name: 'private-name.png', kind: 'image', mime: 'image/png', size: 100,
}));
const first = images(2);
const source: Message = { id: 'one', status: 'done', role: 'user', text: 'Earlier',
  ...confirmUploads(first, model, true, uploadReview(first, model)?.confirmation) };
const files = images(2, 2);
const ask: Message = { id: 'second', role: 'user', status: 'done', text: screenshotDraft('receipts', ''),
  ...confirmUploads(files, model, true, uploadReview(files, model)?.confirmation, [source]) };
const header = 'Photo | Merchant | Date | Total | Currency\n';
const line = 'Photo 3 | Corner Market | ? | 4.10 | USD';
function reply(text = header + line): Message {
  return { id: 'response', role: 'assistant', status: 'done', text, model: 'reader',
    photoSources: mentionedPhotos(photoReply([source, ask], model, 'chat').sources, text) };
}
const result = (text: string) => screenshotResult('chat', ask, reply(text));

describe('screenshot drafts and approved sources', () => {
  it('keeps personal instructions when changing formats without accumulating prompts', () => {
    const words = '  Keep the order.\nInclude my footnotes.';
    const draft = screenshotDraft('receipts', words);
    expect(draft.endsWith(words)).toBe(true);
    expect(screenshotDraft('receipts', draft)).toBe(draft);
    expect(screenshotDraft('notes', draft)).toBe(screenshotDraft('notes', words));
    expect(screenshotPreset(screenshotDraft('timeline', draft))).toBe('timeline');
    expect(screenshotPreset('Not this: ' + draft)).toBeUndefined();
    expect(screenshotPreset(screenshotDraft('notes', '') + ' changed')).toBeUndefined();
    expect(result(header + line)?.rows[0].photo).toBe(3);
  });

  it('requires this question, its complete adjacent set and the matching completed answer', () => {
    const answer = reply();
    expect(screenshotResult('elsewhere', ask, answer)).toBeUndefined();
    for (const patch of [{ inherited: true }, { uploadReceipt: 'other' }, { text: 'Show a table.' }, { id: 'elsewhere' },
      { attachments: [...files].reverse() }, { attachments: [...files, { ...files[0], kind: 'text' as const }] }]) {
      expect(screenshotResult('chat', { ...ask, ...patch }, answer)).toBeUndefined();
    }
    for (const patch of [{ inherited: true }, { model: 'changed' }, { status: 'streaming' as const },
      { budgetReached: true }, { pausedAtLimit: true }, { error: 'Stopped' },
      { status: 'error' as const }, { status: 'cancelled' as const }, { photoSources: undefined }, { displayOnly: true }]) {
      expect(screenshotResult('chat', ask, { ...answer, ...patch })).toBeUndefined();
    }
    expect(result(header + 'Photo 1 | x | ? | ? | ?')).toBeUndefined();
    expect(result(header + line + '\nPhoto 1 | x | ? | ? | ?')).toBeUndefined();
  });

  it('reviews a 200-photo batch with a new final model, never file names or IDs in the export', () => {
    const attachments = images(200), receipt = 'f'.repeat(64);
    const user = { ...ask, attachments, firstPhoto: 1, photoBatch: true, displayOnly: true, uploadReceipt: receipt };
    const answer = { ...reply(), photoBatch: true, displayOnly: true, model: 'final',
      text: header + attachments.map((_, i) => 'photo ' + (i + 1) + ' | Desk | ? | 20 | EUR').join('\n'),
      photoSources: { chat: 'chat', model: 'final', groups: [{ turn: user.id, receipt, first: 1, ids: attachments.map(x => x.id) }] } };
    const reviewed = screenshotResult('chat', user, answer)!;
    expect(reviewed.rows.length).toBe(200);
    expect(reviewed.missing).toBe(0);
    const saved = screenshotFile(reviewed);
    expect(saved.name).toBe('orbit-receipts.csv');
    expect(saved.text).toContain('"200","Desk","Not visible","20","EUR"');
    expect(saved.text).not.toContain(attachments[0].name);
    expect(saved.text).not.toContain(attachments[0].id);
    expect(screenshotResult('chat', user, { ...answer, photoBatch: false })).toBeUndefined();
  });
});

describe('strict tables with plain-text fields', () => {
  it('accepts Markdown framing, counts omitted photos, marks uncertain data and never invents amounts', () => {
    const table = result('| photo | merchant | date | total | currency |\r\n|:--|--|--:|--|--|\r\n'
      + '| Photo #4 | ~Fruits | \u200b? | \ufeff~4.20 | ~CAD |')!;
    expect(table.missing).toBe(1);
    expect(table.rows).toEqual([{ photo: 4, fields: ['Inferred: Fruits', 'Not visible', 'Not visible', 'Not visible'] }]);
    expect(screenshotFile(table).text).not.toContain('4.20');
  });

  it('starts the spreadsheet with a UTF-8 signature and preserves multilingual merchants', () => {
    const file = screenshotFile(result(header + 'photo 3 | 小店 • café | ? | 420 | JPY')!);
    expect(Buffer.from(file.text).subarray(0, 3)).toEqual(Buffer.from([239, 187, 191]));
    expect(file.text).toContain('"小店 • café"');
  });

  it('quotes fields and protects formulas even after leading ignorable or compatibility characters', () => {
    for (const prefix of ['=', '+', '-', '@', '＝', '＋', '－', '＠', '﹦', '﹢', '﹣', '﹫']) {
      const row = 'photo 3 | \u200b ' + prefix + 'SUM(4,6) | "Q" | -1 | ?';
      const csv = screenshotFile(result(header + row)!).text;
      expect(csv).toContain('"3","\'' + prefix + 'SUM(4,6)","""Q""","\'-1","Not visible"\r\n');
    }
  });

  it('keeps timeline order and repeated references, with source numbers in a plain document', () => {
    const text = 'Photo | Time | Speaker | Message\nphoto 4 | 07:10 | C | Hi\nphoto 4 | ? | D | Hello';
    const question = { ...ask, text: screenshotDraft('timeline', '') };
    const table = screenshotResult('chat', question, reply(text))!;
    expect(screenshotFile(table)).toEqual({ name: 'orbit-timeline.txt', text: '07:10, C (Photo 4)\nHi\n\nNot visible, D (Photo 4)\nHello\n' });
    const document = screenshotResult('chat', { ...ask, text: screenshotDraft('notes', '') },
      reply('Photo | Heading | Paragraph\nPhoto 3 | ~Trip | 雪と花\nPhoto 4 | Schedule | 09:15'))!;
    expect(screenshotFile(document)).toEqual({ name: 'orbit-notes.txt', text: 'Inferred: Trip (Photo 3)\n雪と花\n\nSchedule (Photo 4)\n09:15\n' });
  });

  it('rejects a whole result rather than losing, splitting or hiding a row', () => {
    for (const invalid of [line, header, 'Here is the result.\n' + header + line, header + line + '\n' + line,
      header + line + '\n|extra|', header + line + ' | more', header + 'photo 3 | x | y | z',
      header + line + '\u0000', header + line + '\u202e', header + line + '\u2067', header + line + '\udc01',
      header + line + '\u2028', header + line + '\nphoto 4 | X | tab\there | 3 | ?',
      header + line + '\nPhoto 5 | x | ? | ? | ?', header + line + 'a'.repeat(2048), header + line + '\n'.repeat(256_000)]) {
      expect(result(invalid)).toBeUndefined();
    }
    const timeline = 'Photo | Time | Speaker | Message\n' + 'photo 3 | ? | C | Hi\n'.repeat(1_001);
    expect(screenshotResult('chat', { ...ask, text: screenshotDraft('timeline', '') }, reply(timeline))).toBeUndefined();
  });
});
