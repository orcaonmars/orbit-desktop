import { describe, expect, it } from 'vitest';
import { artifactEdits, updateArtifactEdits } from '../src/artifact-edits';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { fromLinear } from '../src/tree';

function savedChat() {
  const messages = [
    { id: 'q1', role: 'user' as const, text: 'Write a page' },
    { id: 'a1', role: 'assistant' as const, text: '```html\n<h1>Original</h1>\n```' },
  ];
  return {
    id: 'artifact-chat', title: 'Artifact', updated: 1760000000000, mode: 'chat' as const,
    ...fromLinear(messages), messages,
  };
}

describe('per-chat artifact editing and persistence', () => {
  it('keeps source bytes and preserves original messages', () => {
    const chat = savedChat();
    const source = '<h1>My edited copy</h1>\n';
    const edited = updateArtifactEdits(undefined, 'code:html:<h1>Original</h1>', source);
    const encoded = JSON.stringify({ ...defaultData(), threads: [{ ...chat, artifactEdits: edited }] });
    const restored = decodeHistory(encoded).data.threads[0];
    expect(restored.messages[1].text).toContain('Original');
    expect(restored.artifactEdits?.['code:html:<h1>Original</h1>']).toBe(source);
    expect(restored.artifactEdits).not.toBe(chat);
  });
  it('rejects malicious keys, oversize source, and excessive copies', () => {
    expect(() => updateArtifactEdits({}, '__proto__', 'payload')).toThrow();
    expect(() => updateArtifactEdits({}, 'safe', 'x'.repeat(1_000_001))).toThrow();
    const full = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['item-' + i, 'ok']));
    expect(() => updateArtifactEdits(full, 'new', 'too many')).toThrow();
    expect(artifactEdits({ good: 'copy', bad: 5 })).toBeUndefined();
  });
  it('ignores a broken optional artifact cache without losing the conversation', () => {
    const result = decodeHistory(JSON.stringify({ ...defaultData(),
      threads: [{ ...savedChat(), artifactEdits: { broken: null } }] }));
    expect(result.data.threads).toHaveLength(1);
    expect(result.data.threads[0].artifactEdits).toBeUndefined();
    expect(result.data.threads[0].messages).toHaveLength(2);
  });
});

it('restores an unsaved artifact draft within the current renderer session', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Canvas } = await import('../src/ui/canvas');
  const html = renderToStaticMarkup(createElement(Canvas, {
    versions: [{ key: 'fixture', kind: 'code', source: 'original();', language: 'javascript' }],
    selected: 0, change: () => {}, close: () => {}, copy: () => {}, save: () => {},
    resize: () => {}, storeWidth: () => {}, saveEdit: async () => true,
    unsavedSource: 'editedButNotSaved();', saveDraft: () => {},
  }));
  expect(html).toContain('Unsaved changes');
  expect(html).toContain('editedButNotSaved();');
  expect(html).toContain('Save changes');
  expect(html).toContain('Discard');
});
