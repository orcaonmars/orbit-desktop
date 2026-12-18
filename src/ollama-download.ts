/** Return the platform-specific Ollama download URL, falling back to the generic page. */
export function ollamaDownloadUrl(platform?: string): string {
  const source = platform !== undefined
    ? platform
    : typeof process !== 'undefined' && typeof process.platform === 'string'
      ? process.platform
      : typeof navigator !== 'undefined'
        ? (navigator.platform || navigator.userAgent || '')
        : '';
  const normalized = source.toLowerCase();
  if (/^win|windows/.test(normalized)) return 'https://ollama.com/download/windows';
  if (/darwin|mac/.test(normalized)) return 'https://ollama.com/download/mac';
  if (/linux|x11/.test(normalized)) return 'https://ollama.com/download/linux';
  return 'https://ollama.com/download';
}
