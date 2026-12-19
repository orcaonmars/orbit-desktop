import { describe, expect, it } from 'vitest';
import { DraftCache, draftSlot } from '../src/draft-cache';

describe('chat draft retention', () => {
  it('keeps different conversation drafts separate', () => {
    const store = new DraftCache();
    store.save(draftSlot('chat-a'), 'Message A');
    store.save(draftSlot('chat-b'), 'Message B');
    expect(store.read(draftSlot('chat-a'))).toBe('Message A');
    expect(store.read(draftSlot('chat-b'))).toBe('Message B');
    expect(store.read(draftSlot('missing'))).toBe('');
  });
  it('isolates project compose drafts from an ordinary new chat', () => {
    const store = new DraftCache();
    store.save(draftSlot(undefined, 'field-study'), 'Project-specific prompt');
    store.save(draftSlot(), 'Standalone draft');
    expect(store.read(draftSlot(undefined, 'field-study'))).toBe('Project-specific prompt');
    expect(store.read(draftSlot())).toBe('Standalone draft');
  });
  it('drops sent or deleted drafts and does not cache an empty draft', () => {
    const store = new DraftCache();
    expect(store.hasDrafts).toBe(false);
    store.save(draftSlot('a'), 'To send');
    expect(store.hasDrafts).toBe(true);
    store.discard(draftSlot('a'));
    expect(store.hasDrafts).toBe(false);
    expect(store.read(draftSlot('a'))).toBe('');
    store.save(draftSlot('a'), '');
    expect(store.read(draftSlot('a'))).toBe('');
  });
  it('bounds memory and text size for long-running sessions', () => {
    const store = new DraftCache();
    for (let i = 0; i < 33; i++) store.save(draftSlot('chat-' + i), 'draft' + i);
    expect(store.read(draftSlot('chat-0'))).toBe('');
    expect(store.read(draftSlot('chat-32'))).toBe('draft32');
    store.save(draftSlot('length'), 'x'.repeat(65000));
    expect(store.read(draftSlot('length'))).toHaveLength(64000);
  });
});
