import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { decodeTextFile, limitText } from './attachment-text';
import { pastedName } from '../composer';
import { fileErrorMessage } from '../friendly-error';
import { docxText, EmptyDocx, hasDocxDocument } from './docx';
import { zipLocalSignature } from './zip';
import { damagedFile, fileExtension, maxDraftPhotos, maxDraftUploads, textExtensions, unreadableFile, uploadSizeMB, uploadTooLarge,
  type Attachment } from '../shared';

export { decodeText, limitText } from './attachment-text';

const megabyte = 1024 * 1024;
const countProblem = 'You can add up to ' + maxDraftUploads + ' files to one message.';
// Keep the original maximum draft photo allocation (ten 20 MiB images), even for concurrent IPC.
const draftPhotoBudget = maxDraftUploads * uploadSizeMB.image * megabyte;
const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const textTypes = new Set<string>(textExtensions);
const temporaryName = /^orbit-temp-[a-zA-Z0-9-]+$/;
const imageName = /^orbit-file:\/\/attachments\/([a-f0-9]{32})(?:(\.thumb))?\.(png|jpg)$/;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff]);

export function displayName(value: unknown): string {
  if (typeof value !== 'string') return 'File';
  const name = value.split(/[\\/]/).at(-1)?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() ?? '';
  const extension = fileExtension(name);
  if (name.length > 120 && extension && extension.length < 12) {
    return limitText(name, 119 - extension.length).text + '.' + extension;
  }
  return limitText(name, 120).text || 'File';
}

export function attachmentImageUrl(raw: string) {
  const match = imageName.exec(raw);
  return match ? { id: match[1], thumbnail: Boolean(match[2]), extension: match[3] } : undefined;
}

function startsWith(bytes: Buffer, signature: Buffer) {
  return bytes.subarray(0, signature.length).equals(signature);
}

export function uploadImageDimensions(bytes: Buffer) {
  if (startsWith(bytes, png) && bytes.length >= 24 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (!startsWith(bytes, jpeg)) return undefined;
  let offset = 2;
  while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
    while (offset + 1 < bytes.length && bytes[offset + 1] === 0xff) offset++;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9 || offset + 4 > bytes.length) break;
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  return undefined;
}

export function inputKind(name: string, bytes: Buffer, image: boolean): Attachment['kind'] {
  if (image) {
    if (startsWith(bytes, png) || startsWith(bytes, jpeg)) return 'image';
  } else {
    if (startsWith(bytes, Buffer.from('%PDF-'))) return 'pdf';
    if (fileExtension(name) === 'docx' && startsWith(bytes, ole)) {
      throw new Error(name + ' is password-protected. Save a copy without a password and try again.');
    }
    if (startsWith(bytes, zipLocalSignature)) {
      validateSize(name, 'docx', bytes.length);
      try {
        if (hasDocxDocument(bytes)) return 'docx';
      } catch { /* A broken archive named .docx is reported as damaged below. */ }
      throw new Error(fileExtension(name) === 'docx' ? damagedFile(name) : unreadableFile(name));
    }
    if (name === pastedName || textTypes.has(fileExtension(name))) return 'text';
  }
  throw new Error(unreadableFile(name));
}

export function validateSize(name: string, kind: Attachment['kind'], bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(unreadableFile(name));
  if (bytes > uploadSizeMB[kind] * megabyte) throw new Error(uploadTooLarge(name, kind));
}

class EmptyPdf extends Error {}

export async function extractPdf(bytes: Buffer) {
  // Large, and only a PDF needs it, so it stays out of every start.
  const [{ getDocumentProxy }, { CharacterMaps }] = await Promise.all([import('unpdf'), import('./pdf-maps')]);
  const pdf = await getDocumentProxy(Uint8Array.from(bytes), {
    useSystemFonts: true, disableFontFace: true, useWorkerFetch: false,
    isOffscreenCanvasSupported: false, isImageDecoderSupported: false, useWasm: false,
    cMapUrl: 'maps/', BinaryDataFactory: CharacterMaps,
  });
  let text = '';
  let pages = 0;
  let truncated = false;
  try {
    const maxPages = Math.min(pdf.numPages, 300);
    for (let number = 1; number <= maxPages && text.length < 150_000; number++) {
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        const value = items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
        const limited = limitText(text + (text && value ? '\n\n' : '') + value, 150_000);
        text = limited.text;
        truncated ||= limited.truncated;
        pages++;
      } finally {
        page.cleanup();
      }
    }
    if (!text.trim()) throw new EmptyPdf();
    return { text, pages, truncated: truncated || pages < pdf.numPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

function extensionFor(attachment: Attachment) {
  if (attachment.kind === 'image') return attachment.mime === 'image/png' ? 'png' : 'jpg';
  if (attachment.kind === 'pdf' || attachment.kind === 'docx') return attachment.kind;
  const suffix = fileExtension(attachment.name);
  return textTypes.has(suffix) ? suffix : 'txt';
}

async function verifyFolder(path: string) {
  const item = await lstat(path);
  if (!item.isDirectory() || item.isSymbolicLink()) throw new Error('Pagoda could not open its attachments.');
  const parent = await realpath(resolve(path, '..'));
  if (join(parent, path.split(/[\\/]/).at(-1) ?? '') !== await realpath(path)) {
    throw new Error('Pagoda could not open its attachments.');
  }
}

export async function cleanTemporaryUploads(directory = tmpdir(), now = Date.now()) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !temporaryName.test(entry.name)) continue;
    const candidate = join(directory, entry.name);
    try {
      await verifyFolder(candidate);
      const item = await lstat(candidate);
      if (now - item.mtimeMs > 86_400_000) await rm(candidate, { force: true, recursive: true });
    } catch { /* A removed or inaccessible folder stays untouched. */ }
  }
}

type Dimensions = { width: number; height: number; thumbnail: Uint8Array };
type Entry = { file: Attachment; draft: boolean; temporary: boolean };

export class AttachmentStore {
  readonly #permanent: string;
  readonly #inspect: (image: Buffer) => Dimensions;
  readonly #items = new Map<string, Entry>();
  #temporary: Promise<string> | undefined;
  readonly #inFlight = { files: 0, photos: 0, photoBytes: 0 };

  constructor(userData: string, inspect: (image: Buffer) => Dimensions, private readonly temporaryRoot = tmpdir()) {
    this.#permanent = join(userData, 'attachments');
    this.#inspect = inspect;
  }

  register(attachments: readonly Attachment[]) {
    for (const file of attachments) {
      if (/^[a-f0-9]{32}$/.test(file.id)) this.#items.set(file.id, { file, draft: false, temporary: false });
    }
  }

  async #directory(temporary: boolean) {
    if (temporary) return this.#temporary ??= mkdir(this.temporaryRoot, { recursive: true })
      .then(() => mkdtemp(join(this.temporaryRoot, 'orbit-temp-')));
    await mkdir(this.#permanent, { recursive: true });
    await verifyFolder(this.#permanent);
    return this.#permanent;
  }

  async #read(temporary: boolean, name: string, checksum?: string) {
    const directory = await this.#directory(temporary);
    await verifyFolder(directory);
    const target = join(directory, name);
    try {
      const info = await lstat(target);
      const limit = name.endsWith('.txt') ? 600_000 : uploadSizeMB.image * megabyte;
      if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw new Error('Pagoda could not read the attachment.');
      const data = await readFile(target);
      if (checksum && createHash('sha256').update(data).digest('hex') !== checksum) {
        throw new Error('The attachment changed.');
      }
      return data;
    } catch (error) {
      throw new Error(fileErrorMessage(error, 'this attachment') ?? 'Pagoda could not read the attachment.');
    }
  }

  async add(value: unknown, input: unknown, image: boolean, temporary = false, draft = true, longest = 2048): Promise<Attachment> {
    const name = displayName(value);
    if (!(input instanceof Uint8Array)) throw new Error(unreadableFile(name));
    const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const kind = inputKind(name, bytes, image);
    validateSize(name, kind, bytes.length);
    const id = randomBytes(16).toString('hex');
    const file: Attachment = { id, name, kind, size: bytes.length, mime: 'text/plain' };
    const names: string[] = [];
    let folder: string | undefined;
    const counter = image ? 'photos' : 'files';
    if (draft) {
      let count = this.#inFlight[counter];
      let total = this.#inFlight.photoBytes;
      for (const item of this.#items.values()) {
        if (!item.draft || (item.file.kind === 'image') !== image) continue;
        count++;
        if (image) total += item.file.size;
      }
      if (count >= (image ? maxDraftPhotos : maxDraftUploads)) throw new Error(image ? 'Choose up to ' + maxDraftPhotos + ' photos to prepare.' : countProblem);
      if (image && total + bytes.length > draftPhotoBudget) {
        throw new Error('This selection is too large to prepare. Remove some photos and try again.');
      }
      this.#inFlight[counter]++;
      if (image) this.#inFlight.photoBytes += bytes.length;
    }
    try {
      folder = await this.#directory(temporary);
      const store = async (suffix: string, contents: Uint8Array | string) => {
        const target = join(folder!, id + '.' + suffix);
        const handle = await open(target, 'wx');
        // Once the exclusive create succeeds this file is ours, even if its write is partial.
        names.push(target);
        try { await handle.writeFile(contents); } finally { await handle.close(); }
      };
      if (kind === 'image') {
        const result = this.#inspect(bytes);
        if (!result.width || !result.height || Math.max(result.width, result.height) > longest) throw new Error(unreadableFile(name));
        file.mime = startsWith(bytes, png) ? 'image/png' : 'image/jpeg';
        file.checksum = createHash('sha256').update(bytes).digest('hex');
        file.width = result.width;
        file.height = result.height;
        await store(extensionFor(file), bytes);
        await store('thumb.jpg', result.thumbnail);
      } else {
        const result: { text: string; truncated: boolean; pages?: number } = kind === 'pdf'
          ? await extractPdf(bytes) : kind === 'docx' ? docxText(bytes) : limitText(decodeTextFile(bytes), 100_000);
        file.mime = kind === 'pdf' ? 'application/pdf' : kind === 'docx' ? wordMime : 'text/plain';
        file.checksum = createHash('sha256').update(result.text).digest('hex');
        file.chars = result.text.length;
        file.truncated = result.truncated;
        file.pages = result.pages;
        const extension = extensionFor(file);
        if (extension !== 'txt') await store(extension, bytes);
        await store('txt', result.text);
      }
      this.#items.set(id, { file, draft, temporary });
      return file;
    } catch (error) {
      await Promise.allSettled(names.map(path => rm(path, { force: true })));
      if (error instanceof EmptyPdf) throw new Error(name + ' has no text Pagoda can read. It may be a scan.');
      if (error instanceof EmptyDocx) throw new Error(name + ' has no text Pagoda can read.');
      const disk = fileErrorMessage(error, "Pagoda’s attachments folder");
      if (disk) throw new Error(disk);
      throw new Error(kind === 'pdf' || kind === 'docx' ? damagedFile(name) : unreadableFile(name));
    } finally {
      if (draft) {
        this.#inFlight[counter]--;
        if (image) this.#inFlight.photoBytes -= bytes.length;
      }
    }
  }

  drafts(values: unknown, temporary = false) {
    if (values === undefined) return [];
    if (!Array.isArray(values) || values.length > maxDraftUploads || new Set(values).size !== values.length) {
      throw new Error(countProblem);
    }
    return values.map(value => {
      const item = typeof value === 'string' ? this.#items.get(value) : undefined;
      if (!item?.draft || item.temporary !== temporary) throw new Error('Add the file again before sending.');
      return item.file;
    });
  }

  commit(files: readonly Attachment[]) {
    for (const file of files) {
      const entry = this.#items.get(file.id);
      if (entry) entry.draft = false;
    }
  }

  async text(id: string) {
    const item = this.#items.get(id);
    if (!item || item.file.kind === 'image') throw new Error('Pagoda could not read the attachment.');
    return (await this.#read(item.temporary, id + '.txt', item.file.checksum)).toString('utf8');
  }

  async image(id: string, thumbnail = false, extension?: string) {
    const item = this.#items.get(id);
    if (!item || item.file.kind !== 'image') throw new Error('Image not found.');
    const suffix = thumbnail ? 'thumb.jpg' : extensionFor(item.file);
    if (extension && (thumbnail ? 'jpg' : suffix) !== extension) throw new Error('Image not found.');
    return { file: item.file, data: await this.#read(item.temporary, id + '.' + suffix, thumbnail ? undefined : item.file.checksum) };
  }

  async remove(id: string, draftOnly = false) {
    const item = this.#items.get(id);
    if (!item || (draftOnly && !item.draft)) return;
    const directory = await this.#directory(item.temporary);
    const names = new Set([extensionFor(item.file), item.file.kind === 'image' ? 'thumb.jpg' : 'txt']);
    await Promise.all([...names].map(suffix => rm(join(directory, id + '.' + suffix), { force: true })));
    this.#items.delete(id);
  }

  async removeChat(attachments: readonly Attachment[]) {
    for (const id of new Set(attachments.map(file => file.id))) await this.remove(id);
  }

  async closeTemporary() {
    const folder = await this.#temporary;
    if (!folder) return;
    await verifyFolder(folder);
    await rm(folder, { force: true, recursive: true });
    this.#temporary = undefined;
    for (const [id, item] of this.#items) if (item.temporary) this.#items.delete(id);
  }

  async close() {
    await Promise.allSettled([...this.#items].filter(([, item]) => item.draft && !item.temporary)
      .map(([id]) => this.remove(id, true)));
    await this.closeTemporary();
  }
}
