import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import Deck from 'pptxgenjs';
import { runs, type Chart, type Item, type Slide } from './spec';

type Page = ReturnType<Deck['addSlide']>;
/** The name of the deck, its fonts and the word for a chart, in the owner's language. */
export interface Look { title: string; font: string; asianFont: string; chart: string }

const ink = '15181B', quiet = '5F666E', line = 'C9CDD2', tint = 'F1F3F4', accent = '0B5CAD';
/** The same colors, in the same order, as the charts in a chat on a light background (src/diagram/chart-view.ts). */
const colors = ['257DE0', 'F47230', '00B894', 'F2A600', 'EE7FAC', '008A17', '6A4CE2', 'EC4647'];
/** Inches, on a slide of 13.33 by 7.5. */
const left = .75, wide = 11.83, top = 1.9, high = 4.8;

/** About how many lines a text takes. A Chinese, Japanese or Korean character is as wide as it is high, a Latin one about half. */
function lines(text: string, size: number, width: number): number {
  const room = width * 72 / size;
  return text.split('\n').reduce((sum, part) => {
    let used = 0;
    for (const letter of part) used += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-｠]|\p{Extended_Pictographic}/u.test(letter) ? 1 : .54;
    return sum + Math.max(1, Math.ceil(used / room));
  }, 0);
}
/** Text for a placeholder, which would otherwise keep the size of its master. */
const sized = (text: string, fontSize: number) => [{ text: text || ' ', options: { fontSize } }];
const itemSize = (size: number, level: number) => Math.max(12, size - 2 * level);
const listHeight = (items: Item[], size: number, width: number) => items.reduce((sum, item) => {
  const own = itemSize(size, item.level);
  return sum + (lines(item.text, own, width - .35 * (item.level + 1)) * own * 1.2 + size * .4) / 72;
}, 0);
/** The largest of these sizes at which every list fits, or the smallest one. */
const fitting = (lists: Item[][], width: number, height: number, sizes = [22, 20, 18, 16]) =>
  sizes.find(size => lists.every(items => listHeight(items, size, width) <= height)) ?? sizes[sizes.length - 1];

/** Cuts a list that is too long for one slide. A point stays with the points below it where that is possible. */
function pages(items: Item[], width: number, height: number): Item[][] {
  const size = fitting([items], width, height), found: Item[][] = [];
  let page: Item[] = [];
  for (const item of items) {
    if (page.length && listHeight([...page, item], size, width) > height) {
      const first = page.map(before => before.level).lastIndexOf(0);
      const moved = item.level > 0 && first > 0 ? page.splice(first) : [];
      found.push(page);
      page = moved;
    }
    page.push(item);
  }
  return page.length ? [...found, page] : found;
}

const spans = (text: string, options: Record<string, unknown>) => {
  const parts = runs(text);
  return parts.map((part, index) => ({ text: part.text, options: { ...(part.bold && { bold: true }), ...(index === 0 && options), ...(index === parts.length - 1 && { breakLine: true }) } }));
};
const listed = (items: Item[], size: number) => items.flatMap(item => {
  const own = { fontSize: itemSize(size, item.level) };
  return spans(item.text, { ...own, bullet: { indent: 18 }, indentLevel: item.level, paraSpaceAfter: size * .4 }).map(part => ({ ...part, options: { ...own, ...part.options } }));
});

/** Makes a PowerPoint file. Text, tables and charts are PowerPoint's own, so all of them can be edited. */
export async function makeSlides(slides: Slide[], { title, font, asianFont, chart: chartName }: Look): Promise<Uint8Array> {
  const deck = new Deck();
  deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  deck.subject = '';
  deck.author = deck.company = 'Pagoda';
  deck.theme = { headFontFace: font, bodyFontFace: font };
  const slideNumber = { x: 11.98, y: 6.95, w: .6, h: .3, align: 'right' as const, fontFace: font, fontSize: 11, color: quiet };
  const place = { margin: 0, fontFace: font, color: ink };
  deck.defineSlideMaster({ title: 'Opening', background: { color: 'FFFFFF' }, objects: [
    { rect: { x: left, y: 4.2, w: .9, h: .06, fill: { color: accent } } },
    { placeholder: { options: { ...place, name: 'title', type: 'title', x: left, y: 2.2, w: wide, h: 1.8, fontSize: 44, bold: true, align: 'left', valign: 'bottom' }, text: '' } },
    { placeholder: { options: { ...place, name: 'body', type: 'body', x: left, y: 4.5, w: wide, h: 1.4, fontSize: 22, color: quiet, align: 'left', valign: 'top' }, text: '' } },
  ] });
  deck.defineSlideMaster({ title: 'Content', background: { color: 'FFFFFF' }, slideNumber, objects: [
    { placeholder: { options: { ...place, name: 'title', type: 'title', x: left, y: .55, w: wide, h: 1, fontSize: 30, bold: true, align: 'left', valign: 'middle' }, text: '' } },
  ] });

  function content(slide: Slide, number: number): Page {
    const page = deck.addSlide({ masterName: 'Content' });
    const name = number ? slide.title + ' (' + (number + 1) + ')' : slide.title;
    const size = [30, 26, 22, 18].find(value => lines(name, value * 1.12, wide) * value * 1.2 / 72 <= (slide.subtitle && !number ? .62 : 1)) ?? 16;
    page.addText(sized(name, size), { placeholder: 'title' });
    if (slide.subtitle && !number) page.addText(slide.subtitle, { ...place, x: left, y: 1.36, w: wide, h: .35, fontSize: 16, color: quiet, valign: 'middle', fit: 'shrink' });
    if (slide.notes && !number) page.addNotes(slide.notes);
    return page;
  }
  const list = (page: Page, items: Item[], size: number, x: number, w: number, y = top, h = high) =>
    page.addText(listed(items, size), { ...place, x, y, w, h, valign: 'top', align: 'left', fit: 'shrink' });

  for (const slide of slides) {
    const { body } = slide;
    if (body.is === 'title' || body.is === 'section') {
      const page = deck.addSlide({ masterName: 'Opening' });
      page.addText(sized(slide.title, [44, 36, 30, 24].find(size => lines(slide.title, size * 1.12, wide) * size * 1.2 / 72 <= 1.7) ?? 20), { placeholder: 'title' });
      page.addText(sized(slide.subtitle, [22, 18, 16].find(size => lines(slide.subtitle, size, wide) * size * 1.2 / 72 <= 1.4) ?? 14), { placeholder: 'body' });
      if (slide.notes) page.addNotes(slide.notes);
    } else if (body.is === 'bullets') {
      const parts = pages(body.items, wide, high), size = fitting(parts, wide, high);
      parts.forEach((items, number) => list(content(slide, number), items, size, left, wide));
    } else if (body.is === 'columns') {
      const gap = .5, width = (wide - gap * (body.columns.length - 1)) / body.columns.length;
      const heads = body.columns.some(column => column.heading), y = heads ? top + .6 : top, height = heads ? high - .6 : high;
      const parts = body.columns.map(column => pages(column.items, width, height)), size = fitting(parts.flat(), width, height);
      for (let number = 0; number < Math.max(1, ...parts.map(part => part.length)); number++) {
        const page = content(slide, number);
        body.columns.forEach((column, index) => {
          const x = left + index * (width + gap);
          if (column.heading) page.addText(column.heading, { ...place, x, y: top, w: width, h: .45, fontSize: 20, bold: true, color: accent, valign: 'middle', fit: 'shrink' });
          if (parts[index][number]) list(page, parts[index][number], size, x, width, y, height);
        });
      }
    } else if (body.is === 'table') {
      const all = [body.header, ...body.rows], share = body.header.map((_, column) => Math.min(40, Math.max(6, ...all.map(row => row[column].length))));
      const total = share.reduce((sum, value) => sum + value, 0), colW = share.map(value => wide * value / total);
      const tall = (row: string[], size: number) => (Math.max(...row.map((cell, column) => lines(cell, size, colW[column] - .24))) * size * 1.2 + 12) / 72;
      const size = [16, 14, 12].find(value => all.reduce((sum, row) => sum + tall(row, value), 0) <= high) ?? 12;
      const parts: string[][][] = [[]];
      let used = tall(body.header, size);
      for (const row of body.rows) {
        if (parts[parts.length - 1].length && used + tall(row, size) > high) { parts.push([]); used = tall(body.header, size); }
        parts[parts.length - 1].push(row);
        used += tall(row, size);
      }
      // A column of numbers lines up on the right.
      const right = body.header.map((_, column) => body.rows.every(row => /^(?:[^\p{L}\d]{0,3}\d[\d.,\s]*\s?(?:%|\p{Sc}|°?\p{L}{0,3})|[-–—]?)$/u.test(row[column])) && body.rows.some(row => row[column]));
      const cell = (text: string, column: number, head: boolean) => ({ text: runs(text).map(run => ({ text: run.text, options: { bold: head || run.bold } })),
        options: { align: right[column] ? 'right' as const : 'left' as const, ...(head && { fill: { color: tint } }) } });
      parts.forEach((rows, number) => content(slide, number).addTable([body.header.map((text, column) => cell(text, column, true)),
        ...rows.map(row => row.map((text, column) => cell(text, column, false)))], {
        x: left, y: top, w: wide, colW, rowH: [body.header, ...rows].map(row => tall(row, size)), fontFace: font, fontSize: size, color: ink, valign: 'middle', margin: [.08, .12, .08, .12],
        border: { type: 'solid', pt: .75, color: line } }));
    } else if (body.is === 'chart') {
      const page = content(slide, 0), beside = body.items.length > 0, width = beside ? 7.4 : wide;
      addChart(page, body.chart, { x: left, y: top, w: width, h: high, altText: chartName + ': ' + slide.title }, font);
      if (beside) {
        const room = wide - width - .4, parts = pages(body.items, room, high);
        list(page, parts[0], fitting([parts[0]], room, high), left + width + .4, room);
        parts.slice(1).forEach((items, number) => list(content(slide, number + 1), items, 20, left, wide));
      }
    } else if (body.is === 'quote') {
      const page = content(slide, 0), size = [32, 28, 24, 20].find(value => lines(body.text, value, wide - .6) * value * 1.3 / 72 <= 3.4) ?? 16;
      page.addShape('rect', { x: left, y: 2.2, w: .06, h: 3.4, fill: { color: accent } });
      page.addText(body.text, { ...place, x: left + .4, y: 2.2, w: wide - .6, h: 3.4, fontSize: size, valign: 'middle', align: 'left' });
      if (body.by) page.addText(body.by, { ...place, x: left + .4, y: 5.75, w: wide - .6, h: .5, fontSize: 18, color: quiet, valign: 'middle', align: 'left' });
    }
  }
  return tidy(await deck.write({ outputType: 'uint8array' }) as Uint8Array, asianFont);
}

/** pptxgenjs puts a few parts where the file format doesn't allow them, and has no setting for the font of Asian text. */
function tidy(deck: Uint8Array, asianFont: string): Uint8Array {
  const files = unzipSync(deck);
  for (const name of Object.keys(files)) {
    if (!name.endsWith('.xml')) continue;
    let xml = strFromU8(files[name]).replace(/<a:ea typeface="[^"]+"/g, '<a:ea typeface="' + asianFont + '"');
    if (name.startsWith('ppt/slides/')) {
      // A paragraph has one set of properties, before its text. The library repeats it for each piece of text.
      xml = xml.replace(/<\/a:r><a:pPr(?:[^>]*\/>|[^]*?<\/a:pPr>)/g, '</a:r>');
    } else if (name === 'ppt/presentation.xml') {
      const notes = /<p:notesMasterIdLst>.*?<\/p:notesMasterIdLst>/.exec(xml)?.[0] ?? '';
      xml = xml.replace(notes, '').replace('</p:sldMasterIdLst>', '</p:sldMasterIdLst>' + notes);
    } else if (name.startsWith('ppt/charts/')) {
      xml = xml.replace(/(<c:varyColors val="\d"\/>)\s*(<c:grouping val="\w+"\/>)/g, '$2$1').replace(/<c:lineChart>(?!\s*<c:grouping)/g, '$&<c:grouping val="standard"/>')
        .replace(/<c:(line|area)Chart>[^]*?<\/c:\1Chart>/g, chart => chart.replace(/\s*<c:invertIfNegative val="0"\/>/g, '')
          .replace(/(<c:dLbls>(?:(?!<\/c:dLbls>)[^])*<\/c:dLbls>)(<c:marker>[^]*?<\/c:marker>)/g, '$2$1'))
        .replace(/((?:<c:axId val="\d+"\/>){2})<c:axId val="\d+"\/>/g, '$1');
    }
    files[name] = strToU8(xml);
  }
  return zipSync(files);
}

function addChart(page: Page, { type, labels, series }: Chart, at: { x: number; y: number; w: number; h: number; altText: string }, font: string): void {
  const round = type === 'pie' || type === 'doughnut', kind = { column: 'bar', bar: 'bar', line: 'line', area: 'area', pie: 'pie', doughnut: 'doughnut' }[type] as 'bar';
  const face = { catAxisLabelFontFace: font, valAxisLabelFontFace: font, legendFontFace: font, dataLabelFontFace: font };
  page.addChart(kind, series.map(part => ({ name: part.name, labels, values: part.values as number[] })), {
    ...at, ...face, chartColors: round ? labels.map((_, index) => colors[index % colors.length]) : colors.slice(0, series.length),
    ...(kind === 'bar' && { barDir: type === 'bar' ? 'bar' as const : 'col' as const, barGapWidthPct: 60 }),
    // The first row on top, as in a table. The library's types leave this value out.
    ...(type === 'bar' && { catAxisOrientation: 'maxMin' as 'minMax' }),
    ...(type === 'line' && { lineSize: 2.5, lineDataSymbolSize: 7 }), ...(type === 'area' && { chartColorsOpacity: 60 }),
    ...(round ? { showPercent: true, showLeaderLines: false, dataLabelColor: ink, dataLabelFontSize: 13, ...(type === 'pie' && { dataLabelPosition: 'outEnd' as const }), dataBorder: { pt: 1, color: 'FFFFFF' }, ...(type === 'doughnut' && { holeSize: 55 }) }
      : { showValue: false, catAxisLabelColor: quiet, valAxisLabelColor: quiet, catAxisLabelPos: 'low' as const, catAxisLabelFontSize: 13, valAxisLabelFontSize: 13, valAxisLineShow: false,
        valGridLine: { color: 'E4E7EA', size: .75 }, catGridLine: { style: 'none' as const } }),
    showLegend: round || series.length > 1, legendPos: round ? 'r' : 't', legendFontSize: 13, legendColor: ink,
  });
}
