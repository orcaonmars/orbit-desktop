import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, isAbsolute, relative } from 'node:path';
import { historyImportBytes, partTooLarge, readHistoryExport } from './history-import';
import { hasZipEntry, readZipEntry, ZipEntryTooLarge } from './zip';

const choose = 'Choose the zip you downloaded from ChatGPT or Claude, or its conversations.json.';
const unreadable = 'Pagoda couldn’t read that file. Extract the export and choose the conversation file again.';
const zipBytes = 256_000_000;
const zipEntries = 65_000;

/** Only the conversation files by their exact names. Nothing is unpacked to disk, and no other entry is opened. */
function* zipped(bytes: Uint8Array) {
  const names = ['conversations.json', ...Array.from({ length: 100 }, (_, i) => 'conversations-' + String(i).padStart(3, '0') + '.json')]
    .filter(name => hasZipEntry(bytes, name, zipEntries));
  if (!names.length) throw new Error();
  for (const name of names) {
    try { yield readZipEntry(bytes, name, { maxEntries: zipEntries, maxOutputLength: historyImportBytes }); }
    catch (error) { throw error instanceof ZipEntryTooLarge ? new Error(partTooLarge) : error; }
  }
}

/** The source comes only from the native picker. No adjacent files or URL reads. */
export async function readPickedHistory(source: string, ids: string[]) {
  if (!isAbsolute(source) || /^[\\/]{2}/.test(source) || !/^conversations(?:[._ -]?\d+| ?\(\d+\))?\.json$|\.zip$/i.test(basename(source))) {
    throw new Error(choose);
  }
  const zip = /\.zip$/i.test(source);
  const bytes = await readFileBytes(source, zip ? zipBytes : historyImportBytes).catch(() => undefined);
  if (!bytes) throw new Error(unreadable);
  if (bytes === 'large' && zip) throw new Error('This zip is over 256 MB. Extract it and choose conversations.json.');
  if (bytes === 'large') throw new Error('Choose a conversation file no larger than 128 MB. Pagoda on Android can import exports up to 512 MB.');
  return readHistoryExport(zip ? zipped(bytes) : bytes, ids);
}

async function readFileBytes(source: string, most: number) {
  const before = await lstat(source, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || relative(source, await realpath(source))) return;
  if (before.size > BigInt(most)) return 'large' as const;
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const same = async () => {
      const stat = await handle.stat({ bigint: true });
      return stat.isFile() && before.ino === stat.ino && before.dev === stat.dev && before.size === stat.size &&
        before.mtimeNs === stat.mtimeNs && before.ctimeNs === stat.ctimeNs && stat.nlink === 1n;
    };
    if (!await same()) return;
    const bytes = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < bytes.length;) {
      const part = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!part.bytesRead) return;
      offset += part.bytesRead;
    }
    if (await same()) return bytes;
  } finally { await handle.close(); }
}
