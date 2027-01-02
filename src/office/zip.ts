import { zipSync } from 'fflate';

/** Stands in for jszip, as much of it as the slide library uses. fflate, which Pagoda has already, does the work. */
export default class SmallZip {
  private readonly files: Record<string, Uint8Array>;
  constructor(files?: Record<string, Uint8Array>, private readonly root = '') { this.files = files ?? {}; }
  /** Office reads no empty folders, so a folder is only the start of a name. */
  folder(name: string): SmallZip { return new SmallZip(this.files, this.root + name + '/'); }
  file(name: string, data: string | Uint8Array, options: { base64?: boolean } = {}): this {
    this.files[this.root + name] = typeof data !== 'string' ? data : options.base64 ? fromBase64(data) : new TextEncoder().encode(data);
    return this;
  }
  async generateAsync({ type }: { type: string }): Promise<Uint8Array | string> {
    const bytes = zipSync(this.files);
    return type === 'base64' ? toBase64(bytes) : bytes;
  }
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/^data:[^,]*,/, '')), letter => letter.charCodeAt(0));
}
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
