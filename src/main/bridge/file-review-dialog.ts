import type { BrowserWindow, MessageBoxOptions } from 'electron';
import type { ReviewFiles } from './files';

/** This native prompt cannot be answered through task approvals, Fleet or the phone. */
export function fileReviewDialog<T extends Pick<BrowserWindow, 'isDestroyed' | 'isVisible' | 'isFocused' | 'isMinimized'>>(
  getWindow: () => T | undefined, show: (owner: T, options: MessageBoxOptions) => Promise<{ response: number }>,
): ReviewFiles {
  return async ({ fingerprint, folder, item, preview, signal }) => {
    const owner = getWindow();
    if (!owner || owner.isDestroyed() || !owner.isVisible() || !owner.isFocused() || owner.isMinimized() || signal.aborted) return false;
    const result = await show(owner, {
      type: 'question', title: 'Pagoda · Paired phone', signal, noLink: true,
      message: preview ? 'Share this file’s text with the phone?' : 'Share the names in this folder with the phone?',
      detail: 'Phone fingerprint: ' + fingerprint + '\nShared folder: ' + folder + '\n'
        + (item ? (preview ? 'File: ' : 'Subfolder: ') + item + '\n' : '')
        + (preview ? 'The phone will receive up to 16 KB of plain text.' : 'Up to 50 names only. File contents need separate approval.'),
      buttons: ['Decline', 'Share once'], defaultId: 0, cancelId: 0,
    });
    return result.response === 1 && !signal.aborted && getWindow() === owner && !owner.isDestroyed() && owner.isVisible() && !owner.isMinimized();
  };
}
