const onThisPc = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i;

function parsed(text: string): URL | undefined {
  try { return new URL(text); } catch { return undefined; }
}

/**
 * The address a person meant. Adds the missing http:// (https:// for a server that isn't on this PC, which Pagoda
 * requires) and drops what belongs to one request: Ollama's own /api, /chat/completions or /models.
 * Text that isn't an address comes back as typed, so the field can say what is wrong with it.
 */
export function normalizeBaseUrl(input: string): string {
  const text = input.trim();
  if (!text) return '';
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text
    : (onThisPc.test(/^(\[[^\]]*\]|[^/:?#]*)/.exec(text)![0]) ? 'http://' : 'https://') + text;
  const url = parsed(full);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return text;
  let path = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|completions|models)$/i, '');
  // Remote services do keep their API under /api, so only a server on this PC loses it.
  if (onThisPc.test(url.hostname)) path = path.replace(/^\/api(?:\/(?:chat|generate|tags|show))?$/i, '');
  return url.origin + path;
}

/** The same address with /v1, when it names no version. Most compatible servers answer there. */
export function versionedBaseUrl(input: string): string | undefined {
  const text = normalizeBaseUrl(input), url = parsed(text);
  if (!url || !/^https?:$/.test(url.protocol) || /\/v\d+[a-z\d]*(?:\/|$)/i.test(url.pathname)) return undefined;
  return text + '/v1';
}
