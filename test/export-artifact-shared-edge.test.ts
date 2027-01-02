import { describe, expect, it } from 'vitest';
import type { Message, Thread } from '../src/shared';
import {
  fileExtension, imageExtensions, numberedPlan, presets, requiresProviderKey, textExtensions, unreadableFile,
  uploadAccept, uploadSizeMB, uploadTooLarge,
} from '../src/shared';
import type { ProviderKind } from '../src/shared';
import { chatFileName, chatJson, chatMarkdown } from '../src/chat-export';
import {
  MAX_ARTIFACTS_PER_CHAT, MAX_ARTIFACT_SOURCE_CHARS, MAX_ARTIFACT_TOTAL_CHARS, artifactEdits, safeArtifactKey, updateArtifactEdits,
} from '../src/artifact-edits';
import { fleetLimits } from '../src/fleet-types';

const thread = (messages: Message[], extra: Partial<Thread> = {}): Thread =>
  ({ id: 't', title: 'Plan\r\nnotes', mode: 'chat', updated: 7, messages, ...extra } as Thread);

describe('chat export edge cases', () => {
  const messages = [
    { id: '1', role: 'user', text: 'Hi', attachments: [{ name: 'a.png', kind: 'image', size: 3, mime: 'image/png', path: 'secret-path' }] },
    { id: '2', role: 'tool', text: 'listed files' },
    { id: '3', role: 'assistant', text: '', thinking: 'hidden' },
  ] as unknown as Message[];

  it('writes Markdown with one-line titles, file lists and role names', () => {
    const markdown = chatMarkdown(thread(messages));
    expect(markdown.startsWith('# Plan notes\n\n## You\n\nFiles:\n- a.png\n\nHi')).toBe(true);
    expect(markdown).toContain('## Workspace\n\nlisted files');
    expect(markdown.endsWith('## Pagoda\n')).toBe(true);
    expect(markdown).not.toContain('hidden');
  });

  it('exports JSON without tool turns, thinking or attachment paths', () => {
    const data = JSON.parse(chatJson(thread(messages)));
    expect(data).toMatchObject({ format: 'orbit-chat-export', version: 1, updated: 7 });
    expect(data.messages).toHaveLength(2);
    expect(data.messages[0].attachments).toEqual([{ name: 'a.png', kind: 'image', size: 3, mime: 'image/png' }]);
    expect(data.messages[1]).toEqual({ role: 'assistant', text: '' });
    expect(JSON.stringify(data)).not.toMatch(/secret-path|hidden/);
  });

  it('refuses to export a temporary chat', () => {
    expect(() => chatJson(thread([], { temporary: true }))).toThrow(/Temporary/);
  });

  it('makes safe file names', () => {
    expect(chatFileName('a/b:c*d?')).toBe('a b c d.md');
    expect(chatFileName('  trailing dots... ')).toBe('trailing dots.md');
    expect(chatFileName('CON')).toBe('orbit-chat.md');
    expect(chatFileName('lpt1.txt')).toBe('orbit-chat.md');
    expect(chatFileName('console')).toBe('console.md');
    expect(chatFileName('\u0007\u0000')).toBe('orbit-chat.md');
    expect(chatFileName('x'.repeat(200))).toBe('x'.repeat(92) + '.md');
  });
});

describe('artifact edits edge cases', () => {
  it('rejects arrays, prototype keys, control characters and long keys', () => {
    expect(artifactEdits([])).toBeUndefined();
    expect(artifactEdits(null)).toBeUndefined();
    expect(safeArtifactKey('__proto__')).toBe(false);
    expect(safeArtifactKey('a\nb')).toBe(false);
    expect(safeArtifactKey('k'.repeat(257))).toBe(false);
    expect(safeArtifactKey('k'.repeat(256))).toBe(true);
    expect(safeArtifactKey('')).toBe(false);
    expect(artifactEdits({ ok: 'a', bad: 3 })).toBeUndefined();
  });

  it('enforces the per-chat count and total size', () => {
    const full = Object.fromEntries(Array.from({ length: MAX_ARTIFACTS_PER_CHAT }, (_, i) => ['k' + i, 'x']));
    expect(artifactEdits(full)).toEqual(full);
    expect(artifactEdits({ ...full, extra: 'x' })).toBeUndefined();
    expect(() => updateArtifactEdits(full, 'extra', 'x')).toThrow(/maximum number/);
    expect(updateArtifactEdits(full, 'k0', 'changed').k0).toBe('changed');
    const big = 'x'.repeat(MAX_ARTIFACT_SOURCE_CHARS);
    const three = { a: big, b: big, c: big };
    expect(artifactEdits(three)).toEqual(three);
    expect(() => updateArtifactEdits(three, 'd', 'x')).toThrow(/size limit/);
    expect(artifactEdits({ ...three, d: 'x' })).toBeUndefined();
    expect(MAX_ARTIFACT_TOTAL_CHARS).toBe(3 * MAX_ARTIFACT_SOURCE_CHARS);
  });

  it('starts fresh from invalid stored edits and refuses bad input', () => {
    expect(updateArtifactEdits('junk', 'a', 'b')).toEqual({ a: 'b' });
    expect(() => updateArtifactEdits({}, 'constructor', 'b')).toThrow(/too large/);
    expect(() => updateArtifactEdits({}, 'a', 5)).toThrow(/too large/);
    expect(() => updateArtifactEdits({}, 'a', 'x'.repeat(MAX_ARTIFACT_SOURCE_CHARS + 1))).toThrow(/too large/);
  });

  it('does not change the stored object', () => {
    const current = { a: '1' };
    updateArtifactEdits(current, 'b', '2');
    expect(current).toEqual({ a: '1' });
  });
});

describe('shared helpers', () => {
  it('requires a key only for hosted providers', () => {
    const kinds = Object.keys(presets) as ProviderKind[];
    expect(kinds.filter(requiresProviderKey).sort()).toEqual(['anthropic', 'deepseek', 'google', 'groq', 'mistral', 'openai', 'openrouter', 'xai']);
    for (const kind of kinds) {
      const { url } = presets[kind];
      if (kind === 'custom') expect(url).toBe('');
      else if (kind === 'codex') expect(url).toBe('https://chatgpt.com');
      else if (requiresProviderKey(kind)) expect(url.startsWith('https://')).toBe(true);
      else expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    }
  });

  it('reads file extensions in lower case and ignores names without one', () => {
    expect(fileExtension('Photo.JPG')).toBe('jpg');
    expect(fileExtension('archive.tar.gz')).toBe('gz');
    expect(fileExtension('README')).toBe('');
    expect(fileExtension('trailing.')).toBe('');
    expect(fileExtension('.env')).toBe('env');
  });

  it('accepts every listed extension once', () => {
    const accepted = uploadAccept.split(',');
    expect(new Set(accepted).size).toBe(accepted.length);
    for (const extension of [...imageExtensions, ...textExtensions, 'pdf', 'docx']) expect(accepted).toContain('.' + extension);
  });

  it('explains unreadable and oversized files', () => {
    expect(unreadableFile('x.bin')).toMatch(/^Pagoda can’t read x\.bin\./);
    expect(uploadTooLarge('scan.pdf', 'pdf')).toBe('scan.pdf is too big. The limit for PDFs is ' + uploadSizeMB.pdf + ' MB.');
    expect(uploadTooLarge('a.txt', 'text')).toContain('text files');
  });

  it('spots a numbered plan only when a line starts with step one', () => {
    expect(numberedPlan('Plan:\n1. Read\n2. Write')).toBe(true);
    expect(numberedPlan('  1) go')).toBe(true);
    expect(numberedPlan('Step 1. go')).toBe(false);
    expect(numberedPlan('2. second')).toBe(false);
    expect(numberedPlan('1.')).toBe(false);
  });

  it('keeps fleet defaults inside their limits', () => {
    expect(fleetLimits.minConcurrency).toBeLessThanOrEqual(fleetLimits.defaultConcurrency);
    expect(fleetLimits.defaultConcurrency).toBeLessThanOrEqual(fleetLimits.maxConcurrency);
    expect(fleetLimits.defaultTurns).toBeLessThanOrEqual(fleetLimits.maxTurns);
    expect(fleetLimits.maxTitleLength).toBeLessThan(fleetLimits.maxGoalLength);
  });
});
