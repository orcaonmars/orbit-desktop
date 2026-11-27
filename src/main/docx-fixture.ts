import { Buffer } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';
import { crc32, zipLocalSignature } from './zip';

const wordParts: Record<string, string> = {
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '</Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>',
};

export function fixtureDocx(body: string) {
  return fixtureZip({
    ...wordParts,
    'word/document.xml': '<?xml version="1.0" encoding="UTF-8"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
      + body + '</w:body></w:document>',
  });
}

export function fixtureZip(input: Record<string, string | Uint8Array>, { stored = false, descriptor = false } = {}) {
  const data: Buffer[] = [];
  const directory: Buffer[] = [];
  let position = 0;
  let directorySize = 0;
  for (const [entryName, inputBytes] of Object.entries(input)) {
    const name = Buffer.from(entryName);
    const plain = typeof inputBytes === 'string' ? Buffer.from(inputBytes) : Buffer.from(inputBytes);
    const compressed = stored ? plain : deflateRawSync(plain);
    const crc = crc32(plain);
    const flags = descriptor ? 8 : 0;
    const method = stored ? 0 : 8;
    const local = Buffer.alloc(30);
    zipLocalSignature.copy(local);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    if (!descriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(compressed.length, 18);
      local.writeUInt32LE(plain.length, 22);
    }
    local.writeUInt16LE(name.length, 26);
    data.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(plain.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(position, 42);
    directory.push(central, name);
    directorySize += central.length + name.length;
    position += local.length + name.length + compressed.length;
    if (descriptor) {
      const trailer = Buffer.alloc(16);
      trailer.writeUInt32LE(0x08074b50, 0);
      trailer.writeUInt32LE(crc, 4);
      trailer.writeUInt32LE(compressed.length, 8);
      trailer.writeUInt32LE(plain.length, 12);
      data.push(trailer);
      position += trailer.length;
    }
  }
  const footer = Buffer.alloc(22);
  const entries = directory.length / 2;
  footer.writeUInt32LE(0x06054b50, 0);
  footer.writeUInt16LE(entries, 8);
  footer.writeUInt16LE(entries, 10);
  footer.writeUInt32LE(directorySize, 12);
  footer.writeUInt32LE(position, 16);
  return Buffer.concat([...data, ...directory, footer]);
}
