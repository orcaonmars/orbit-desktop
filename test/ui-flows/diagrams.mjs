// Diagrams and math in the real, built app: drawn in both themes, and unable to run, open or load anything.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, stats, visible } from './launch.mjs';
import chats from './diagram-chats.cjs';

const folder = join('.cache', 'qa-screenshots');
const colors = { dark: { page: [0x11, 0x13, 0x15], canvas: [0x1b, 0x1e, 0x22] }, light: { page: [0xf6, 0xf7, 0xf8], canvas: [0xff, 0xff, 0xff] } };
/** The page inside the frame of a drawing: the one in Canvas, unless another is named. */
const inside = async (page, frame = '.canvas-preview iframe') => (await page.locator(frame).elementHandle()).contentFrame();
const processes = client => client.evaluate(({ app }) => app.getAppMetrics().filter(item => item.type === 'Tab').map(item => item.pid));
const network = client => client.evaluate(({ app }) => app.flowProbe.takeNetwork());

async function open(page, title) {
  await page.locator('.sidebar').getByText(title, { exact: true }).click();
  await button(page, 'Canvas').last().click();
}
/** Ends with the drawing, or with the reason there is none. */
async function settled(page) {
  await page.locator('.canvas-preview').waitFor();
  await page.locator('.canvas-preview [role=status]').waitFor({ state: 'detached', timeout: 15_000 });
  return await page.locator('.canvas-preview [role=alert]').count() ? page.locator('.canvas-preview [role=alert]').innerText() : 'drawn';
}
async function theme(client, page, name) {
  await client.evaluate(({ nativeTheme }, name) => { nativeTheme.themeSource = name; }, name);
  await page.emulateMedia({ colorScheme: name, reducedMotion: 'reduce' });
  await page.evaluate(name => { document.documentElement.dataset.theme = name; }, name);
  await page.evaluate(() => new Promise(done => setTimeout(done, 400)));
}
/** How much of a picture is background, and how much stands out clearly from it. Fonts differ by system, so no pixel copy is kept. */
async function picture(client, target, name, background) {
  const png = await target.screenshot();
  await writeFile(join(folder, name + '.png'), png);
  const result = await client.evaluate(({ nativeImage }, [data, background]) => {
    const bytes = nativeImage.createFromBuffer(Buffer.from(data, 'base64')).toBitmap();
    const light = ([r, g, b]) => { const part = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * part(r) + .7152 * part(g) + .0722 * part(b); };
    const base = light(background);
    let plain = 0, ink = 0;
    for (let at = 0; at < bytes.length; at += 4) {
      const color = [bytes[at + 2], bytes[at + 1], bytes[at]];
      if (color.every((value, index) => Math.abs(value - background[index]) <= 2)) plain++;
      const own = light(color);
      if ((Math.max(own, base) + .05) / (Math.min(own, base) + .05) >= 4.5) ink++;
    }
    return { plain: plain / (bytes.length / 4), ink: ink / (bytes.length / 4) };
  }, [png.toString('base64'), background]);
  assert.ok(result.plain > .4, name + ' is not on its theme background: ' + JSON.stringify(result));
  assert.ok(result.ink > .004, name + ' has too little readable ink: ' + JSON.stringify(result));
}

export async function diagrams(client, page) {
  await mkdir(folder, { recursive: true });
  // The recorder sees a request when there is one, so an empty list below means something.
  await page.evaluate(() => fetch('https://control.invalid/').catch(() => undefined));
  assert.deepEqual(await network(client), ['https://control.invalid']);

  assert.equal((await stats(client)).calls.includes('previewDiagram'), false, 'Nothing is drawn before a chat with a diagram is open');
  await open(page, 'Tide pools');
  assert.equal(await settled(page), 'drawn');
  await visible(page.locator('.katex-display'));
  const frame = page.locator('.canvas-preview iframe');
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await frame.getAttribute('title'), 'Diagram');
  const source = await (await inside(page)).evaluate(() => document.querySelector('#source').textContent);
  const looks = [];
  for (const name of ['dark', 'light', 'dark']) {
    await theme(client, page, name);
    await picture(client, frame, 'diagram-' + name, colors[name].canvas);
    await picture(client, page.locator('.katex-display').first(), 'math-' + name, colors[name].page);
    looks.push(await (await inside(page)).evaluate(() => document.querySelector('#drawing').innerHTML));
  }
  assert.notEqual(looks[0], looks[1], 'An open diagram follows the theme');
  assert.equal(looks[0], looks[2]);

  // The text: spoken from the page, readable under Code, and copied unchanged.
  const spoken = await (await inside(page)).evaluate(() => ({ hidden: document.querySelector('#drawing').getAttribute('aria-hidden'), text: document.body.innerText }));
  assert.equal(spoken.hidden, 'true');
  assert.ok(spoken.text.includes('Below 0.6 m?'));
  await page.locator('.canvas-actions').getByRole('button', { name: 'Copy', exact: true }).click();
  assert.equal((await stats(client)).clipboard, source);
  await page.locator('.canvas-mode').getByRole('button', { name: 'Code', exact: true }).click();
  assert.equal(await page.locator('.canvas-panel .canvas-source code').innerText(), source);
  await page.locator('.canvas-mode').getByRole('button', { name: 'Preview', exact: true }).click();
  assert.equal(await settled(page), 'drawn');

  // Even a script that took over the page could not run more code, reach the network, or leave.
  const escape = await (await inside(page)).evaluate(async () => {
    const outside = 'https://outside.invalid/';
    const failed = work => Promise.resolve().then(work).then(() => 'allowed', () => 'blocked');
    const loads = (tag, set) => new Promise(done => { const item = document.createElement(tag); item.onload = () => done('allowed'); item.onerror = () => done('blocked'); set(item); document.body.append(item); });
    const added = document.createElement('script'); added.textContent = 'window.hit=1'; document.body.append(added);
    const handler = document.createElement('div'); handler.setAttribute('onclick', 'window.hit=1'); document.body.append(handler); handler.click();
    const result = {
      fetch: await failed(() => fetch(outside)), socket: await failed(() => new Promise((ok, no) => { const s = new WebSocket('wss://outside.invalid/'); s.onopen = ok; s.onerror = no; })),
      image: await loads('img', item => { item.src = outside + 'i.png'; }), data: await loads('img', item => { item.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; }),
      script: await loads('script', item => { item.src = outside + 's.js'; }), style: await loads('link', item => { item.rel = 'stylesheet'; item.href = outside + 's.css'; }),
      font: await failed(() => new FontFace('x', 'url(' + outside + 'f.woff2)').load()), eval: await failed(() => (0, eval)('1')),
      worker: await failed(() => new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(1)']))); w.onmessage = ok; w.onerror = no; })),
      popup: window.open(outside) === null ? 'blocked' : 'allowed', shell: await failed(() => parent.document.body), orbit: 'orbit' in window ? 'allowed' : 'blocked',
      hit: window.hit === undefined ? 'blocked' : 'allowed',
    };
    const form = Object.assign(document.createElement('form'), { action: outside, method: 'post' }); document.body.append(form); form.submit();
    try { top.location = outside; } catch { /* The sandbox refuses. */ }
    location.href = outside;
    await new Promise(done => setTimeout(done, 300));
    return result;
  });
  for (const [name, outcome] of Object.entries(escape)) assert.equal(outcome, 'blocked', name + ' must stay blocked');
  assert.ok(page.url().startsWith('orbit://app/'));

  for (const [title, text] of Object.entries(chats.hostile)) {
    await open(page, title);
    const outcome = await settled(page);
    if (outcome === 'drawn') {
      const found = await (await inside(page)).evaluate(() => ({
        source: document.querySelector('#source').textContent, hit: window.hit, scripts: document.scripts.length, shapes: document.querySelectorAll('#drawing .node').length,
        bad: [...document.querySelectorAll('#drawing *')].filter(item => /^(a|image|img|iframe|script|foreignObject|style|use)$/i.test(item.localName)
          || [...item.attributes].some(({ name, value }) => /^on|href$/i.test(name) || /outside|javascript/i.test(value))).map(item => item.outerHTML.slice(0, 200)),
      }));
      assert.deepEqual(found.bad, [], title);
      assert.deepEqual([found.source, found.hit, found.scripts], [text, undefined, 1], title);
      assert.ok(found.shapes >= 2, title + ' still shows its shapes');
      // Clicking every shape opens nothing.
      await (await inside(page)).evaluate(() => { for (const item of document.querySelectorAll('#drawing *')) item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      assert.equal(await (await inside(page)).evaluate(() => window.hit), undefined, title);
    } else {
      assert.match(outcome, /couldn’t be drawn/, title);
      assert.equal(await page.locator('.canvas-preview iframe').count(), 0);
      assert.equal(await page.locator('.canvas-panel .canvas-source code').innerText(), text, title + ' keeps its text');
    }
    assert.equal(await page.evaluate(() => window.hit), undefined, title);
    console.log('  ' + title + ': ' + (outcome === 'drawn' ? 'drawn without it' : 'refused, text shown'));
  }
  for (const title of Object.keys(chats.huge)) {
    await open(page, title);
    assert.match(await settled(page), /too large to draw/, title);
    await visible(page.locator('.canvas-panel .canvas-source'));
  }
  const before = await processes(client);
  await open(page, 'Never ends');
  await page.locator('.canvas-preview iframe').waitFor();
  await page.waitForTimeout(500);
  const stuck = (await processes(client)).filter(pid => !before.includes(pid));
  assert.equal(await page.evaluate(() => 1 + 1), 2, 'Pagoda keeps working while a diagram hangs');
  assert.match(await settled(page), /took too long to draw/);
  assert.equal(await page.locator('.canvas-preview iframe').count(), 0);
  assert.match(await page.locator('.canvas-panel .canvas-source code').innerText(), /Never finishes/);
  // Removing the page ends the process its script was stuck in.
  assert.equal(stuck.length, 2, 'The drawings in the chat and in Canvas each run in their own process');
  for (let attempt = 0; (await processes(client)).some(pid => stuck.includes(pid)); attempt++) {
    assert.ok(attempt < 60, 'The stuck drawing must stop');
    await page.waitForTimeout(250);
  }
  await inChat(client, page);
  await documents(client, page);
  await office(client, page);
  assert.deepEqual(await network(client), [], 'No request left the app');
}

/** A document in a reply, and the three places that save a PDF or Word file. */
async function documents(client, page) {
  const files = async () => (await stats(client)).files;
  const last = async count => { for (let i = 0; (await files()).length < count; i++) { assert.ok(i < 40, 'The request must arrive'); await page.waitForTimeout(100); } return (await files()).slice(-1)[0]; };
  const approve = async () => { await page.getByRole('dialog', { name: 'Save this file?' }).getByRole('button', { name: 'Save', exact: true }).click(); await visible(page.getByText('Saved', { exact: true })); };
  await page.locator('.sidebar').getByText('A worksheet', { exact: true }).click();
  const card = page.locator('.document-card');
  await visible(card.getByText('Tide pool worksheet', { exact: true }));
  const reply = page.locator('.assistant-row').last();
  assert.doesNotMatch(await reply.innerText(), /<\/?pdf|Which pool was the warmest/);
  await visible(reply.getByText('Check question 1.'));
  for (const name of ['light', 'dark']) {
    await theme(client, page, name);
    await writeFile(join(folder, 'document-card-' + name + '.png'), await page.screenshot());
  }
  const text = '# Tide pool worksheet\n\n1. Which pool was the warmest?\n   **Answer:** Pool D';
  await card.getByRole('button', { name: 'Save as Word', exact: true }).click();
  assert.deepEqual(await last(1), [text, 'docx', 'Tide pool worksheet']);
  await visible(page.getByText('D:\\MuseumDemo\\file.docx'));
  await approve();
  assert.deepEqual(await last(2), ['file-1', true]);

  await card.getByRole('button', { name: 'Canvas', exact: true }).click();
  const canvas = page.locator('.canvas-panel');
  await visible(canvas.getByRole('heading', { name: 'Tide pool worksheet', exact: true }).first());
  await canvas.locator('summary').click();
  await writeFile(join(folder, 'document-canvas.png'), await page.screenshot());
  await canvas.getByRole('button', { name: 'Save as PDF', exact: true }).click();
  assert.deepEqual(await last(3), [text, 'pdf', 'Tide pool worksheet']);
  await button(page, 'Cancel').click();
  assert.deepEqual(await last(4), ['file-3', false]);
  await canvas.getByRole('button', { name: 'Close canvas' }).click();

  await reply.hover();
  await reply.locator('summary[aria-label="More reply actions"]').click();
  await reply.getByRole('button', { name: 'Save as PDF', exact: true }).last().click();
  const whole = await last(5);
  assert.match(whole[0], /^Your worksheet is ready\./);
  assert.equal(whole[1], 'pdf');
  await button(page, 'Cancel').click();
  await last(6);

  await page.locator('.share-menu summary').click();
  await page.locator('.share-menu').getByRole('button', { name: 'Save as PDF', exact: true }).click();
  assert.deepEqual(await last(7), ['d104', 'pdf']);
  await approve();
}

/** A deck and a workbook in a reply, and one with a mistake. */
async function office(client, page) {
  await page.locator('.sidebar').getByText('A talk', { exact: true }).click();
  const card = name => page.locator('.document-card').filter({ has: page.getByText(name, { exact: true }) });
  await visible(card('Tide pools').getByText('10 slides', { exact: true }));
  await visible(card('Budget').getByText('3 sheets', { exact: true }));
  const files = async () => (await stats(client)).files, before = (await files()).length;
  await card('Tide pools').getByText('Contents', { exact: true }).click();
  await visible(card('Tide pools').getByText('The deepest pool'));
  await card('Tide pools').getByText('Contents', { exact: true }).click();
  for (const name of ['light', 'dark']) {
    await theme(client, page, name);
    await writeFile(join(folder, 'office-cards-' + name + '.png'), await page.screenshot());
  }
  await card('Budget').getByRole('button', { name: 'Save as Excel', exact: true }).click();
  for (let i = 0; (await files()).length === before; i++) { assert.ok(i < 40, 'The request must arrive'); await page.waitForTimeout(100); }
  const [text, format, title] = (await files())[before];
  assert.deepEqual([JSON.parse(text).sheets.length, format, title], [3, 'xlsx', 'Budget']);
  await button(page, 'Cancel').click();
  await visible(card('Plan').getByText('This spreadsheet has a mistake.', { exact: true }));
  assert.equal(await card('Plan').getByRole('button', { name: 'Save as Excel' }).count(), 0);
  await visible(card('Plan').getByRole('button', { name: 'Fix spreadsheet', exact: true }));
}

/** Drawings between the words of a reply. */
async function inChat(client, page) {
  const row = title => page.locator('.sidebar').getByText(title, { exact: true });
  const block = page.locator('.drawing-block');
  const drawn = async item => {
    await item.scrollIntoViewIfNeeded();
    await item.locator('iframe:not(.drawing-next)').waitFor({ timeout: 15_000 });
    await item.locator('[role=status]').filter({ hasText: 'Drawing' }).waitFor({ state: 'detached' });
  };
  await row('Every sample').click();
  assert.equal(await block.count(), 7);
  for (const name of ['dark', 'light', 'dark']) {
    await theme(client, page, name);
    for (let index = 0; index < 7; index++) {
      const item = block.nth(index);
      await drawn(item);
      assert.equal(await item.locator('[role=alert]').count(), 0);
      await picture(client, item.locator('iframe'), 'sample-' + index + '-' + name, colors[name].canvas);
    }
  }
  const frame = await (await block.last().locator('iframe').elementHandle()).contentFrame();
  const fits = await frame.evaluate(() => ({ page: document.documentElement.scrollHeight, window: innerHeight, text: document.querySelector('#drawing').textContent }));
  assert.ok(fits.page <= fits.window + 1, 'The frame is as high as its chart: ' + JSON.stringify(fits));
  assert.match(fits.text, /Height \(m\)/);
  // A chart that was drawn for a narrow frame, or for one without a size yet, is drawn again for the frame it ends up in.
  const chartWidth = () => frame.evaluate(() => Number(document.querySelector('#drawing svg').getAttribute('width')));
  const wide = await chartWidth();
  for (const width of ['320px', '']) {
    await block.last().locator('iframe').evaluate((item, width) => { item.style.width = width; }, width);
    await frame.waitForFunction(([wide, narrow]) => { const now = Number(document.querySelector('#drawing svg').getAttribute('width')); return narrow ? now < wide - 50 : Math.abs(now - wide) <= 1; },
      [wide, width !== ''], { timeout: 5_000 });
  }
  await block.last().getByRole('button', { name: 'Source', exact: true }).click();
  assert.match(await block.last().locator('pre').innerText(), /"field": "pool"/);
  assert.equal(await block.last().locator('iframe').count(), 0);

  await row('Hostile chart').click();
  await drawn(block);
  const chart = await (await block.locator('iframe').elementHandle()).contentFrame();
  assert.deepEqual(await chart.evaluate(() => ({ hit: window.hit, scripts: document.scripts.length,
    bad: [...document.querySelectorAll('#drawing *')].filter(item => /^(a|image|img|script|foreignObject|style|use)$/i.test(item.localName)
      || [...item.attributes].some(({ name, value }) => /^on|href$/i.test(name) || /outside|javascript/i.test(value))).map(item => item.outerHTML.slice(0, 200)) })),
  { hit: undefined, scripts: 1, bad: [] });

  await row('Cut off').click();
  await visible(page.locator('.code-block'));
  assert.equal(await block.count(), 0, 'A block without its end stays text');

  // A mistake names its place, and one press sends it back without touching what is being typed.
  await row('A mistake').click();
  await visible(block.getByText(/^Line 2, column 4: /));
  assert.equal(await block.locator('.canvas-source code').innerText(), chats.mistake);
  await writeFile(join(folder, 'diagram-mistake.png'), await page.screenshot());
  const draft = page.locator('.composer textarea').first();
  await draft.fill('Half a thought');
  await button(page, 'Fix diagram').click();
  // A reply that is still arriving is drawn in its own place, and the saved reply takes over. Only the saved one stays.
  await drawn(page.locator('[data-message-id] .drawing-block').nth(1));
  const sent = await page.locator('.user-bubble').last().innerText();
  assert.match(sent, /^This diagram can’t be drawn\. Line 2, column 4: /);
  assert.ok(sent.includes(chats.mistake));
  assert.equal(await draft.inputValue(), 'Half a thought');
  await draft.fill('');

  // In Canvas, the last drawing that worked stays under the reason a new one failed.
  await button(page, 'Canvas').last().click();
  assert.equal(await settled(page), 'drawn');
  const actions = page.locator('.canvas-actions');
  await actions.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Edit artifact source').fill(chats.mistake);
  await actions.getByRole('button', { name: 'Save changes', exact: true }).click();
  await actions.getByRole('button', { name: 'Preview', exact: true }).click();
  await visible(page.locator('.canvas-preview [role=alert]'));
  await visible(page.getByText('This is the last version that could be drawn:'));
  await visible(page.locator('.canvas-preview iframe:not(.drawing-next)'));
  await writeFile(join(folder, 'diagram-last-good.png'), await page.screenshot());
}
