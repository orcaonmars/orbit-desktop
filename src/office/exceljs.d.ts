declare module 'exceljs/lib/doc/workbook' {
  import type { Workbook } from 'exceljs';
  // Only the part that makes a file. scripts/office-parts.mjs swaps the rest out, so the finished file lands on the target.
  const Book: new () => Omit<Workbook, 'xlsx'> & { xlsx: { write(target: { data?: Uint8Array }): Promise<unknown> } };
  export default Book;
}
