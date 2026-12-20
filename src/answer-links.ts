/**
 * The address an answer's link really goes to, or undefined unless it is a plain https link. Returned in the
 * parsed form (punycode host, encoded path) so the confirmation shows exactly what the browser will open.
 */
export function answerLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return undefined; }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return undefined;
  return url.href;
}
