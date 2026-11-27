import { decodeText, limitText } from './attachment-text';
import { hasZipEntry, readZipEntry } from './zip';

const entryName = 'word/document.xml';
const limits = { maxEntries: 5_000, maxOutputLength: 40 * 1024 * 1024 };
const entities: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export class EmptyDocx extends Error {}

export function hasDocxDocument(bytes: Uint8Array) {
  return hasZipEntry(bytes, entryName, limits.maxEntries);
}

function decodeEntities(value: string) {
  return value.replace(/&(#(?:x[^;]*|[^;]*)|[a-z][\w.-]*);/gi, (whole, token: string) => {
    if (!token.startsWith('#')) return Object.hasOwn(entities, token) ? entities[token] : whole;
    const hex = token[1]?.toLowerCase() === 'x';
    const digits = token.slice(hex ? 2 : 1);
    const code = (hex ? /^[0-9a-f]+$/i : /^\d+$/).test(digits) ? parseInt(digits, hex ? 16 : 10) : 0;
    const valid = code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff)
      || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x1_0000 && code <= 0x10_ffff);
    return valid ? String.fromCodePoint(code) : '\ufffd';
  });
}

export function docxText(bytes: Uint8Array) {
  const xml = decodeText(readZipEntry(bytes, entryName, limits));
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Word document contains a document type.');
  const output: string[] = [];
  const tags: string[] = [];
  let textDepth = 0;
  let skippedDepth = 0;
  const ignored = (name: string) => name === 'w:delText' || name === 'w:instrText';
  const newline = () => {
    if (output.at(-1) === '\t') output.pop();
    output.push('\n');
  };

  // Match complete tags including quoted attributes, plus text and XML sections that contain angle brackets.
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[\w:.-]+(?:[^<>\"']|"[^"]*"|'[^']*')*>|[^<]+/gy;
  let position = 0;
  for (let part = token.exec(xml); part; part = token.exec(xml)) {
    position = token.lastIndex;
    const value = part[0];
    if (!value.startsWith('<')) {
      if (textDepth && !skippedDepth) output.push(decodeEntities(value));
      continue;
    }
    if (value.startsWith('<![CDATA[')) {
      if (textDepth && !skippedDepth) output.push(value.slice(9, -3));
      continue;
    }
    const tag = /^<(\/?)([\w:.-]+)/.exec(value);
    if (!tag) continue;
    const [, closing, name] = tag;
    if (closing) {
      if (tags.pop() !== name) throw new Error('Invalid Word document.');
      if (ignored(name)) skippedDepth--;
      if (name === 'w:t') textDepth--;
      if (skippedDepth) continue;
      if (name === 'w:tr') newline();
      if (name === 'w:p') output.push('\n');
      if (name === 'w:tc') output.push('\t');
    } else if (/\/\s*>$/.test(value)) {
      if (skippedDepth) continue;
      if (name === 'w:tab') output.push('\t');
      if (name === 'w:br' || name === 'w:cr' || name === 'w:p' || name === 'w:tr') output.push('\n');
      if (name === 'w:noBreakHyphen') output.push('-');
      if (name === 'w:tc') output.push('\t');
    } else {
      tags.push(name);
      if (name === 'w:t') textDepth++;
      if (ignored(name)) skippedDepth++;
    }
  }
  if (position !== xml.length || tags.length) throw new Error('Invalid Word document.');
  const text = output.join('').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  if (!text) throw new EmptyDocx();
  return limitText(text, 150_000);
}
