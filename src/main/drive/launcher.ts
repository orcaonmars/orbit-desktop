import { driveShortcut, type DriveLauncherOptions, type DriveView } from '../../drive-types';

type TraySurface = { update(status: string): void; close(): void };
const stateLabel: Record<DriveView['state'], string> = {
  reading: 'Reading the window', planning: 'Choosing a step', paused: 'Paused', guiding: 'Showing Guide',
  confirm: 'Waiting for your review', countdown: 'About to act', running: 'Running', finished: 'Idle', stopped: 'Idle',
};

export function launcherOptions(value: unknown): DriveLauncherOptions {
  const record = (value && typeof value === 'object' ? value : {}) as Partial<DriveLauncherOptions>;
  return { tray: record.tray === true, shortcut: record.shortcut === true };
}

/** These entry points can show Settings or stop. They have no session start or capture capability. */
export class DriveLauncher {
  private surface?: TraySurface;
  private shortcut = false;
  private shortcutToken = 0;
  private generation = 0;
  private status = 'Idle';

  constructor(private readonly register: (key: string, action: () => void) => boolean,
    private readonly unregister: (key: string) => void,
    private readonly create: (open: () => void, stop: () => void) => Promise<TraySurface>,
    private readonly open: () => void, private readonly stop: () => void) {}

  async apply(options: DriveLauncherOptions) {
    const generation = ++this.generation;
    let notice = '';
    if (this.shortcut && !options.shortcut) {
      this.shortcut = false;
      ++this.shortcutToken;
      this.unregister(driveShortcut);
    } else if (!this.shortcut && options.shortcut) {
      const token = ++this.shortcutToken;
      try { this.shortcut = this.register(driveShortcut, () => { if (this.shortcut && token === this.shortcutToken) this.open(); }); }
      catch { this.shortcut = false; }
      if (!this.shortcut) notice = 'Windows could not register the Drive shortcut. It may already be in use.';
    }
    if (!options.tray) {
      this.surface?.close();
      this.surface = undefined;
    } else if (!this.surface) {
      try {
        let surface: TraySurface | undefined;
        const current = () => surface !== undefined && this.surface === surface;
        surface = await this.create(() => { if (current()) this.open(); }, () => { if (current()) this.stop(); });
        if (generation !== this.generation) surface.close();
        else {
          try { surface.update(this.status); }
          catch (error) { surface.close(); throw error; }
          this.surface = surface;
        }
      } catch { if (generation === this.generation) notice = 'Windows could not show the Drive tray menu.'; }
    }
    return { options: { tray: this.surface !== undefined, shortcut: this.shortcut }, notice };
  }

  update(state: DriveView['state']) {
    const status = stateLabel[state];
    if (status === this.status) return;
    this.status = status;
    this.surface?.update(status);
  }

  close() {
    ++this.generation;
    ++this.shortcutToken;
    if (this.shortcut) this.unregister(driveShortcut);
    this.shortcut = false;
    this.surface?.close();
    this.surface = undefined;
  }
}
