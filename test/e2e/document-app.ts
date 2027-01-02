import { app, BrowserWindow, protocol } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import type { DocumentFormat, DocumentJob } from '../../src/docgen/types';
import { makeDocument } from '../../src/main/document-maker';
import { docxText } from '../../src/main/docx';
import { readZipEntry } from '../../src/main/zip';

// Makes both files from the sample in Pagoda's real hidden window and reads them back. Run by scripts/document-e2e.mjs.
const option = (name: string) => process.argv.find(value => value.startsWith('--' + name + '='))!.slice(name.length + 3);
const dist = option('dist'), out = option('out');
const sample = readFileSync(option('sample'), 'utf8').replace(/\r\n/g, '\n');
const job = (format: DocumentFormat, markdown = sample): DocumentJob => ({ format, title: 'Tide pools', heading: 'Tide pools', markdown,
  words: { diagram: 'Diagram', chart: 'Chart', formula: 'Formula' } });
let failed = 0;
function check(name: string, right: boolean, detail: unknown = '') {
  process.stdout.write((right ? 'ok    ' : 'WRONG ') + name + (right ? '' : '  ' + String(detail).slice(0, 400)) + '\n');
  if (!right) failed++;
}
const count = (text: string, part: string) => text.split(part).length - 1;

protocol.registerSchemesAsPrivileged([{ scheme: 'orbit-preview', privileges: { standard: true, secure: true } }]);
app.enableSandbox();
app.on('window-all-closed', () => undefined);

async function run() {
  mkdirSync(out, { recursive: true });
  const [pdf, word] = await Promise.all([makeDocument(job('pdf'), { dist }), makeDocument(job('docx'), { dist })]);
  writeFileSync(join(out, 'sample.pdf'), pdf.data);
  writeFileSync(join(out, 'sample.docx'), word.data);

  const file = await getDocumentProxy(new Uint8Array(pdf.data));
  const { text: pages, totalPages } = await extractText(file, { mergePages: false });
  const text = pages.join('\n');
  check('PDF: text can be selected, Chinese too', text.includes('Four pools were visited') && text.includes('潮池的水温'), text);
  check('PDF: every page has its number', pages.every((page, index) => new RegExp((index + 1) + '\\s*/\\s*' + totalPages).test(page)), pages.at(-1));
  const tablePages = pages.filter(page => /Pool [A-D]\s+\d+\.\d °C/.test(page));
  check('PDF: a long table repeats its header', tablePages.length > 1 && tablePages.every(page => /No\.\s+Pool\s+Water\s+Sky/.test(page)), tablePages.length);
  const outline = await file.getOutline();
  check('PDF: headings are its outline', JSON.stringify(outline).includes('Every reading') && outline?.[0].title === 'Tide pools', JSON.stringify(outline));
  check('PDF: it is tagged', /\/Marked true/.test(pdf.data.toString('latin1')));
  check('PDF: title', ((await file.getMetadata()).info as { Title?: string }).Title === 'Tide pools');
  check('PDF: one broken diagram is printed as its text', pdf.missing === 1 && text.includes('This one is broken'), pdf.missing);
  check('PDF: drawings are drawn', !text.includes('sequenceDiagram') && !text.includes('"mark"') && text.includes('Readable?'), text);

  const xml = new TextDecoder().decode(readZipEntry(word.data, 'word/document.xml', { maxEntries: 1000, maxOutputLength: 20_000_000 }));
  check('Word: equations are Word’s own', count(xml, '<m:oMath>') === 3 && count(xml, '<m:oMathPara>') === 1 && xml.includes('<m:nary>'), count(xml, '<m:oMath>'));
  check('Word: pictures for three drawings and one formula, each with its source as alt text',
    count(xml, '<w:drawing>') === 4 && /descr="Diagram: flowchart LR/.test(xml) && /descr="Formula: /.test(xml), count(xml, '<w:drawing>'));
  check('Word: the table header repeats', count(xml, '<w:tblHeader/>') === 1 && count(xml, '<w:tblHeader') === 1);
  check('Word: one broken diagram is printed as its text', word.missing === 1 && docxText(word.data).text.includes('This one is broken'), word.missing);
  check('Word: Chinese has its own font', new TextDecoder().decode(readZipEntry(word.data, 'word/styles.xml',
    { maxEntries: 1000, maxOutputLength: 20_000_000 })).includes('w:eastAsia="Microsoft YaHei"'));

  const office = (format: 'pptx' | 'xlsx', spec: string) => makeDocument({ ...job(format, spec) }, { dist });
  const limits = { maxEntries: 1000, maxOutputLength: 20_000_000 };
  const [slides, sheets] = await Promise.all([office('pptx', readFileSync(option('slides'), 'utf8')), office('xlsx', readFileSync(option('sheets'), 'utf8'))]);
  writeFileSync(join(out, 'sample.pptx'), slides.data);
  writeFileSync(join(out, 'sample.xlsx'), sheets.data);
  const read = (data: Buffer, name: string) => new TextDecoder().decode(readZipEntry(data, name, limits));
  const deck = Array.from({ length: 10 }, (_, index) => read(slides.data, 'ppt/slides/slide' + (index + 1) + '.xml'));
  check('PowerPoint: ten slides', count(read(slides.data, 'ppt/presentation.xml'), '<p:sldId ') === 10);
  check('PowerPoint: titles are titles', deck.filter(slide => slide.includes('type="title"')).length === 10);
  check('PowerPoint: a paragraph has its properties once', !deck.some(slide => /<\/a:r><a:pPr/.test(slide)));
  check('PowerPoint: charts stay charts', ['lineChart', 'barChart', 'pieChart'].every((kind, index) => read(slides.data, 'ppt/charts/chart' + (index + 1) + '.xml').includes('<c:' + kind + '>')));
  check('PowerPoint: Chinese has its own font', deck[8].includes('上层水池') && deck[8].includes('<a:ea typeface="Microsoft YaHei"'));
  check('PowerPoint: notes are kept', read(slides.data, 'ppt/notesSlides/notesSlide1.xml').includes('Welcome everyone'));
  check('Excel: three sheets', count(read(sheets.data, 'xl/workbook.xml'), '<sheet ') === 3 && read(sheets.data, 'xl/workbook.xml').includes('fullCalcOnLoad="1"'));
  check('Excel: formulas stay formulas', read(sheets.data, 'xl/worksheets/sheet1.xml').includes('<f>SUM(D2:D5)</f>')
    && read(sheets.data, 'xl/worksheets/sheet3.xml').includes('<f>_xlfn.XLOOKUP(&quot;Ferry&quot;,Costs!A2:A5,Costs!D2:D5)</f>') && read(sheets.data, 'xl/worksheets/sheet3.xml').includes('<f>Costs!D6</f>'));
  check('Excel: dates and money', /<v>46083<\/v>/.test(read(sheets.data, 'xl/worksheets/sheet2.xml')) && read(sheets.data, 'xl/styles.xml').includes('yyyy-mm-dd'));
  const wrong = await office('xlsx', '{"sheets":[{"name":"A","columns":["x"],"rows":[["=NOPE()"]]}]}').then(() => 'made', () => 'refused');
  check('Excel: a wrong formula makes no file', wrong === 'refused');

  // A hostile document gets no script, no page but its own, and no window that stays.
  const hostile = await makeDocument(job('pdf', '<img src="https://example.com/x.png" onerror="document.body.textContent=1">\n\nStill here.\n\n'
    + '[link](javascript:alert(1)) ![pic](https://example.com/y.png)\n\n$\\href{javascript:alert(1)}{x}$ $\\includegraphics{https://example.com/z.png}$\n\n</pre><script>document.body.textContent=1</script>'), { dist });
  const hostileFile = await getDocumentProxy(new Uint8Array(hostile.data));
  check('Hostile text stays text', (await extractText(hostileFile, { mergePages: true })).text.includes('Still here.'));
  check('Hostile links are gone', !(await (await hostileFile.getPage(1)).getAnnotations()).length);
  const slow = await makeDocument(job('pdf'), { dist, timeout: 1 }).then(() => 'made', (error: Error) => error.message);
  check('A file that takes too long stops', slow.startsWith('Pagoda couldn’t make this file.'), slow);
  check('No window is left', BrowserWindow.getAllWindows().length === 0);
}
void app.whenReady().then(run).catch(error => { console.error(error); failed++; }).then(() => app.exit(failed ? 1 : 0));
