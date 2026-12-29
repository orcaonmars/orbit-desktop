/** Raster labels for a redacted frame in the helper's local pixel space. Numbers come
 * from this frame, never a model or a previous frame. BGRA, four bytes per pixel. */
export function paintFrameTags(bitmap: Buffer, width: number, height: number,
  marks: readonly { id: number; x: number; y: number }[]) {
  if (bitmap.length !== width * height * 4) throw new Error('Invalid Drive bitmap');
  const put = (x: number, y: number, ink: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    bitmap[i] = bitmap[i + 1] = bitmap[i + 2] = ink; bitmap[i + 3] = 255;
  };
  for (const { id, x, y } of marks) {
    const digits = String(id);
    const w = 1 + digits.length * 4;
    const left = Math.max(0, Math.min(x, width - w));
    const top = Math.max(0, Math.min(y >= 7 ? y - 7 : y, height - 7));
    for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < w; dx++) put(left + dx, top + dy, 18);
    [...digits].forEach((digit, column) => {
      const rows = glyphs[Number(digit)];
      for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) {
        if (rows[r] & (4 >> c)) put(left + column * 4 + c + 1, top + r + 1, 255);
      }
    });
  }
}
const glyphs = [[7,5,5,5,7], [2,6,2,2,7], [7,1,7,4,7], [7,1,7,1,7], [5,5,7,1,1],
  [7,4,7,1,7], [7,4,7,5,7], [7,1,1,1,1], [7,5,7,5,7], [7,5,7,1,7]];
