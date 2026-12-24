// Diagrams and math in the real, built app: drawn in both themes, and unable to run, open or load anything.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, stats, visible } from './launch.mjs';
import chats from './diagram-chats.cjs';

const folder = join('.cache', 'qa-screenshots');
const colors = { dark: { page: [0x11, 0x13, 0x15], canvas: [0x1b, 0x1e, 0x22] }, light: { page: [0xf6, 0xf7, 0xf8], canvas: [0xff, 0xff, 0xff] } };
const preview = page => page.frames().find(frame => frame.url().startsWith('orbit-preview://'));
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

  assert.equal((await stats(client)).calls.includes('previewDiagram'), false, 'Nothing is drawn before a diagram is opened');
  await open(page, 'Tide pools');
  assert.equal(await settled(page), 'drawn');
  await visible(page.locator('.katex-display'));
  const frame = page.locator('.canvas-preview iframe');
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await frame.getAttribute('title'), 'Diagram');
  const source = await preview(page).evaluate(() => document.querySelector('#source').textContent);
  const looks = [];
  for (const name of ['dark', 'light', 'dark']) {
    await theme(client, page, name);
    await picture(client, frame, 'diagram-' + name, colors[name].canvas);
    await picture(client, page.locator('.katex-display').first(), 'math-' + name, colors[name].page);
    looks.push(await preview(page).evaluate(() => document.querySelector('#drawing').innerHTML));
  }
  assert.notEqual(looks[0], looks[1], 'An open diagram follows the theme');
  assert.equal(looks[0], looks[2]);

  // The text: spoken from the page, readable under Code, and copied unchanged.
  const spoken = await preview(page).evaluate(() => ({ hidden: document.querySelector('#drawing').getAttribute('aria-hidden'), text: document.body.innerText }));
  assert.equal(spoken.hidden, 'true');
  assert.ok(spoken.text.includes('Below 0.6 m?'));
  await page.locator('.canvas-actions').getByRole('button', { name: 'Copy', exact: true }).click();
  assert.equal((await stats(client)).clipboard, source);
  await page.locator('.canvas-mode').getByRole('button', { name: 'Code', exact: true }).click();
  assert.equal(await page.locator('.canvas-source code').innerText(), source);
  await page.locator('.canvas-mode').getByRole('button', { name: 'Preview', exact: true }).click();
  assert.equal(await settled(page), 'drawn');

  // Even a script that took over the page could not run more code, reach the network, or leave.
  const escape = await preview(page).evaluate(async () => {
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
      const found = await preview(page).evaluate(() => ({
        source: document.querySelector('#source').textContent, hit: window.hit, scripts: document.scripts.length, shapes: document.querySelectorAll('#drawing .node').length,
        bad: [...document.querySelectorAll('#drawing *')].filter(item => /^(a|image|img|iframe|script|foreignObject|style|use)$/i.test(item.localName)
          || [...item.attributes].some(({ name, value }) => /^on|href$/i.test(name) || /outside|javascript/i.test(value))).map(item => item.outerHTML.slice(0, 200)),
      }));
      assert.deepEqual(found.bad, [], title);
      assert.deepEqual([found.source, found.hit, found.scripts], [text, undefined, 1], title);
      assert.ok(found.shapes >= 2, title + ' still shows its shapes');
      // Clicking every shape opens nothing.
      await preview(page).evaluate(() => { for (const item of document.querySelectorAll('#drawing *')) item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      assert.equal(await preview(page).evaluate(() => window.hit), undefined, title);
    } else {
      assert.match(outcome, /couldn't be drawn/, title);
      assert.equal(await page.locator('.canvas-preview iframe').count(), 0);
      assert.equal(await page.locator('.canvas-source code').innerText(), text, title + ' keeps its text');
    }
    assert.equal(await page.evaluate(() => window.hit), undefined, title);
    console.log('  ' + title + ': ' + (outcome === 'drawn' ? 'drawn without it' : 'refused, text shown'));
  }
  for (const title of Object.keys(chats.huge)) {
    await open(page, title);
    assert.match(await settled(page), /too large to draw/, title);
    await visible(page.locator('.canvas-source'));
  }
  const before = await processes(client);
  await open(page, 'Never ends');
  await page.locator('.canvas-preview iframe').waitFor();
  await page.waitForTimeout(500);
  const stuck = (await processes(client)).filter(pid => !before.includes(pid));
  assert.equal(await page.evaluate(() => 1 + 1), 2, 'Orbit keeps working while a diagram hangs');
  assert.match(await settled(page), /took too long to draw/);
  assert.equal(await page.locator('.canvas-preview iframe').count(), 0);
  assert.match(await page.locator('.canvas-source code').innerText(), /Never finishes/);
  // Removing the page ends the process its script was stuck in.
  assert.equal(stuck.length, 1, 'A drawing runs in its own process');
  for (let attempt = 0; (await processes(client)).includes(stuck[0]); attempt++) {
    assert.ok(attempt < 60, 'The stuck drawing must stop');
    await page.waitForTimeout(250);
  }
  assert.deepEqual(await network(client), [], 'No request left the app');
}
