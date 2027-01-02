import { BrowserWindow, screen, type Display } from 'electron';
import { join } from 'node:path';
import { QuickVisibility, quickBounds } from '../quick-ask';

export class QuickWindow {
  window?: BrowserWindow;
  private display?: Display;
  private height = 72;
  private loading?: Promise<void>;
  private visibility = new QuickVisibility(() => this.emit('quickReset'));

  controlled(contents: Electron.WebContents) {
    return this.window?.webContents === contents;
  }

  emit(event: string, ...values: unknown[]) {
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('orbit:' + event, ...values);
  }

  async show(origin: string, fixture: boolean, signal?: AbortSignal) {
    if (signal?.aborted) return;
    if (!this.window) {
      const window = new BrowserWindow({
        width: 640, height: 72, frame: false, show: false, transparent: true, resizable: false,
        alwaysOnTop: true, skipTaskbar: true,
        webPreferences: { preload: join(__dirname, '..', 'preload', 'index.cjs'),
          sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
          spellcheck: false, navigateOnDragDrop: false, devTools: fixture, offscreen: fixture, backgroundThrottling: !fixture },
      });
      this.window = window;
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      window.webContents.on('will-frame-navigate', event => event.preventDefault());
      window.webContents.on('will-redirect', event => event.preventDefault());
      window.webContents.on('will-attach-webview', event => event.preventDefault());
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); this.hide(); }
      });
      window.on('blur', () => this.hide());
      window.on('closed', () => { this.window = undefined; this.loading = undefined; this.visibility.close(); this.height = 72; });
      this.loading = window.loadURL(origin + '/?quick-ask=1');
    }
    this.visibility.show();
    this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    this.resize(this.height);
    const opening = this.window;
    await this.loading;
    if (signal?.aborted || this.window !== opening) return;
    if (!fixture) { this.window?.show(); this.window?.focus(); }
    this.emit('quickShown');
    return this.window;
  }

  resize(height: number) {
    this.height = Math.max(72, Math.min(480, Math.round(height)));
    if (this.window && this.display) {
      const scaled = this.height * this.window.webContents.getZoomFactor();
      this.window.setBounds(quickBounds(this.display.bounds, this.display.workArea, scaled));
    }
  }

  hide() { this.window?.hide(); this.visibility.hide(); }
  close() { this.visibility.close(); this.window?.destroy(); }
}
