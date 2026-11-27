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
