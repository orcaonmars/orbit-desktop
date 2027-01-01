import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeTextFile } from '../src/main/attachment-text';
import { AttachmentStore, extractPdf } from '../src/main/attachments';

const hex = (text: string) => Buffer.from(text, 'hex');
const gbk = hex('d0d5c3fb2cb3c7cad02cb1b8d7a20d0ad5c5ceb02cc9cfbaa32cd6dcd2bbc9cfcee7b5bda3acc7ebb4f8c9cfbacfcdaca1a30d0ac0eec4c82cb1b1bea92cd2d1beadb8b6bfee0d0a');

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'orbit-chinese-')); });
afterEach(() => rm(directory, { recursive: true, force: true }));

describe('text files saved by Chinese programs', () => {
  it('reads GBK', async () => {
    expect(decodeTextFile(gbk)).toBe('姓名,城市,备注\r\n张伟,上海,周一上午到，请带上合同。\r\n李娜,北京,已经付款\r\n');
    const store = new AttachmentStore(directory, () => { throw new Error('No image here.'); }, directory);
    const file = await store.add('客户.csv', gbk, false);
    expect(await store.text(file.id)).toContain('张伟,上海');
  });

  it('keeps reading UTF-8 as before', () => {
    expect(decodeTextFile(Buffer.from('café, 上海'))).toBe('café, 上海');
  });

  it.each([
    ['Korean', 'c0ccb8a72cb5b5bdc32cb8deb8f00d0ab1e8b9cebcf62cbcadbfef2cbff9bfe4c0cf20bfc0c0fcbfa120b5b5c2f8c7d5b4cfb4d92e20b0e8bee0bcadb8a620b0a1c1aebfc0bcbcbfe42e0d0a'],
    ['Japanese', '96bc914f814193738e7381418381838281428c8e976a93fa82cc8cdf914f928682c9939e928582b582dc82b781428c5f96f18f9182f08e9d82c182c482ab82c482ad82be82b382a28142'],
    ['Japanese in EUC', 'ccbec1b0a1a2c5d4bbd4a1a2a5e1a5e2a1a3b7eecdcbc6fca4ceb8e1c1b0c3e6a4cbc5fec3e5a4b7a4dea4b9a1a3b7c0ccf3bdf1a4f2bbfda4c3a4c6a4ada4c6a4afa4c0a4b5a4a4a1a3'],
    ['French', '5072e96e6f6d3b56696c6c653bc974e90d0a52656ee93b4f726ce9616e733b64e96ae020706179e92c20e02063f474e9'],
    ['Russian', 'c8ecff2c20e3eef0eee42c20eff0e8ece5f7e0ede8e52e20cff0e8e5e4e5f220e220efeeede5e4e5ebfcede8ea20f3f2f0eeec2e'],
    ['a program', '4d5a90000300000004000000ffff0000b800000000000000'],
  ])('does not turn %s bytes into wrong Chinese', (_name, bytes) => {
    expect(() => decodeTextFile(hex(bytes))).toThrow();
  });
});

/** One line of text in a font that the PDF names but does not include, as Chinese, Japanese and Korean programs write them. */
function pdf(encoding: string, ordering: string, text: string) {
  const stream = `BT /F1 20 Tf 20 200 Td <${text}> Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Type /Font /Subtype /Type0 /BaseFont /Sample /Encoding /${encoding} /DescendantFonts [6 0 R] >>`,
    `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Sample /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 2 >> /FontDescriptor 7 0 R /DW 1000 >>`,
    '<< /Type /FontDescriptor /FontName /Sample /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>'];
  let file = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(at).padStart(10, '0') + ' 00000 n \n';
  });
  return Buffer.from(file + `xref\n0 8\n0000000000 65535 f \n${places.join('')}trailer << /Size 8 /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF`, 'latin1');
}

it.each([
  ['GBK-EUC-H', 'GB1', 'C4E3BAC3', '你好'],
  ['GB-EUC-H', 'GB1', 'C4E3BAC3', '你好'],
  ['UniGB-UCS2-H', 'GB1', '4F60597D', '你好'],
  ['ETen-B5-H', 'CNS1', 'A741A66E', '你好'],
  ['90ms-RKSJ-H', 'Japan1', '93FA967B', '日本'],
  ['KSCms-UHC-H', 'Korea1', 'C7D1B1B9', '한국'],
])('reads a PDF with the encoding %s', async (encoding, ordering, bytes, text) => {
  expect((await extractPdf(pdf(encoding, ordering, bytes))).text).toBe(text);
});
