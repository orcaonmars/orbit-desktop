import type { ChildProcess } from 'node:child_process';
import { stopCommandTree } from '../shell';

/** How long a server outside Windows may take to close by itself before it is ended. */
export const closeGraceMs = 2000;

/**
 * Ends a tool server with everything it started. Windows ends the whole tree at once. Elsewhere the server leads its
 * own group, which is asked first and ended after a moment, or right away when Pagoda itself is closing.
 */
export function stopServer(child: ChildProcess, now = false) {
  if (process.platform === 'win32') { stopCommandTree(child); return; }
  if (!child.pid) return;
  const group = -child.pid;
  const end = (signal: NodeJS.Signals) => { try { process.kill(group, signal); return true; } catch { return false; } };
  // The group can outlive the process that led it, so a server that already exited is checked too.
  if (!end(now ? 'SIGKILL' : 'SIGTERM') || now) return;
  setTimeout(() => end('SIGKILL'), closeGraceMs).unref();
}
