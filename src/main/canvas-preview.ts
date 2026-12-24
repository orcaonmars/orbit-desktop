import { randomBytes } from 'node:crypto';
import type { PreviewPage } from './diagram-page';

export const previewCsp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const previewUrl = /^orbit-preview:\/\/([a-f0-9]{32})\/$/;

export function previewId(url: string): string | undefined {
  return previewUrl.exec(url)?.[1];
}

export class CanvasPreviews {
  #entries = new Map<string, PreviewPage>();

  add(body: string, csp = previewCsp) {
    const id = randomBytes(16).toString('hex');
    this.#entries.set(id, { body, csp });
    return id;
  }

  has(url: string) {
    const id = previewId(url);
    return id !== undefined && this.#entries.has(id);
  }

  handle(url: string, method = 'GET') {
    const id = previewId(url);
    const page = id ? this.#entries.get(id) : undefined;
    if (!page || method !== 'GET') return new Response(null, { status: 404 });
    return new Response(page.body, { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': page.csp,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      // A page could otherwise have names looked up, which its policy doesn't stop.
      'X-DNS-Prefetch-Control': 'off',
    } });
  }

  delete(id: string) { this.#entries.delete(id); }
  clear() { this.#entries.clear(); }
}
