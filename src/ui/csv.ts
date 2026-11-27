interface CsvTable {
  rows: ArrayLike<{ cells: ArrayLike<{ textContent: string | null }> }>;
}

export function toCsv(table: CsvTable): string {
  return Array.from(table.rows, row => Array.from(row.cells, cell => {
    const text = cell.textContent ?? '';
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(',')).join('\r\n');
}
