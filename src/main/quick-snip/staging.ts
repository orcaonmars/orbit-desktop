/** Stages one selected region as a draft, not a sent attachment. */
export async function stageRegion<T>(signal: AbortSignal, pixels: Buffer, work: {
  save: (pixels: Buffer) => Promise<T>; remove: (file: T) => Promise<void>; clear: () => Promise<void>;
  stage: (file: T) => void; open: () => Promise<unknown>; current: (file: T) => boolean; show: (file: T) => void;
}) {
  let file: T;
  try {
    if (signal.aborted) return;
    file = await work.save(pixels);
  } finally { pixels.fill(0); }
  // The draft is not published until both operations complete; cancellation owns its cleanup until then.
  if (!signal.aborted) {
    try { await work.clear(); } catch (error) { await work.remove(file); throw error; }
  }
  if (signal.aborted) { await work.remove(file); return; }
  work.stage(file);
  try {
    await work.open();
    if (!signal.aborted && work.current(file)) work.show(file);
  } catch (error) {
    // An unseen screenshot is not a draft the owner chose to keep.
    if (work.current(file)) await work.clear();
    throw error;
  }
}
