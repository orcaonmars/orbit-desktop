import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { officeSpec, replyParts, withoutTags } from '../src/docgen/reply';
import { documentPage } from '../src/main/document-page';
import { defaultReplyStyle } from '../src/main/system-prompt';
import { readFormula } from '../src/office/formula';
import { readJson } from '../src/office/json';
import { asMarkdown, readSpec, SpecError, type OfficeKind, type Spec } from '../src/office/spec';
import DocumentReply from '../src/ui/document-reply';
import { speakable } from '../src/ui/speech';

const deck = readFileSync('test/fixtures/office-slides.json', 'utf8'), book = readFileSync('test/fixtures/office-sheets.json', 'utf8');
const problems = (kind: OfficeKind, value: unknown) => {
  try { readSpec(kind, typeof value === 'string' ? value : JSON.stringify(value)); return []; } catch (error) { return (error as SpecError).problems; }
};
const slides = (...list: unknown[]) => (readSpec('slides', JSON.stringify({ slides: list })) as Extract<Spec, { kind: 'slides' }>).slides;
const sheet = (rows: unknown[][], columns: unknown[] = ['A', 'B', 'C']) => ({ sheets: [{ name: 'One', columns, rows }] });
const cells = (rows: unknown[][], columns?: unknown[]) => (readSpec('sheets', JSON.stringify(sheet(rows, columns))) as Extract<Spec, { kind: 'sheets' }>).sheets[0].rows;
const formula = (text: string) => readFormula(text, name => ['One', 'Q1 plan', 'It\'s'].find(sheet => sheet.toLowerCase() === name.toLowerCase())).text;

describe('JSON from a model', () => {
  it('is mended where the meaning is clear', () => {
    expect(readJson('```json\n{"a":[1,2,],}\n```')).toEqual({ a: [1, 2] });
    expect(readJson('{"a":"one\ntwo\tthree, ]"}')).toEqual({ a: 'one\ntwo\tthree, ]' });
    expect(readJson('{"a":[{"b":1},{"b":"cut o')).toEqual({ a: [{ b: 1 }, { b: 'cut o' }] });
    expect(readJson('{"a":[1,2}')).toEqual({ a: [1, 2] });
    expect(readJson('{"a":"\\"x\\\\"}')).toEqual({ a: '"x\\' });
    expect(() => readJson('{a:1}')).toThrow();
  });
});

describe('a formula', () => {
  it('is written the way the file needs it', () => {
    expect(formula('=sum(b2:B9)')).toBe('SUM(B2:B9)');
    expect(formula('=IF(A1>=2;"a;""b""";-A2%)')).toBe('IF(A1>=2,"a;""b""",-A2%)');
    expect(formula("='q1 plan'!$A$1+One!B2*'It''s'!C3")).toBe("'Q1 plan'!$A$1+One!B2*'It''s'!C3");
    expect(formula('=XLOOKUP(A1,B:B,$C:$C)&TEXT(LOG10(A2),"0.0")')).toBe('_xlfn.XLOOKUP(A1,B:B,$C:$C)&TEXT(LOG10(A2),"0.0")');
    expect(formula('=SUM(2:4)+SUM($2:$4)+1.5e3+TODAY()+TRUE')).toBe('SUM(2:4)+SUM($2:$4)+1.5e3+TODAY()+TRUE');
    expect(formula('=IF(A1,,0)')).toBe('IF(A1,,0)');
  });
  it('is refused when Excel couldn’t open it, or when it reaches outside the file', () => {
    for (const text of ['=', '=SUM(A1', '=A1+', '=A1 B2', '=)', '=Other!A1', '=NOPE(1)', '=name', '=ROUND(1)', '=XFE1', '=A1048577', '=A', '={1,2}', '="a', '=SUM(A1:B)', '=A1:', '=PI(1)',
      '=WEBSERVICE("https://a.example")', '=HYPERLINK("https://a.example")', '=IMAGE("https://a.example")', '=cmd|\'/c calc\'!A1', '=[Book2.xlsx]One!A1', "='C:\\[Book2.xlsx]One'!A1",
      '=INDIRECT("A1")', '=CALL("a","b")', '=RTD("a")', '=EXEC("a")', '=' + '('.repeat(500) + '1' + ')'.repeat(500)]) expect(() => formula(text), text).toThrow();
  });
});

describe('a deck', () => {
  it('is read whole', () => {
    const spec = readSpec('slides', deck) as Extract<Spec, { kind: 'slides' }>;
    expect(spec.slides.map(slide => slide.body.is)).toEqual(['title', 'bullets', 'columns', 'section', 'chart', 'chart', 'chart', 'table', 'bullets', 'quote']);
    expect(asMarkdown(spec)).toMatchSnapshot();
  });
  it('is mended where a model was close', () => {
    expect(slides({ title: 'A', bullets: ['- one', ['two', ['three', ['four']]], { text: 'five', level: 1 }] })[0].body).toEqual({ is: 'bullets', items: [
      { text: 'one', level: 0 }, { text: 'two', level: 1 }, { text: 'three', level: 2 }, { text: 'four', level: 2 }, { text: 'five', level: 1 }] });
    // Two things that don't fit side by side go on two slides.
    expect(slides({ title: 'A', notes: 'n', bullets: ['one'], table: [['x', 'y'], [1]] })).toMatchObject([{ notes: 'n', body: { is: 'bullets' } },
      { title: 'A', notes: '', body: { is: 'table', header: ['x', 'y'], rows: [['1', '']] } }]);
    expect(slides({ title: 'A', chart: { type: 'Donut', labels: ['a', 'b'], series: { values: ['1,200', 2] } } })[0].body).toMatchObject({ chart: { type: 'doughnut', series: [{ name: 'Series 1', values: [1200, 2] }] } });
    expect(readSpec('slides', '[{"title":"A"}]')).toMatchObject({ slides: [{ title: 'A' }] });
  });
  it('says what is wrong, slide by slide', () => {
    expect(problems('slides', '{"slides":[}{')[0]).toMatch(/^(?:The JSON can’t be read|There is no list)/);
    expect(problems('slides', { pages: [] })).toEqual(['There is no list named “slides”.']);
    expect(problems('slides', { slides: [{ title: 'A', chart: { labels: ['a', 'b'], series: [{ values: [1] }] } }, {}, 7, { title: 'D', chart: { type: 'pie', labels: ['a'], series: [{ values: [-1] }] } }] })).toEqual([
      'Slide 1 has a chart with a series that doesn’t have one value for each label.', 'Slide 2 has no title and nothing on it.', 'Slide 3 is not an object.', 'Slide 4 has a pie chart that needs one series without negative values.']);
    expect(problems('slides', { slides: Array.from({ length: 101 }, () => ({ title: 'A' })) })).toHaveLength(1);
  });
});

describe('a workbook', () => {
  it('is read whole', () => {
    const spec = readSpec('sheets', book);
    expect(asMarkdown(spec)).toMatchSnapshot();
    expect(asMarkdown(spec, 2)).toContain('… +3');
  });
  it('reads each cell by the format of its column', () => {
    expect(cells([['2026-01-31', '1,200.50', '12.5%'], ['2026-02-31', 'n/a', 0.25], ['=A2', true, null]],
      [{ header: 'A', format: 'date' }, { header: 'B', format: 'money:EUR' }, { header: 'C', format: 'percent' }])).toEqual([
      [{ date: '2026-01-31' }, 1200.5, 0.125], ['2026-02-31', 'n/a', 0.25], [{ formula: 'A2' }, true, null]]);
    // Text stays text, so an article number keeps its zeros and a formula in a text column is only shown.
    expect(cells([['007', '=B2', '@x']], [{ header: 'A' }, { header: 'B', format: 'text' }])).toEqual([['007', '=B2', '@x']]);
  });
  it('gets names that Excel takes, and its formulas follow them', () => {
    const spec = readSpec('sheets', JSON.stringify({ sheets: [{ name: 'Costs: 2026/27 [all of them, all year]', columns: ['A'], rows: [[1]] }, { name: 'History', columns: ['A'], rows: [["='Costs: 2026/27 [all of them, all year]'!A2"]] },
      { name: 'history', columns: ['A'], rows: [] }] })) as Extract<Spec, { kind: 'sheets' }>;
    const names = spec.sheets.map(item => item.name);
    expect(names).toEqual(['Costs 2026 27 all of them, all', 'History 2', 'history 3']);
    expect(spec.sheets[1].rows[0][0]).toEqual({ formula: "'" + names[0] + "'!A2" });
  });
  it('names the cell that is wrong', () => {
    expect(problems('sheets', sheet([[1, 2, '=NOPE(A2)'], [{ a: 1 }]]))).toEqual(['Cell C2 of “One”: The function NOPE can’t be used here.', 'Cell A3 of “One”: A cell holds text, a number, true, false or null.']);
  });
  it('finds a formula that uses its own result', () => {
    expect(problems('sheets', sheet([[1], [2], ['=SUM(A2:A4)']]))).toEqual(['Cell A4 of “One” uses its own result.']);
    expect(problems('sheets', sheet([['=B2', '=C2', '=A2+1']]))).toHaveLength(1);
    expect(problems('sheets', sheet([['=B2', '=C2', '=A3+1'], [1]]))).toEqual([]);
    const running = Array.from({ length: 2000 }, (_, row) => [row, '=A' + (row + 2) + '*2', '=SUM(B$2:B' + (row + 2) + ')']), start = performance.now();
    expect(problems('sheets', sheet(running))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('decks and workbooks in a reply', () => {
  const reply = 'Here it is.\n\n<slides title="Pools">\n' + deck + '\n</slides>\n\n<sheets>' + book + '</sheets>';
  it('are taken out of the words around them', () => {
    expect(replyParts(reply).map(part => part.kind)).toEqual(['text', 'slides', 'sheets']);
    expect(replyParts('<slides title="A">{"slides":[{"title":"</pdf>"}]}</slides> x')).toMatchObject([{ kind: 'slides', title: 'A', text: '{"slides":[{"title":"</pdf>"}]}', complete: true }, { text: 'x' }]);
    expect(replyParts('`<sheets>`')).toEqual([{ kind: 'text', text: '`<sheets>`' }]);
  });
  it('are Markdown in a saved chat, and silent when read aloud', () => {
    expect(withoutTags(reply)).toMatch(/^Here it is\.\n\n# Pools\n\n## 1\. Tide pools of the north shore/);
    expect(withoutTags('<slides>{oops}</slides>')).toBe('```json\n{oops}\n```');
    expect(speakable('One.\n\n<slides title="A">{"slides":[]}</slides>\n\nTwo.')).toBe('One.\n\nTwo.'.replace('\n\n', '\n'));
  });
  it('are cards that save as their own kind', () => {
    const html = renderToStaticMarkup(<DocumentReply text={reply} make={() => undefined}/>);
    for (const text of ['<strong>Pools</strong>', '10 slides', '3 sheets', '>Save as PowerPoint</button>', '>Save as Excel</button>', '<summary>Contents</summary>']) expect(html).toContain(text);
    const writing = renderToStaticMarkup(<DocumentReply text={'<slides title="A">{"slides":[{"ti'} streaming make={() => undefined}/>);
    expect(writing).toContain('Writing');
    expect(writing).not.toContain('<button');
  });
  it('say what is wrong and offer to ask for a corrected version', () => {
    const asked: string[] = [];
    const html = renderToStaticMarkup(<DocumentReply text={'<sheets title="Costs">{"sheets":[{"name":"A","columns":["x"],"rows":[["=A2"]]}]}</sheets>'} make={() => undefined} fix={text => asked.push(text)}/>);
    expect(html).toContain('This spreadsheet has a mistake.');
    expect(html).toContain('Cell A2 of “A” uses its own result.');
    expect(html).toContain('>Fix spreadsheet</button>');
    expect(html).not.toContain('Save as Excel');
  });
  it('are read once for each text', () => expect(officeSpec('slides', deck)).toBe(officeSpec('slides', deck)));
  it('are taught to the model with a shape that Pagoda reads', () => {
    expect(defaultReplyStyle).toContain('<slides title="Short title"> and </slides>');
    expect(defaultReplyStyle).toContain('<sheets title="Short title"> and </sheets>');
  });
  it('are made on a page that loads nothing', () => {
    const { body, csp } = documentPage({ format: 'pptx', title: 'A', markdown: '</pre><script>a()</script>', words: { diagram: '', chart: '', formula: '' } }, ['let a']);
    expect(csp).toContain("default-src 'none'");
    expect(body.match(/<script\b/gi)).toHaveLength(1);
  });
});
