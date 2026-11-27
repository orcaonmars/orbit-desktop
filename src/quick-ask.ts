import type { Accent, Connection, ReadingFont, Theme, Thread } from './shared';
import { fromLinear } from './tree';

export const quickKeys = ['Alt+Shift+Space', 'Ctrl+Alt+O', 'Ctrl+Shift+O'] as const;
export type QuickKey = (typeof quickKeys)[number];
export type QuickOptions = { enabled: boolean; key: QuickKey };
export type QuickInfo = { theme: Theme; accent?: Accent; readingFont?: ReadingFont; model?: string };
export const quickDefault: QuickOptions = { enabled: false, key: quickKeys[0] };
export const quickConflict = 'Another app is using that shortcut. Pick another one.';

export function quickOptions(value: unknown): QuickOptions | undefined {
  if (!value || typeof value !== 'object' || !('enabled' in value) || !('key' in value)) return;
  if (typeof value.enabled !== 'boolean' || !quickKeys.includes(value.key as QuickKey)) return;
  return { enabled: value.enabled, key: value.key as QuickKey };
}

export function quickThread(id: string, messageId: string, text: string, connection: Connection,
  persona: string | undefined, updated: number): Thread {
  const messages = [{ id: messageId, role: 'user', text, status: 'done' }] as const;
  return { id, title: (text.split(/\r?\n/)[0] || 'New chat').slice(0, 54), mode: 'chat', updated,
    model: connection.model, connectionId: connection.id, persona, ...fromLinear(messages), messages: [...messages] };
}

export type QuickBounds = { x: number; y: number; width: number; height: number };
export function quickBounds(display: QuickBounds, area: QuickBounds, height: number): QuickBounds {
  const width = Math.min(640, area.width);
  const top = Math.max(area.y, Math.round(display.y + display.height * .22));
  return { x: Math.round(area.x + (area.width - width) / 2), y: top, width,
    height: Math.min(Math.max(72, Math.round(height)), 480, Math.max(72, area.y + area.height - top)) };
}

export class QuickRegistration {
  private active?: QuickKey;
  constructor(private readonly register: (key: QuickKey, action: () => void) => boolean,
    private readonly unregister: (key: QuickKey) => void, private readonly open: () => void) {}
  apply(options: QuickOptions) {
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

export class QuickVisibility {
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly clear: () => void) {}
  show() { clearTimeout(this.timer); }
  hide() { this.show(); this.timer = setTimeout(this.clear, 300_000); }
  close() { this.show(); }
}
