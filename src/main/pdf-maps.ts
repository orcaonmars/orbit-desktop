import { Buffer } from 'node:buffer';
import { readZipEntry } from './zip';

let archive: Promise<Buffer> | undefined;
/** About a megabyte, and only a PDF with one of these encodings needs it. */
const load = () => archive ??= import('../../third-party/pdf-character-maps.zip?url&inline')
  .then(({ default: url }) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));

/** Gives the PDF reader the character maps of Chinese, Japanese and Korean fonts that a PDF names but doesn't include. */
export class CharacterMaps {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    if (kind !== 'cMapUrl' || !/^[\w-]{1,40}\.bcmap$/.test(filename)) throw new Error('Not part of Pagoda.');
    // The reader keeps what it gets, so it gets its own copy.
    return Uint8Array.from(readZipEntry(await load(), filename, { maxEntries: 200, maxOutputLength: 200_000 }));
  }
}
