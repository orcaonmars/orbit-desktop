import { nativeImage, type WebContents } from 'electron';
import type { AppData, Attachment, Message, Theme, Thread } from '../shared';
import { activePath, addChild, fromLinear } from '../tree';
import { defaultData } from './storage';
import { fixtureDocx } from './docx-fixture';
import type { AttachmentStore } from './attachments';

export const captureScreens = ['empty', 'chat', 'attachments', 'drop-overlay', 'canvas-code', 'canvas-preview',
  'project', 'temporary', 'compare', 'model-menu', 'settings-appearance', 'plan-act', 'shortcuts', 'agent-task', 'composer-menu'] as const;
export type FixtureScreen = (typeof captureScreens)[number] | 'chat-zoom150';
export interface FixtureFiles { image: Attachment; pdf: Attachment; pngBytes: string; pdfBytes: string; docxBytes: string; scanBytes: string }

export const fixtureFetch: typeof fetch = async (input, init) => {
  if (String(input) !== 'http://127.0.0.1:1234/v1/chat/completions' || init?.method !== 'POST'
    || typeof init.body !== 'string') throw new Error('Network is disabled in screenshot fixtures.');
  const payload: { model: string; tools?: unknown; messages: { role: string; content: unknown }[] } = JSON.parse(init.body);
  const compared = payload.model === 'local-coder' && payload.messages.at(-1)?.role === 'user'
    && payload.messages.at(-1)?.content === 'How should I plan a short visit to sample a rocky shoreline?';
  const followUp = payload.messages.at(-1)?.content === 'Follow up on the plan.'
    && payload.messages.at(-2)?.role === 'assistant'
    && typeof payload.messages.at(-2)?.content === 'string'
    && String(payload.messages.at(-2)?.content).startsWith('Visit around low tide');
  const quick = payload.messages.at(-1)?.content === 'What should I bring to a tide pool visit?';
  if (quick && payload.tools !== undefined) throw new Error('Quick ask sent tools.');
  const parts = quick ? ['Bring shoes with good grip, a small notebook, and a tide table.',
    '\n\nCheck the tide before you leave and give yourself time to walk back.'] : compared ? [
    'Check the tide table and plan to arrive about an hour before low tide. Choose two or three sampling spots before you leave.',
    '\n\nAt each spot, write the time and a short location note before collecting anything. Take a photo so you can match the sample to its surroundings later.',
  ] : followUp ? ['Follow the original plan and bring spare labels.'] : [];
  if (!parts.length) throw new Error('The fixture request used an unexpected model or branch.');
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      for (const content of parts) {
        await new Promise(resolve => setTimeout(resolve, 125));
        if (init.signal?.aborted) { controller.close(); return; }
        const delta = JSON.stringify({ choices: [{ delta: { content } }] });
        controller.enqueue(encoder.encode('data: ' + delta + '\n\n'));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
};

const day = 86_400_000;
const fence = String.fromCharCode(96).repeat(3);
const code = (language: string, source: string) => fence + language + '\n' + source + '\n' + fence;
const reply = (id: string, text: string, extra: Partial<Message> = {}): Message =>
  ({ id, role: 'assistant', text, status: 'done', model: 'Gemma 4', ...extra });
const question = (id: string, text: string, attachments?: Attachment[]): Message =>
  ({ id, role: 'user', text, status: 'done', attachments });

function thread(id: string, title: string, updated: number, messages: Message[] = [], extra: Partial<Thread> = {}): Thread {
  const tree = fromLinear(messages);
  return { id, title, mode: 'chat', updated, ...tree, messages: activePath(tree), ...extra };
}

function samplePng() {
  const width = 360;
  const height = 220;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sky = [29 + y * .25, 45 + y * .17, 72 + y * .12];
      const light = (x - 250) ** 2 + (y - 65) ** 2 < 30 ** 2;
      const ridge = 135 - 23 * Math.sin(x * .019) - 14 * Math.sin(x * .034 + 2);
      const front = 156 - 19 * Math.sin(x * .015 + 1) - 11 * Math.sin(x * .044);
      const color = y > front ? [19, 40 + (y - front) * .18, 48 + (y - front) * .24]
        : y > ridge ? [46, 77, 83] : light ? [241, 178, 97] : sky;
      const offset = (y * width + x) * 4;
      pixels[offset] = Math.round(color[2]);
      pixels[offset + 1] = Math.round(color[1]);
      pixels[offset + 2] = Math.round(color[0]);
      pixels[offset + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(pixels, { width, height }).toPNG();
}

function samplePdf(content = 'BT /F1 12 Tf 22 60 Td (Coastal field notes. Return at low tide.) Tj ET\n') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream',
  ];
  let source = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [index, value] of objects.entries()) {
    offsets.push(source.length);
    source += (index + 1) + ' 0 obj\n' + value + '\nendobj\n';
  }
  const xref = source.length;
  source += 'xref\n0 6\n0000000000 65535 f \n';
  source += offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(source + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

export async function attachmentFixtures(uploads: AttachmentStore): Promise<FixtureFiles> {
  const png = samplePng();
  const pdf = samplePdf();
  const image = await uploads.add('ridge-at-dusk.png', png, true, false, false);
  const notes = await uploads.add('coastal-field-notes.pdf', pdf, false, false, false);
  const checklist = fixtureDocx('<w:p><w:r><w:t>Confirm the tide time and pack sample jars.</w:t></w:r></w:p>');
  return { image, pdf: notes, pngBytes: png.toString('base64'), pdfBytes: pdf.toString('base64'),
    docxBytes: checklist.toString('base64'), scanBytes: samplePdf('').toString('base64') };
}

const preview = [
  '<!doctype html>', '<meta charset="utf-8">',
  '<style>',
  '  body { margin: 0; padding: 48px; color: #1E1B16;', '    background: #F8F5EF; font: 16px Segoe UI, sans-serif; }',
  '  h1 { margin: 0 0 8px; font-size: 30px; }',
  '  section { padding: 24px; border: 1px solid #E0D9CC;',
  '    border-radius: 14px; background: #FFFDF9; }',
  '  strong { color: #A65A0A; }',
  '</style>',
  '<section>', '<h1>Field notebook</h1>',
  '<p>Three things to check on the next visit.</p>',
  '<ol>', '  <li>Confirm the tide time</li>', '  <li>Bring the sample jars</li>',
  '  <li>Log the shoreline conditions</li>', '</ol>',
  '<p><strong>Next visit</strong> Saturday morning</p></section>',
].join('\n');

export function fixtureData(theme: Theme, screen: FixtureScreen | 'a11y-review', files?: FixtureFiles): AppData {
  const now = Date.now();
  const prompt = question('fixture-user', 'Show a short Python example that totals these observations.');
  const initialReply = reply('fixture-old', 'Add the observations, then display the result.');
  const readingReply = reply('fixture-reading', [
    'Use **sum** to add the observations.',
    code('python', 'readings = [2, 4, 6]\ntotal = sum(readings)\nprint(total)'),
    '| Item | Result |\n| --- | ---: |\n| Total | 12 |',
    'The mean is $12 / 3 = 4$. For the continuous case:',
    '$$\n' + String.raw`\int_0^1 x\,dx = \frac{1}{2}` + '\n$$',
  ].join('\n\n'), { thinking: 'Check the arithmetic, then give a short Python example.', thinkingMs: 12_100, usedTokens: 7200 });
  const tree = addChild(fromLinear([prompt, initialReply]), prompt.id, readingReply);
  const chats = [
    thread('fixture-chat', 'Observation totals', now, [], { ...tree, messages: activePath(tree), pinned: true, usedTokens: 7200 }),
    thread('fixture-act', 'Update the field guide', now - 5000, [
      question('task-user', 'Add a short checklist to the field guide.'),
      reply('task-assistant', 'I have a small edit ready for review.'),
    ], { mode: 'act', workspace: 'C:/Orbit/Sample workspace', workspaceId: 'fixture',
      steps: [{ id: 'write-fixture', name: 'write_file', status: 'pending', params: { path: 'field-guide.md' },
        changes: [{ path: 'field-guide.md', before: '# Field guide\n', after: '# Field guide\n\nCheck the tide and pack the sample jars.\n' }] }] }),
    thread('fixture-yesterday', 'Draft an email', now - day),
    thread('fixture-week', 'Study plan', now - 4 * day),
    thread('fixture-month', 'Early outline', now - 16 * day),
  ];
  if (screen === 'canvas-code' || screen === 'canvas-preview') chats.unshift(thread('fixture-canvas', 'Make a field notebook', now, [
    question('canvas-question', 'Draft a simple field notebook page.'),
    reply('canvas-old', code('html field-notebook.html', '<h1>Field notebook</h1>')),
    question('canvas-update', 'Add a short checklist for the next visit.'),
    reply('canvas-new', code('html field-notebook.html', preview)),
  ]));
  if (screen === 'attachments' && files) chats.unshift(thread('fixture-attachments', 'Read the field notes', now, [
    question('attachment-user', 'Describe the scene in this image.', [files.image]),
    reply('attachment-answer', 'The sun sits above two ridges. The foreground is already in shadow.'),
  ]));
  if (screen === 'compare') chats.unshift(thread('fixture-compare', 'Plan a field visit', now, [
    question('compare-question', 'How should I plan a short visit to sample a rocky shoreline?'),
    reply('compare-original', 'Visit around low tide, when more of the shore is exposed. Start by photographing each location, then collect a labelled sample.\n\nBring jars, gloves and a field notebook. Record the time and tide height for each sample.'),
  ]));
  const summaryText = ['## Goal', 'Add a tide check section to field-guide.md.', '## Files changed', 'field-guide.md',
    '## Next step', 'Run the guide tests.'].join('\n\n');
  if (screen === 'agent-task') chats.unshift(thread('fixture-agent', 'Add tide checks to the guide', now, [
    question('agent-user', 'Add a tide check section to the field guide and run the guide tests.'),
    reply('agent-summary', summaryText, { displayOnly: true, notice: 'summary' }),
    reply('agent-step', 'The section is written. I will run the tests and clear the old build output first.'),
  ], { mode: 'act', workspace: 'C:/Orbit/Sample workspace', workspaceId: 'fixture', usedTokens: 6200,
    summary: { text: summaryText, upTo: 'agent-user', created: now - 60_000, replaced: 14 },
    todos: [{ text: 'Read the field guide', state: 'done' }, { text: 'Write the tide check section', state: 'done' },
      { text: 'Run the guide tests', state: 'active' }, { text: 'Report what changed', state: 'pending' }],
    steps: [{ id: 'run-fixture', name: 'run_command', status: 'pending', shell: true,
      params: { command: 'Remove-Item -Recurse build; npm test' },
      risks: ['Deletes files or folders'] }] }));
  if (screen === 'temporary') chats.unshift(thread('fixture-temp', 'New chat', now, [], { temporary: true }));
  if (screen === 'project') chats.unshift(thread('fixture-project-chat', 'Plan the first visit', now, [], { projectId: 'field-study' }));
  return { ...defaultData(), theme, firstRun: false, activeConnection: 'fixture-lm', personal: { name: 'Sam', about: '', reply: '' },
    connections: [
      { id: 'fixture-lm', kind: 'lmstudio', name: 'LM Studio', url: 'http://127.0.0.1:1234/v1', model: 'Gemma 4', contextTokens: 10_000 },
      { id: 'fixture-ollama', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434/v1', model: 'Local Coder' },
    ],
    threads: chats,
    projects: [{ id: 'field-study', name: 'Coastal field study', color: 'tide',
      instructions: 'Keep field notes short. Separate observations from interpretations.',
      files: files ? [files.pdf] : [], created: now - day, updated: now }],
  };
}

async function prepareRenderer(screen: FixtureScreen, files: Pick<FixtureFiles, 'pngBytes' | 'pdfBytes' | 'docxBytes' | 'scanBytes'>) {
  async function find<T extends Element = HTMLElement>(selector: string): Promise<T> {
    for (let attempt = 0; attempt < 150; attempt++) {
      const item = document.querySelector<T>(selector);
      if (item) return item;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Renderer did not reach ' + selector);
  }
  function transfer() {
    const data = new DataTransfer();
    function add(name: string, bytes: string, type: string) {
      const decoded = Uint8Array.from(atob(bytes), character => character.charCodeAt(0));
      data.items.add(new File([decoded], name, { type }));
    }
    add('ridge-at-dusk.png', files.pngBytes, 'image/png');
    if (screen === 'attachments') {
      add('coastal-field-notes.pdf', files.pdfBytes, 'application/pdf');
      add('visit-checklist.docx', files.docxBytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      add('scan.pdf', files.scanBytes, 'application/pdf');
    }
    return data;
  }
  if (screen === 'settings-appearance') {
    const appearance = await find('.setting-card.appearance');
    appearance.scrollIntoView({ block: 'start' });
  } else {
    await find('.composer');
  }
  if (screen === 'chat' || screen === 'chat-zoom150') {
    await find('.branch-arrows');
    await find('.thought-line');
    await find('.katex-display');
    await find('.markdown-table');
    await find('.code-block .token.keyword');
    const fonts = await document.fonts.load('14px KaTeX_Main');
    if (!fonts.length) throw new Error('Local KaTeX font not found.');
  }
  if (screen === 'attachments' || screen === 'drop-overlay') {
    window.dispatchEvent(new DragEvent(screen === 'attachments' ? 'drop' : 'dragenter',
      { dataTransfer: transfer(), bubbles: true, cancelable: true }));
    if (screen === 'drop-overlay') await find('.drop-scrim');
    else {
      await find('.upload-list:not(.sent-uploads) .upload-item:nth-child(4) .upload-error');
      await find('.upload-list:not(.sent-uploads) .upload-item:nth-child(2) .upload-chip:not(:disabled)');
      await find('.upload-list:not(.sent-uploads) .upload-item:nth-child(3) .upload-chip:not(:disabled)');
      const sent = await find<HTMLImageElement>('.sent-uploads img');
      const draft = await find<HTMLImageElement>('.upload-list:not(.sent-uploads) img');
      await Promise.all([sent.decode(), draft.decode()]);
    }
  }
  if (screen === 'canvas-code' || screen === 'canvas-preview') {
    (await find('button[aria-label="Canvas"]:not(:disabled)')).click();
    await find('.canvas-source .token.tag');
    if (screen === 'canvas-preview') {
      const preview = Array.from(document.querySelectorAll<HTMLButtonElement>('.canvas-mode button')).find(item => item.textContent === 'Preview');
      preview?.click();
      const frame = await find<HTMLIFrameElement>('.canvas-preview iframe');
      if (frame.sandbox.value !== 'allow-scripts') throw new Error('Unexpected canvas sandbox.');
    }
  }
  if (screen === 'compare') {
    (await find('.assistant-row .message-menu summary')).click();
    const choices = Array.from(document.querySelectorAll<HTMLButtonElement>('.assistant-row .message-menu[open] .flyout > button'));
    const compare = choices.find(button => button.textContent?.startsWith('Compare with another model'));
    if (!compare || !choices[choices.indexOf(compare) - 1]?.textContent?.startsWith('Try with another model')) {
      throw new Error('Compare is missing from the reply menu.');
    }
    compare.click();
    await find('.retry-models button:not(:disabled)');
    const model = Array.from(document.querySelectorAll<HTMLButtonElement>('.retry-models button'))
      .find(button => button.textContent === 'local-coder');
    if (!model) throw new Error('The requested comparison model is missing.');
    model.click();
    const region = await find('.comparison[aria-label="Two replies to compare"]');
    if (region.querySelectorAll('.compare-card').length !== 2) throw new Error('The comparison did not show two cards.');
    await find('.compare-card:nth-child(2) .orbit-indicator');
    await find('.compare-card:nth-child(2) button:not(:disabled)');
    if (!region.querySelector('.compare-card:nth-child(2) .markdown')?.textContent?.includes('Check the tide table')) {
      throw new Error('The mock response did not reach the comparison card.');
    }
    (document.activeElement as HTMLElement | null)?.blur();
  }
  if (screen === 'project') await find('.project-page');
  if (screen === 'temporary') await find('.temporary-banner');
  if (screen === 'model-menu') {
    (await find('.model-chip')).click();
    await find('.model-results section button');
  }
  if (screen === 'plan-act') {
    const review = await find('[aria-label="Review decision"]');
    if (review.closest('form') || Array.from(review.querySelectorAll('button')).some(button => button.type !== 'button')) {
      throw new Error('Approval must be an explicit button action.');
    }
  }
  if (screen === 'composer-menu') {
    const box = await find<HTMLTextAreaElement>('.composer textarea');
    box.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(box, '/');
    box.setSelectionRange(1, 1);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await find('.composer-menu .composer-option');
  }
  if (screen === 'agent-task') {
    const notice = await find('.summary-notice');
    notice.querySelector('summary')?.click();
    notice.scrollIntoView({ block: 'start' });
  }
  if (screen === 'shortcuts') {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true }));
    await find('.shortcuts-sheet');
  }
  await document.fonts.ready;
  await new Promise<void>(done => setTimeout(done, 720));
  if (screen === 'chat' || screen === 'chat-zoom150') {
    const log = await find('.thread.scroll');
    log.style.overflowAnchor = 'none';
    log.scrollTo({ top: 0, behavior: 'instant' });
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    if (log.scrollTop > 1) throw new Error('The chat capture must start at the first visible turn.');
  }
}

export async function prepareCapture(contents: WebContents, screen: FixtureScreen, files: FixtureFiles) {
  await contents.executeJavaScript('(' + prepareRenderer.toString() + ')('
    + JSON.stringify(screen) + ',' + JSON.stringify({ pngBytes: files.pngBytes, pdfBytes: files.pdfBytes, docxBytes: files.docxBytes, scanBytes: files.scanBytes }) + ')');
  if (screen === 'canvas-preview') {
    const frame = contents.mainFrame.framesInSubtree.find(frame => frame.url.startsWith('orbit-preview://'));
    if (!frame || await frame.executeJavaScript("document.querySelector('h1')?.textContent") !== 'Field notebook') {
      throw new Error('Offline canvas did not render the fixture page.');
    }
  }
}

export async function verifyComparison(contents: WebContents, files: FixtureFiles) {
  async function waitFor(expression: string) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await contents.executeJavaScript(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Comparison check did not reach: ' + expression);
  }

  await waitFor("document.querySelector('.compare-grid')?.firstElementChild?.getBoundingClientRect().top === document.querySelector('.compare-grid')?.lastElementChild?.getBoundingClientRect().top");
  try {
    contents.setZoomFactor(1.5);
    await waitFor("innerWidth < 900 && document.querySelector('.compare-grid')?.firstElementChild?.getBoundingClientRect().bottom < document.querySelector('.compare-grid')?.lastElementChild?.getBoundingClientRect().top");
  } finally { contents.setZoomFactor(1); }

  await contents.executeJavaScript("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))");
  await waitFor("!document.querySelector('.comparison') && !!document.querySelector('[data-message-id=compare-original]')");
  await prepareCapture(contents, 'compare', files);

  await contents.executeJavaScript("document.querySelector('.compare-card:nth-child(2) .secondary').click()");
  await waitFor("!document.querySelector('.comparison') && document.querySelector('.last-reply .markdown')?.textContent.includes('Check the tide table')");
  for (let index = 0; index < 2; index++) {
    const target = '.last-reply button[aria-label="Previous version"]:not(:disabled)';
    await waitFor('!!document.querySelector(' + JSON.stringify(target) + ')');
    await contents.executeJavaScript('document.querySelector(' + JSON.stringify(target) + ').click()');
    await waitFor("document.querySelector('.last-reply .branch-arrows span')?.textContent === " + JSON.stringify((2 - index) + ' / 3'));
  }
  await prepareCapture(contents, 'compare', files);

  await contents.executeJavaScript("document.querySelector('.composer textarea').focus()");
  await contents.insertText('Follow up on the plan.');
  await waitFor("!!document.querySelector('.send-button[title=\"Send message\"]:not(:disabled)')");
  await contents.executeJavaScript("document.querySelector('.send-button[title=\"Send message\"]').click()");
  await waitFor("!document.querySelector('.comparison') && document.querySelector('.last-reply .markdown')?.textContent.includes('Follow the original plan')");
}
