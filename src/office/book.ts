import Workbook from 'exceljs/lib/doc/workbook';
import type { Cell, Format, Sheet } from './spec';

const ink = 'FF15181B', line = 'FFC9CDD2', tint = 'FFF1F3F4';
const signs: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩' };
function code(format: Format): string {
  if (typeof format === 'object') {
    const places = ['JPY', 'KRW'].includes(format.money) ? '#,##0' : '#,##0.00', sign = signs[format.money];
    return sign ? '"' + sign + '"' + places + ';-"' + sign + '"' + places : places + ' "' + format.money + '"';
  }
  return { general: 'General', text: '@', integer: '#,##0', number: '#,##0.00', percent: '0.0%', date: 'yyyy-mm-dd' }[format];
}
/** About as wide as Excel shows it. A Chinese, Japanese or Korean character takes two places. */
const width = (text: string) => Array.from(text).reduce((sum, letter) => sum + (letter > '⹿' ? 2 : 1), 0);
const shown = (cell: Cell, format: Format) => cell === null ? 0 : typeof cell === 'object' ? 'date' in cell ? 10 : 12
  : typeof cell === 'number' && format !== 'general' ? Math.round(Math.abs(cell)).toString().length * 4 / 3 + 5 : Math.max(...String(cell).split('\n').map(width));
const total = /^(?:(?:grand |sub)?total|sum|合计|总计|小计|合計|総計|합계|총계)\b|^(?:合计|总计|小计|合計|総計|합계|총계)/i;

const isTotal = (row: Cell[]) => { const first = row.find(value => value !== null); return typeof first === 'string' && total.test(first); };

/** Makes an Excel file. Formulas stay formulas, and Excel works them out when it opens the file. */
export async function makeBook(sheets: Sheet[], { title, font }: { title: string; font: string }): Promise<Uint8Array> {
  const book = new Workbook();
  book.creator = book.lastModifiedBy = 'Pagoda';
  book.title = title;
  book.calcProperties.fullCalcOnLoad = true;
  for (const sheet of sheets) {
    const page = book.addWorksheet(sheet.name, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { paperSize: 9, orientation: sheet.columns.length > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' } });
    sheet.columns.forEach((column, index) => {
      const own = page.getColumn(index + 1), longest = Math.max(width(column.header) + 2, ...sheet.rows.slice(0, 500).map(row => shown(row[index] ?? null, column.format)));
      own.width = column.width ?? Math.min(50, Math.max(9, longest + 2));
    });
    const numeric = sheet.columns.map((column, index) => !['general', 'text', 'date'].includes(column.format as string) || sheet.rows.some(row => typeof row[index] === 'number'));
    const head = page.getRow(1);
    sheet.columns.forEach((column, index) => {
      const cell = head.getCell(index + 1);
      cell.value = column.header || null;
      cell.font = { name: font, size: 11, bold: true, color: { argb: ink } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tint } };
      cell.border = { bottom: { style: 'thin', color: { argb: line } } };
      cell.alignment = { vertical: 'middle', wrapText: true, horizontal: numeric[index] ? 'right' : 'left' };
    });
    sheet.rows.forEach((values, number) => {
      const row = page.getRow(number + 2), sums = isTotal(values);
      for (let index = 0; index < sheet.columns.length; index++) {
        const value = values[index] ?? null, { format } = sheet.columns[index];
        if (value === null && !sums) continue;
        const cell = row.getCell(index + 1);
        cell.value = value !== null && typeof value === 'object' ? 'date' in value ? new Date(value.date + 'T00:00:00Z') : { formula: value.formula } : value;
        cell.font = { name: font, size: 11, color: { argb: ink }, ...(sums && { bold: true }) };
        if (typeof value !== 'string' || format === 'text') cell.numFmt = code(format);
        if (sums) cell.border = { top: { style: 'thin', color: { argb: ink } } };
        cell.alignment = { vertical: 'top', ...(typeof value === 'string' && { wrapText: value.includes('\n') || width(value) > 50 }), ...(format === 'date' && { horizontal: 'left' }) };
      }
    });
    // Sorting must not move the totals, so the filter ends above them.
    const plain = sheet.rows.findIndex(isTotal), last = plain < 0 ? sheet.rows.length : plain;
    if (sheet.columns.every(column => column.header) && last > 1) page.autoFilter = { from: { row: 1, column: 1 }, to: { row: last + 1, column: sheet.columns.length } };
  }
  const file: { data?: Uint8Array } = {};
  await book.xlsx.write(file);
  return file.data!;
}
