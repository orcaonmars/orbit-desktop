import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatFileName, chatMarkdown } from '../src/chat-export';
import { documentHtml } from '../src/docgen/html';
import { languageOf } from '../src/docgen/language';
import { replyParts, titleOf, withoutTags } from '../src/docgen/reply';
import { documentWord } from '../src/docgen/word';
import { documentPage, drawingsIn } from '../src/main/document-page';
import { docxText } from '../src/main/docx';
import { defaultReplyStyle } from '../src/main/system-prompt';
import { readZipEntry } from '../src/main/zip';
import type { Thread } from '../src/shared';
import DocumentReply from '../src/ui/document-reply';

const sample = (await readFile('test/fixtures/document-sample.md', 'utf8')).replace(/\r\n/g, '\n');
const words = { diagram: 'Diagram', chart: 'Chart', formula: 'Formula' };
const pixel = { png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), width: 900, height: 300 };
const part = (file: Uint8Array, name: string) => new TextDecoder().decode(readZipEntry(file, name, { maxEntries: 1000, maxOutputLength: 20_000_000 }));
const word = (markdown: string, heading?: string, drawn = true) => documentWord({ title: 'Tide pools', heading, markdown, words }, {
  drawing: async (_kind, source) => drawn && !source.includes('broken') ? pixel : undefined, formula: async () => drawn ? pixel : undefined });

describe('documents in a reply', () => {
  it('are taken out of the words around them', () => {
    expect(replyParts('Here it is.\n\n<pdf title="Fractions">\n# Fractions\n\n1. ½\n</pdf>\n\nCheck question 1.')).toEqual([
      { kind: 'text', text: 'Here it is.' }, { kind: 'document', title: 'Fractions', text: '# Fractions\n\n1. ½', complete: true }, { kind: 'text', text: 'Check question 1.' }]);
    expect(replyParts('<PDF title=“正文”>一</pdf> and <pdf>\n## Two\n\nMore</pdf >')).toMatchObject([
      { title: '正文', text: '一' }, { text: 'and' }, { title: 'Two', text: '## Two\n\nMore' }]);
    expect(replyParts('<pdf title="A">\n```markdown\n# A\n- one\n```\n</pdf>')).toMatchObject([{ text: '# A\n- one' }]);
  });
  it('are open until their closing tag arrives', () => {
    expect(replyParts('<pdf title="Long">\n# Long\n\nFirst')).toEqual([{ kind: 'document', title: 'Long', text: '# Long\n\nFirst', complete: false }]);
  });
  it('are not found in code or after a backslash', () => {
    for (const text of ['Write `<pdf title="x">` and `</pdf>`.', '```html\n<pdf title="x">y</pdf>\n```', '\\<pdf>x', 'No document.', '</pdf>', '~~~\n<pdf>\n']) {
      expect(replyParts(text)).toEqual([{ kind: 'text', text }]);
    }
    expect(replyParts('<pdf title="Guide">\n# Guide\n\n````markdown\n```html\n</pdf>\n```\n````\n\nDone.\n</pdf>')).toMatchObject([{ text: expect.stringMatching(/Done\.$/), complete: true }]);
  });
  it('stay quick in a reply full of backticks and tags', () => {
    const start = performance.now();
    replyParts('<pdf>'.repeat(5000) + '`'.repeat(3) + ' ` `` '.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(3000);
  });
  it('leave their words behind when the tags go', () => {
    expect(withoutTags('Intro\n<pdf title="A">\n# A\n</pdf>')).toBe('Intro\n\n# A');
    const thread = { title: 'T', messages: [{ id: '1', role: 'assistant', text: '<pdf title="A"># A</pdf>' }] } as unknown as Thread;
    expect(chatMarkdown(thread, withoutTags)).toBe('# T\n\n## Pagoda\n\n# A\n');
  });
  it('get a short title and a safe file name', () => {
    expect(titleOf('Some words\n\n## The **real** [title](https://a.example)')).toBe('The real title');
    expect(titleOf('- 😀'.padEnd(200, '😀'))).toBe('😀'.repeat(59) + '…');
    expect(titleOf('```\n```')).toBe('');
    expect(chatFileName('A/B: "C"', 'pdf')).toBe('A B C.pdf');
    expect(chatFileName('CON', 'docx', 'orbit-document')).toBe('orbit-document.docx');
  });
  it('are cards with their file actions, and say when they are not whole', () => {
    const html = renderToStaticMarkup(<DocumentReply text={'<pdf title="Pools & tides">\n# A'} canvas={() => undefined} make={() => undefined}/>);
    expect(html).toContain('<strong>Pools &amp; tides</strong><span class="muted">Cut off before its end</span>');
    for (const label of ['Canvas', 'Save as PDF', 'Save as Word']) expect(html).toContain('>' + label + '</button>');
    const writing = renderToStaticMarkup(<DocumentReply text={'<pdf title="A">\n# A'} streaming/>);
    expect(writing).toContain('Writing');
    expect(writing).not.toContain('<button');
  });
  it('are taught to the model', () => expect(defaultReplyStyle).toContain('<pdf title="Short title"> and </pdf>'));
});

describe('a printed document', () => {
  it('holds the whole sample', async () => expect(await documentHtml('Tide pools', sample)).toMatchSnapshot());
  it('adds its title only when there is none', async () => {
    expect(await documentHtml('A', 'Text')).toBe('<h1>A</h1>\n<p>Text</p>');
    expect(await documentHtml('A', '# B')).toBe('<h1>B</h1>');
    expect(await documentHtml(undefined, 'Text')).toBe('<p>Text</p>');
  });
  it('keeps no HTML, picture address or unsafe link', async () => {
    const html = await documentHtml(undefined, '<img src=x onerror=a()> ![Alt](https://a.example/b.png) [bad](javascript:a()) [file](file:///c:/x) [good](https://a.example)\n\n'
      + '<script>a()</script>\n\n$\\href{javascript:a()}{x}$ $\\includegraphics{https://a.example/c.png}$ $\\htmlStyle{background:url(https://a.example/d)}{x}$');
    expect(html.replace('<a href="https://a.example/">good</a>', '').replace(/ aria-label="[^"]*"/g, '')).not.toMatch(/<(?:img|script|a)\b|\s(?:src|href)=|url\(/);
    expect(html).toContain('<a href="https://a.example/">good</a>');
  });
  it('runs only known scripts and loads nothing', () => {
    const { body, csp } = documentPage({ format: 'pdf', title: '</title><b>', markdown: '</pre><script>a()</script>', words }, ['let a', 'let b']);
    expect(csp).toMatch(/^default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-[^']+' 'sha256-[^']+'; img-src data:; font-src data:; connect-src 'none';/);
    expect(body.match(/<script>/g)).toHaveLength(2);
    expect(body).toContain('<title>&lt;/title&gt;&lt;b&gt;</title>');
    expect(() => documentPage({ format: 'pdf', title: '', markdown: '', words }, ['"</script>"'])).toThrow();
  });
  it('asks only for the scripts it needs', () => {
    expect(drawingsIn(sample)).toEqual(['diagram', 'chart']);
    expect(drawingsIn('- one\n  ```mermaid\n  a\n  ```')).toEqual(['diagram']);
    expect(drawingsIn('Text about mermaid and `chart`.')).toEqual([]);
  });
  it('knows which Asian characters it holds', () => {
    expect(['Hello', '中文', '日本語のメモ', '한국어'].map(languageOf)).toEqual(['en', 'zh-CN', 'ja', 'ko']);
  });
});

describe('a Word document', () => {
  it('holds the whole sample', async () => {
    const file = await word(sample, 'Tide pools');
    // Word needs a number on each picture, bookmark and link. The library makes some of them up anew every time.
    const xml = part(file, 'word/document.xml').replace(/r:id="[^"]*"/g, 'r:id=""').replace(/(<wp:docPr id=)"[^"]*"/g, '$1""').replace(/r:embed="[^"]*"/g, 'r:embed=""');
    expect(xml.replace(/></g, '>\n<')).toMatchSnapshot();
    expect(part(file, 'word/footnotes.xml')).toContain('written');
    expect(docxText(file).text).toContain('潮池的水温在正午测量');
  });
  it('fits a wide picture on the page', async () => {
    expect(part(await word('```mermaid\na\n```'), 'word/document.xml')).toContain('<wp:extent cx="5715000" cy="1905000"/>');
  });
  it('prints what can’t be drawn as text', async () => {
    const text = docxText(await word('```mermaid\nflowchart\n```\n\n$\\utilde{abc}$', undefined, false)).text;
    expect(text).toContain('flowchart');
    expect(text).toContain('\\utilde{abc}');
  });
  it('starts a list at its own number, each on its own', async () => {
    const numbering = part(await word('3. three\n4. four\n\nText\n\n1. one'), 'word/numbering.xml');
    expect(numbering).toContain('<w:start w:val="3"/>');
    expect(numbering).toContain('<w:start w:val="1"/>');
  });
});
