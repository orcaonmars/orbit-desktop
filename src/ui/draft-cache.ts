/** Unsaved drafts stay in renderer memory. Temporary chats never enter this cache. */
export function draftSlot(threadId?: string, projectId?: string): string {
  return threadId ? 'thread:' + threadId : projectId ? 'project:' + projectId : 'new-chat';
}

export class DraftCache {
  private readonly contents = new Map<string, string>();
  private readonly limit = 32;

  read(slot: string): string { return this.contents.get(slot) ?? ''; }

  save(slot: string, text: string): void {
    this.contents.delete(slot);
    if (!text) return;
    this.contents.set(slot, text.slice(0, 64000));
    if (this.contents.size > this.limit) this.contents.delete(this.contents.keys().next().value!);
  }

  discard(slot: string): void { this.contents.delete(slot); }
}
