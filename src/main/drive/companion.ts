import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { DriveOverlayPoints, DriveView } from '../../drive-types';

const width = 340;
const height = 210;
/** Room for words the model wrote, so the owner can read all of them before F8. Wide and capital letters count for more. */
export function textHeight(text: string | undefined) {
  if (!text) return 0;
  const line = (part: string) => [...part].reduce((sum, c) => sum + (/[\u1100-\uffff]|\p{Extended_Pictographic}/u.test(c) ? 2 : /[\p{Lu}mw@%]/u.test(c) ? 1.5 : 1), 0);
  return 12 + 20 * text.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(line(part.replaceAll('\t', '    ')) / 34)), 0);
}
/** The pill at the top centre. Its size never changes, so no button moves under the pointer. */
const pill = { width: 400, height: 36, top: 12 };

// Only the overlay uses DIPs. Never round-trip an input target through Electron.
const dips = (avoid: DriveOverlayPoints) => (Array.isArray(avoid) ? avoid : [avoid]).map(point => screen.screenToDipPoint(point));
const covers = (bounds: Electron.Rectangle, point: Electron.Point) =>
  point.x >= bounds.x - 12 && point.x < bounds.x + bounds.width + 12 &&
  point.y >= bounds.y - 12 && point.y < bounds.y + bounds.height + 12;

/**
 * A small always-on-top Orbit window that shows what Drive is doing. It never takes focus, is left out of
 * screen captures, and lets clicks through except over its buttons, so Drive reads and acts on the
 * app behind it as if it were not there. Any real mouse movement pauses Drive anyway.
 */
export class DriveCompanion {
  private window?: BrowserWindow;
  private pill?: BrowserWindow;
  private loading?: Promise<void>;
  private latest?: DriveView;
  private hideTimer?: ReturnType<typeof setTimeout>;
  private receipt?: { id: number; complete: () => void };

  constructor(private readonly origin: string, private readonly look: () => { theme: string; accent?: string; reduceMotion?: boolean }) {}

  controlled(contents: Electron.WebContents) {
    return this.window?.webContents === contents || this.pill?.webContents === contents;
  }

  private overlay(size: { width: number; height: number }) {
    const window = new BrowserWindow({
      width: size.width, height: size.height, frame: false, show: false, transparent: true, resizable: false, movable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, minimizable: false, maximizable: false,
      webPreferences: { preload: join(__dirname, '..', 'preload', 'index.cjs'),
        sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
        spellcheck: false, navigateOnDragDrop: false, devTools: false },
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setContentProtection(true);
    window.setIgnoreMouseEvents(true, { forward: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-frame-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    return window;
  }

  private create() {
    const window = this.window = this.overlay({ width, height });
    window.on('closed', () => { this.window = undefined; this.loading = undefined; });
    this.loading = window.loadURL(this.origin + '/?drive-companion=1');
    return window;
  }

  /** "Orbit is using your PC", with Pause and Stop, while a session can send input. */
  private updatePill(view: DriveView, points: Electron.Point[]) {
    if (view.preview || view.controlId === undefined || view.state === 'finished' || view.state === 'stopped') {
      this.pill?.destroy();
      this.pill = undefined;
      return;
    }
    const area = screen.getPrimaryDisplay().workArea;
    const bounds = { x: Math.round(area.x + (area.width - pill.width) / 2), y: area.y + pill.top, width: pill.width, height: pill.height };
    // Out of the way of the control Orbit is about to use.
    if (points.some(point => covers(bounds, point))) bounds.y = area.y + area.height - pill.height - pill.top;
    if (!this.pill || this.pill.isDestroyed()) {
      const window = this.pill = this.overlay(pill);
      window.setBounds(bounds);
      void window.loadURL(this.origin + '/?drive-companion=pill').then(() => {
        if (window.isDestroyed() || this.pill !== window) return;
        window.showInactive();
        if (this.latest) window.webContents.send('orbit:driveView', this.latest, this.look());
      }).catch(() => undefined);
      return;
    }
    if (this.pill.getBounds().y !== bounds.y) { this.hover(false, true); this.pill.setBounds(bounds); }
    this.pill.webContents.send('orbit:driveView', view, this.look());
  }

  private height() { return Math.min(height + textHeight(this.latest?.text), screen.getPrimaryDisplay().workArea.height - 32); }

  private place(window: BrowserWindow, avoid?: DriveOverlayPoints) {
    const area = screen.getPrimaryDisplay().workArea;
    const height = this.height();
    const left = area.x + 16, right = area.x + area.width - width - 16;
    const top = area.y + 16, bottom = area.y + area.height - height - 16;
    const shown = window.isVisible() ? window.getBounds() : { x: right, y: bottom };
    const current = { x: shown.x, y: Math.max(top, Math.min(shown.y, bottom)), width, height };
    if (avoid) {
      const points = dips(avoid);
      const hit = points.find(point => covers(current, point));
      if (hit) {
        this.hover(false);
        const opposite = { x: hit.x < area.x + area.width / 2 ? right : left, y: hit.y < area.y + area.height / 2 ? bottom : top };
        const corners = [opposite, { x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom }];
        const free = corners.map(point => ({ ...current, ...point })).find(bounds => !points.some(point => covers(bounds, point)));
        if (!free) { window.hide(); return false; }
        window.setBounds(free);
        return true;
      }
    }
    window.setBounds(current);
    return true;
  }

  /** Called for each Drive change. Shows the window on the first one and closes it a while after the end. */
  update(view: DriveView, avoid?: DriveOverlayPoints) {
    this.latest = view;
    clearTimeout(this.hideTimer);
    this.updatePill(view, avoid ? dips(avoid) : []);
    const window = this.window && !this.window.isDestroyed() ? this.window : this.create();
    if ((avoid || !window.isVisible() || window.getBounds().height !== this.height()) && !this.place(window, avoid)) return;
    void this.loading?.then(() => {
      if (window.isDestroyed() || this.latest !== view) return;
      if (view.state === 'finished' || view.state === 'stopped') this.hover(false);
      if (!window.isVisible()) window.showInactive();
      window.webContents.send('orbit:driveView', view, this.look());
    }).catch(() => undefined);
    if (view.state === 'finished' || view.state === 'stopped') this.hideTimer = setTimeout(() => this.close(), 6000);
  }

  /** A renderer receipt only proves the proposal appeared. It is not an approval. */
  presented(id: number, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const clear = () => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        this.receipt = undefined;
      };
      const cancel = () => { clear(); reject(new Error('The Drive preview closed.')); };
      const timeout = setTimeout(cancel, 5000);
      signal.addEventListener('abort', cancel, { once: true });
      this.receipt = { id, complete: () => { clear(); resolve(); } };
    });
  }

  acknowledge(id: unknown) {
    const view = this.latest;
    if (this.window?.isVisible() && this.receipt && this.receipt.id === id && view?.proposalId === id &&
        (view.state === 'confirm' || view.state === 'countdown' || view.state === 'running')) this.receipt.complete();
  }

  /** Replay after the lazy renderer has subscribed, even if the first view arrived during loading. */
  ready() {
    if (!this.latest) return;
    for (const window of [this.window, this.pill])
      if (window && !window.isDestroyed()) window.webContents.send('orbit:driveView', this.latest, this.look());
  }

  /** Clicks reach the window only while the pointer is over its buttons. */
  hover(over: boolean, pill = false) {
    const ended = this.latest?.state === 'finished' || this.latest?.state === 'stopped';
    (pill ? this.pill : this.window)?.setIgnoreMouseEvents(ended || !over, { forward: true });
  }

  close() {
    clearTimeout(this.hideTimer);
    this.window?.destroy();
    this.pill?.destroy();
    this.window = this.pill = undefined;
  }
}
