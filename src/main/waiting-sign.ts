import { nativeText } from './native-text';

/** The window's name in the taskbar. It says how many Fleet tasks wait for an answer. */
export function windowTitle(count: number): string {
  if (!count) return 'Pagoda';
  return (count === 1 ? nativeText('1 needs you') : nativeText('{0} need you', String(count))) + ' - Pagoda';
}

/** A filled circle for the taskbar button, as the blue, green, red and alpha bytes that nativeImage reads. */
export function dot(size = 16, [red, green, blue] = [255, 197, 61]): Buffer {
  const pixels = Buffer.alloc(size * size * 4), middle = (size - 1) / 2, radius = size / 2 - 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const cover = Math.max(0, Math.min(1, radius + .5 - Math.hypot(x - middle, y - middle)));
    pixels.set([blue * cover, green * cover, red * cover, 255 * cover].map(Math.round), (y * size + x) * 4);
  }
  return pixels;
}

/** What the window and the system can show. */
export interface WaitingDesk { title(text: string): void; badge(count: number, text: string): void }

/** Shows how many tasks wait, and touches the window only when that number changes. */
export class WaitingSign {
  #count = 0;
  constructor(private readonly desk: WaitingDesk) {}
  get title() { return windowTitle(this.#count); }
  show(count: number) {
    if (count === this.#count) return;
    this.#count = count;
    this.desk.title(this.title);
    this.desk.badge(count, count ? this.title : '');
  }
}
