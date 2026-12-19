/** The standalone composer and each project have a slot before a chat exists. */
export function draftSlot(threadId?: string, projectId?: string): string {
  return threadId ? 'thread:' + threadId : projectId ? 'project:' + projectId : 'new-chat';
}

export class DraftCache {
  private readonly contents = new Map<string, string>();
  private readonly limit = 32;

  constructor(private readonly changed?: (slot: string, text: string) => void, initial: [string, string][] = []) {
    for (const [slot, text] of initial) this.contents.set(slot, text);
  }

  get hasDrafts() { return this.contents.size > 0; }
  entries() { return [...this.contents]; }

  read(slot: string): string { return this.contents.get(slot) ?? ''; }

  save(slot: string, text: string): void {
    if (!text) return this.discard(slot);
    const value = text.slice(0, 64000);
    if (this.read(slot) === value) return;
    this.contents.delete(slot);
    this.contents.set(slot, value);
    if (this.contents.size > this.limit) this.contents.delete(this.contents.keys().next().value!);
    this.changed?.(slot, value);
  }

  discard(slot: string): void {
    if (this.contents.delete(slot)) this.changed?.(slot, '');
  }
}
