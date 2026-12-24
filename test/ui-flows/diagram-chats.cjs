// Sample chats for the diagram flow: one good reply with math, then text that tries to break out of the drawing.
const outside = 'https://outside.invalid/';
const hostile = {
  'Script in a label': 'flowchart LR\n  A["<script>window.hit=1</script><img src=x onerror=window.hit=1>"] --> B["<svg onload=window.hit=1>"]\n  B --> C["<iframe srcdoc=\'<script>parent.hit=1</script>\'></iframe>"]',
  'Script links': 'flowchart LR\n  A[One] --> B[Two]\n  click A "javascript:window.hit=1"\n  click B href "java&#115;cript:window.hit=1" _blank',
  'Click handlers': 'flowchart LR\n  A[One] --> B[Two]\n  click A call alert()\n  click B alert "tip"',
  'Web links': 'flowchart LR\n  A[One] --> B["`[a link](' + outside + 'l)`"]\n  click A "' + outside + 'a" _blank\n  click B "page.html" _top',
  'Settings in the text': '---\nconfig:\n  securityLevel: loose\n  htmlLabels: true\n  themeCSS: "@import url(' + outside + 'a.css);"\n---\n%%{init: {"securityLevel":"loose","secure":[],"maxTextSize":9999999,"startOnLoad":true,"theme":"forest","fontFamily":"x;src:url(' + outside + 'f)","flowchart":{"htmlLabels":true},"themeCSS":"*{background:url(' + outside + 'b)}"}}%%\nflowchart LR\n  A["<b onclick=window.hit=1>One</b>"] --> B[Two]\n  click A "' + outside + 'c"',
  'Outside pictures': 'flowchart LR\n  A@{ img: "' + outside + 'a.png", label: "One", w: 60, h: 60 } --> B["![pic](' + outside + 'b.png)"]\n  B --> C["<img src=' + outside + 'c.png>"]',
  'Styles that load': 'flowchart LR\n  A[One] --> B[Two]\n  style A fill:url(' + outside + 's)\n  classDef far fill:#fff,background-image:url(' + outside + 'd)\n  class B far',
  'Closing the page': 'flowchart LR\n  A["</pre></script><script>window.hit=1</script>"] --> B[Two]',
  'Not a diagram': 'hello <img src=' + outside + 'n.png onerror=window.hit=1>',
};
const huge = {
  'Too much text': 'flowchart LR\n' + '  A --> B\n'.repeat(6000),
  'Too many lines': 'flowchart LR\n  ' + Array.from({ length: 90 }, (_, i) => 'a' + i).join(' & ') + ' --> ' + Array.from({ length: 90 }, (_, i) => 'b' + i).join(' & '),
};
const slow = { 'Never ends': 'flowchart LR\n  A[Never finishes] --> B[Two]' };
const fence = '`'.repeat(3);
const chat = (title, text, index) => ({ id: 'd' + index, title, updated: 1000 - index, mode: 'chat', steps: [], messages: [
  { id: 'q' + index, role: 'user', text: 'Draw it.' }, { id: 'a' + index, role: 'assistant', status: 'done', text }] });
const block = text => fence + 'mermaid\n' + text + '\n' + fence;
const all = { ...hostile, ...huge, ...slow };
// The same samples as the unit tests, and one mistake with a place to point at.
const read = name => require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../fixtures', name), 'utf8').replace(/\r/g, '').trim();
const samples = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../fixtures/drawings.md'), 'utf8').replace(/\r/g, '');
const mistake = 'flowchart LR\n  A[Start --> B';
const hostileChart = JSON.stringify({ data: { values: [{ a: 'One <img src=x onerror=window.hit=1>', b: 2 }, { a: 'Two', b: 5 }] }, usermeta: { embedOptions: { actions: true } },
  layer: [{ mark: 'bar', encoding: { x: { field: 'a' }, y: { field: 'b', type: 'quantitative' }, href: { value: outside + 'h' } } },
    { mark: { type: 'image', url: outside + 'i.png', width: 20, height: 20 }, encoding: { x: { field: 'a' }, y: { field: 'b', type: 'quantitative' } } }] });
module.exports = { hostileChart, mistake, hostile, huge, slow, diagramChats: diagramSample => [
  chat('Tide pools', 'The mean depth is:\n\n$$\n\\bar{d} = \\frac{1}{n}\\sum_{i=1}^{n} d_i\n$$\n\n' + block(diagramSample), 0),
  ...Object.entries(all).map(([title, text], index) => chat(title, block(text), index + 1)),
  chat('Every sample', samples, 100),
  chat('A mistake', 'Here it is.\n\n' + block(mistake), 101),
  chat('Cut off', 'Here it is.\n\n' + fence + 'mermaid\nflowchart LR\n  A --> B', 102),
  chat('A talk', 'Your talk and its budget are ready.\n\n<slides title="Tide pools">\n' + read('office-slides.json') + '\n</slides>\n\n<sheets title="Budget">\n' + read('office-sheets.json')
    + '\n</sheets>\n\n<sheets title="Plan">{"sheets":[{"name":"Plan","columns":["Cost"],"rows":[["=SUM(A1:A2)"]]}]}</sheets>', 105),
  chat('A worksheet', 'Your worksheet is ready.\n\n<pdf title="Tide pool worksheet">\n# Tide pool worksheet\n\n1. Which pool was the warmest?\n   **Answer:** Pool D\n</pdf>\n\nCheck question 1.', 104),
  chat('Hostile chart', fence + 'chart\n' + hostileChart + '\n' + fence, 103),
] };
