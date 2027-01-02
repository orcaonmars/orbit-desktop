import { resolve } from 'node:path';

const parts = name => resolve('src/office', name + '.ts');
// exceljs and pptxgenjs come with code for Node: files, streams, downloads, CSV and passwords. Pagoda only writes files in a
// page without a network, so each of those is swapped for a small part of its own, and none of their packages is needed.
const swaps = [
  [/^jszip$/, 'zip'],
  [/(?:^|\/)utils\/zip-stream$/, 'zip-writer'],
  [/^(?:node:)?(?:fs|fs\/promises|https|crypto|buffer|events|stream)$|^(?:uuid|saxes|readable-stream|image-size)$|\/csv\/csv$|\/utils\/(?:stream-buf|parse-sax|encryptor)$|^\.\/parse-sax$/, 'left-out'],
];
export const officeParts = { name: 'orbit-office-parts', enforce: 'pre', resolveId(source, from) {
  if (!from || !/[\\/]node_modules[\\/](?:exceljs|pptxgenjs)[\\/]/.test(from)) return null;
  const found = swaps.find(([name]) => name.test(source));
  return found ? parts(found[1]) : null;
} };
