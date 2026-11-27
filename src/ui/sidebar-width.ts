/** Bounds sidebar resizing to a readable navigation and a usable chat column. */
export const SIDEBAR_MIN = 220;
export const SIDEBAR_DEFAULT = 272;
export const SIDEBAR_MAX = 420;

export function clampSidebarWidth(value: number, viewportWidth: number): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT;
  const viewportCap = Number.isFinite(viewportWidth)
    ? Math.max(SIDEBAR_MIN, Math.floor(viewportWidth * 0.46))
    : SIDEBAR_MAX;
  return Math.min(SIDEBAR_MAX, viewportCap, Math.max(SIDEBAR_MIN, Math.round(value)));
}
