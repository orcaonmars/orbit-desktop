import { defaultAccent, type Accent } from '../../shared';

/** The accent of each palette on dark, as in theme.css. The frame lies over other apps, where the lighter one shows best. */
export const frameColors: Record<Accent, string> = {
  signal: 'FFC53D', sun: 'DDA77F', tide: '5FD0BF', nebula: 'B9A2FF', ember: 'FF8F70', glacier: '8DBDFF',
};

let chosen: () => Accent | undefined = () => undefined;
export function setFrameAccent(read: () => Accent | undefined) { chosen = read; }
export const frameColor = () => frameColors[chosen() ?? defaultAccent] ?? frameColors[defaultAccent];
