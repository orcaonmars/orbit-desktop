/** Local, owner-edited copies of assistant artifacts, scoped to a chat. */
export const MAX_ARTIFACTS_PER_CHAT = 12;
export const MAX_ARTIFACT_SOURCE_CHARS = 1_000_000;
export const MAX_ARTIFACT_TOTAL_CHARS = 3_000_000;

export function artifactEdits(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const entries = Object.entries(input);
  if (entries.length > MAX_ARTIFACTS_PER_CHAT) return undefined;
  if (entries.some(([key, source]) => !safeArtifactKey(key) ||
    typeof source !== 'string' || source.length > MAX_ARTIFACT_SOURCE_CHARS)) return undefined;
  if (entries.reduce((count, [, value]) => count + (value as string).length, 0) > MAX_ARTIFACT_TOTAL_CHARS) return undefined;
  return Object.fromEntries(entries);
}

export function safeArtifactKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && key.length <= 256 &&
    !/[\u0000-\u001f]/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key);
}

export function updateArtifactEdits(current: unknown, key: unknown, source: unknown): Record<string, string> {
  if (!safeArtifactKey(key) || typeof source !== 'string' || source.length > MAX_ARTIFACT_SOURCE_CHARS) {
    throw new Error('This artifact is too large to keep in Pagoda.');
  }
  const entries = artifactEdits(current) ?? {};
  if (!Object.hasOwn(entries, key) && Object.keys(entries).length >= MAX_ARTIFACTS_PER_CHAT) {
    throw new Error('This chat already has the maximum number of edited artifacts.');
  }
  const next = { ...entries, [key]: source };
  if (Object.values(next).reduce((count, text) => count + text.length, 0) > MAX_ARTIFACT_TOTAL_CHARS) {
    throw new Error('This chat has reached the artifact size limit.');
  }
  return next;
}
