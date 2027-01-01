import type { Accent, Attachment, Connection, ReadingFont, Theme, Thread } from './shared';
import { fromLinear } from './tree';
import { shortcutMessage } from './friendly-error';

export const quickKeys = ['Alt+Shift+Space', 'Ctrl+Alt+O', 'Ctrl+Shift+O'] as const;
export type QuickKey = (typeof quickKeys)[number];
/** Snip to ask: drag over part of a window and the image lands in Quick ask. */
export const snipKeys = ['Alt+Shift+S', 'Ctrl+Alt+S', 'Ctrl+Shift+Alt+S'] as const;
export type SnipKey = (typeof snipKeys)[number];
export type QuickOptions = { enabled: boolean; key: QuickKey; snip?: boolean; snipKey?: SnipKey };
export type QuickInfo = { theme: Theme; accent?: Accent; readingFont?: ReadingFont; reduceMotion?: boolean; model?: string; draft?: string };
export const quickDefault: QuickOptions = { enabled: false, key: quickKeys[0] };
export const quickConflict = shortcutMessage('taken');
export const snipConflict = (key: string) =>
  `Another app may already be using ${key}, so Snip to ask is off. Pick a different snip shortcut, or close the other app and turn it on again.`;

export function quickOptions(value: unknown): QuickOptions | undefined {
  if (!value || typeof value !== 'object' || !('enabled' in value) || !('key' in value)) return;
  if (typeof value.enabled !== 'boolean' || !quickKeys.includes(value.key as QuickKey)) return;
  const options: QuickOptions = { enabled: value.enabled, key: value.key as QuickKey };
  // Older settings have no snip fields; they stay off.
  const { snip, snipKey } = value as { snip?: unknown; snipKey?: unknown };
  if (snip !== undefined && typeof snip !== 'boolean') return;
  if (snipKey !== undefined && !snipKeys.includes(snipKey as SnipKey)) return;
  if (snip) options.snip = true;
  if (snipKey !== undefined) options.snipKey = snipKey as SnipKey;
  return options;
}

/** Snip to ask only works while Quick ask is on, because the snip opens there. */
export const snipOptions = (options: QuickOptions) =>
  ({ enabled: options.enabled && options.snip === true, key: options.snipKey ?? snipKeys[0] });

export function quickThread(id: string, messageId: string, text: string, connection: Connection,
  persona: string | undefined, updated: number, attachments: Attachment[] = []): Thread {
  const messages = [{ id: messageId, role: 'user', text, status: 'done', ...(attachments.length ? { attachments } : {}) }] as const;
  return { id, title: (text.split(/\r?\n/)[0] || 'New chat').slice(0, 54), mode: 'chat', updated, created: updated,
    model: connection.model, connectionId: connection.id, persona, ...fromLinear(messages), messages: [...messages] };
}

export type QuickBounds = { x: number; y: number; width: number; height: number };
export function quickBounds(display: QuickBounds, area: QuickBounds, height: number): QuickBounds {
  const width = Math.min(640, area.width);
  const top = Math.max(area.y, Math.round(display.y + display.height * .22));
  return { x: Math.round(area.x + (area.width - width) / 2), y: top, width,
    height: Math.min(Math.max(72, Math.round(height)), 480, Math.max(72, area.y + area.height - top)) };
}

export class QuickRegistration<K extends string = QuickKey> {
  private active?: K;
  constructor(private readonly register: (key: K, action: () => void) => boolean,
    private readonly unregister: (key: K) => void, private readonly open: () => void) {}
  apply(options: { enabled: boolean; key: K }) {
    if (options.enabled && options.key === this.active) return true;
    this.close();
    if (!options.enabled) return true;
    try {
      if (!this.register(options.key, this.open)) return false;
      this.active = options.key;
      return true;
    } catch { return false; }
  }
  close() {
    if (this.active) this.unregister(this.active);
    this.active = undefined;
  }
}

type Hotkey<K extends string> = Pick<QuickRegistration<K>, 'apply'>;
/** The shortcuts are registered first. One that another app holds stays off, and the notice says so. */
export function registerQuick(wanted: QuickOptions, ask: Hotkey<QuickKey>, snip: Hotkey<SnipKey>): { options: QuickOptions; notice?: string } {
  const registered = ask.apply(wanted);
  const options = registered ? wanted : { ...wanted, enabled: false }, next = snipOptions(options);
  if (!snip.apply(next)) return { options: { ...options, snip: false }, notice: snipConflict(next.key) };
  return { options, ...(registered ? {} : { notice: quickConflict }) };
}
/** All of it or nothing: when a shortcut is taken, both go back to what worked before. */
export function replaceQuick(wanted: QuickOptions, before: QuickOptions, ask: Hotkey<QuickKey>, snip: Hotkey<SnipKey>) {
  const tried = registerQuick(wanted, ask, snip);
  return tried.notice ? { options: registerQuick(before, ask, snip).options, notice: tried.notice } : tried;
}

export class QuickVisibility {
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly clear: () => void) {}
  show() { clearTimeout(this.timer); }
  hide() { this.show(); this.timer = setTimeout(this.clear, 300_000); }
  close() { this.show(); }
}
