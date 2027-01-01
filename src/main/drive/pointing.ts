import { isEditor } from '../../drive-types';
import type { Control, Reading } from './screen';

/** The largest picture of a window to ask the Windows helper for: its long side, and thousands of pixels in all. */
export interface PictureSize { edge: number; kilopixels: number }

/** Where a pictured window is on the desktop, and the size of the picture a model sees. */
export interface PictureView { x: number; y: number; width: number; height: number; pictureWidth: number; pictureHeight: number }

/** How far outside a control, in desktop pixels, a point may land and still mean it. */
const near = 8;

/** A control's place in the picture, so a model never gets desktop positions beside a picture that uses its own. */
export function inPicture<T extends Pick<Control, 'x' | 'y' | 'width' | 'height'>>(control: T, view: PictureView): T {
  const across = view.pictureWidth / view.width, down = view.pictureHeight / view.height;
  return { ...control, x: Math.round((control.x - view.x) * across), y: Math.round((control.y - view.y) * down),
    width: Math.round(control.width * across), height: Math.round(control.height * down) };
}

/**
 * The control a point in the picture means, or undefined. Drive never clicks a bare point: it acts on this control, by its number,
 * after the same checks as any other step. A click never lands on a document, because its middle isn't what the model pointed at.
 */
export function controlAt({ controls, view }: Reading, x: number, y: number, use: 'click' | 'scroll' = 'click'): Control | undefined {
  if (!view || ![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= view.pictureWidth || y >= view.pictureHeight) return undefined;
  const left = view.x + (x + 0.5) * view.width / view.pictureWidth, top = view.y + (y + 0.5) * view.height / view.pictureHeight;
  const outside = (control: Control) => Math.max(control.x - left, left - control.x - control.width,
    control.y - top, top - control.y - control.height);
  const usable = (control: Control) => !control.hidden && (use === 'scroll' || control.kind !== 'document');
  // The smallest control under the point is the one a person would hit. If that one is private, nothing behind it counts.
  let under: Control | undefined;
  for (const control of controls)
    if (outside(control) <= 0 && (!under || control.width * control.height <= under.width * under.height)) under = control;
  if (under?.hidden) return undefined;
  if (under && under.kind !== 'document') return usable(under) ? under : undefined;
  const beside = controls.filter(control => control.kind !== 'document' && outside(control) > 0 && outside(control) <= near);
  if (use === 'click' && beside.length === 1) return usable(beside[0]) ? beside[0] : undefined;
  if (use === 'scroll') return under && usable(under) ? under : undefined;
  return undefined;
}

/** The text field or document that has the focus. */
export const focusedEditor = ({ controls }: Reading) => controls.find(control => control.focused && !control.hidden && isEditor(control));
