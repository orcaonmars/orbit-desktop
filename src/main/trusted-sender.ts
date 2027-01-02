import type { IpcMainInvokeEvent, WebContents } from 'electron';

/**
 * True only for a request from Pagoda's own page in the top frame of one of the allowed windows. Child frames
 * (such as a Canvas preview), other windows, other addresses and frames that are gone are all refused.
 */
export function trustedSender(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
  page: string, allowed: (contents: WebContents) => boolean): boolean {
  try {
    const { sender, senderFrame: frame } = event;
    if (!frame || sender.isDestroyed() || !allowed(sender)) return false;
    if (frame.isDestroyed() || frame.detached || frame.parent || frame !== sender.mainFrame) return false;
    const url = new URL(frame.url);
    url.search = '';
    url.hash = '';
    return url.href === page;
  } catch { return false; } // Electron throws when a frame or window goes away during the check.
}
