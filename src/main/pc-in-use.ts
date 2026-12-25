/** How long after the last key or mouse move someone still counts as being at this PC. */
export const awaySeconds = 60;

interface Monitor { getSystemIdleState(seconds: number): 'active' | 'idle' | 'locked' | 'unknown' }

/**
 * True while someone uses this PC, so a paired phone can hold its alerts back. It reads only whether there was input lately,
 * never what it was. When the system can't tell, the answer is no and alerts go out as usual.
 */
export function pcInUse(monitor: Monitor, platform = process.platform, env = process.env) {
  // Wayland doesn't let an app ask for this, and a wrong "active" would keep alerts back forever.
  if (platform === 'linux' && (env.XDG_SESSION_TYPE === 'wayland' || env.WAYLAND_DISPLAY)) return false;
  try { return monitor.getSystemIdleState(awaySeconds) === 'active'; }
  catch { return false; }
}
