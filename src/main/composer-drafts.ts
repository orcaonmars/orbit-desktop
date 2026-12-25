import { DraftCache, draftSlot } from '../draft-cache';
import type { AppData } from '../shared';

const validText = (value: unknown): value is string => typeof value === 'string' && value.length <= 64_000;

/** One writer for both windows. Never put unsent text in a thread, backup or model request. */
export class ComposerDrafts {
  private readonly chats = new DraftCache();
  private quick = '';
  private timer?: ReturnType<typeof setTimeout>;
  private dirty = false;
  private pending = Promise.resolve();

  constructor(private readonly profile: AppData, private readonly write: (snapshot: string) => Promise<void>,
    private readonly failed: (error: unknown) => void) {}

  private allowed(slot: unknown): slot is string {
    return typeof slot === 'string' && (slot === draftSlot()
      || this.profile.threads.some(t => !t.temporary && slot === draftSlot(t.id))
      || Boolean(this.profile.projects?.some(p => slot === draftSlot(undefined, p.id))));
  }

  restore(value: unknown) {
    if (!value || typeof value !== 'object') return;
    if ('quick' in value && validText(value.quick)) this.quick = value.quick;
    if ('chats' in value && Array.isArray(value.chats)) {
      for (const pair of value.chats) {
        if (Array.isArray(pair) && this.allowed(pair[0]) && validText(pair[1])) this.chats.save(pair[0], pair[1]);
      }
    }
  }

  get chatDrafts() { return this.chats.entries(); }
  get quickDraft() { return this.quick; }

  setChat(slot: unknown, text: unknown) {
    if (!this.allowed(slot) || !validText(text) || this.chats.read(slot) === text) return;
    this.chats.save(slot, text);
    this.schedule(!text);
  }

  discard(slot: string) {
    if (!this.chats.read(slot)) return;
    this.chats.discard(slot);
    this.schedule(true);
  }

  setQuick(text: unknown) {
    if (!validText(text) || this.quick === text) return;
    this.quick = text;
    this.schedule(!text);
  }

  private schedule(immediate: boolean) {
    this.dirty = true;
    clearTimeout(this.timer);
    if (immediate) void this.flush();
    else this.timer = setTimeout(() => void this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    if (this.dirty) {
      this.dirty = false;
      this.pending = this.write(JSON.stringify({ chats: this.chatDrafts, quick: this.quick }));
      void this.pending.catch(error => { this.dirty = true; this.failed(error); });
    }
    return this.pending;
  }
}
