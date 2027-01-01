export function decodeText(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

export function limitText(text: string, limit: number) {
  const part = text.slice(0, limit);
  const last = part.charCodeAt(part.length - 1);
  return { text: last >= 0xd800 && last <= 0xdbff ? part.slice(0, -1) : part, truncated: text.length > limit };
}

/**
 * A text file someone adds. Programs on Chinese Windows still save in GBK, which is almost never valid UTF-8.
 * It is only taken for GBK when what comes out is mostly everyday Chinese. Anything else stays unreadable rather than wrong.
 */
export function decodeTextFile(bytes: Uint8Array): string {
  try { return decodeText(bytes); } catch (error) {
    let text: string;
    try { text = new TextDecoder('gb18030', { fatal: true }).decode(bytes); } catch { throw error; }
    const other = text.match(/[^\x00-\x7f]/gu) ?? [];
    // B0 to D7 holds the 3,755 characters that make up almost all Chinese text. A1 and A3 hold its punctuation.
    // Korean text uses the same bytes, but only up to C8. Chinese text spreads over all of them.
    let marks = 0, early = 0, late = 0;
    for (let at = 0; at < bytes.length; at++) {
      const first = bytes[at];
      if (first < 0x80) continue;
      if (bytes[++at] < 0xa1) continue;
      if (first === 0xa1 || first === 0xa3) marks++;
      else if (first >= 0xb0 && first <= 0xc8) early++;
      else if (first >= 0xc9 && first <= 0xd7) late++;
    }
    if (/[\x00-\x08\x0e-\x1f]/.test(text) || marks + early + late < other.length * 0.8 || late < (early + late) * 0.15) throw error;
    return text;
  }
}
