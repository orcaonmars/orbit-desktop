// Draws the README and site pictures again from the real app, with made-up data and a fixed clock. Run it after a build.
//   npm run pictures            draws them and updates docs
//   npm run pictures -- --check draws them and only compares; fails if a picture would change
// Every screen is also left in .cache/pictures, dark and light. No profile, account or internet service is used.
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { button, launchedHost, run, visible } from './launch.mjs';
import { go, screens } from './accessibility-screens.mjs';

const { now } = createRequire(import.meta.url)('./pictures-host.cjs');
const check = process.argv.includes('--check');
const out = resolve('.cache/pictures');
const window = { width: 1280, height: 800 };
const lead = async page => {
  await go(page, 'Task fleet');
  await page.locator('[data-fleet="lead"]').click();
  await visible(page.getByRole('heading', { name: 'Fleet lead', exact: true }));
};
const top = (page, selector) => page.locator(selector).first().evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
/** Moves the page's own scrolling area, whichever screen is open. */
const scroll = (page, by) => page.evaluate(async by => {
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const area = [...document.querySelectorAll('main *, main')].find(item => /auto|scroll/.test(getComputedStyle(item).overflowY) && item.scrollHeight > item.clientHeight + 1);
  if (!area) throw new Error('Nothing on this screen scrolls.');
  area.scrollBy({ top: by, behavior: 'instant' });
}, by);

const pictures = {
  empty: { route: 'empty', open: page => visible(page.locator('#message-box')) },
  // The narrow window folds its sidebar away. The banner and the social card use this one.
  'empty-small': { route: 'empty', width: 800, height: 760, open: page => visible(page.locator('#message-box')) },
  chat: { route: 'chat', open: async page => { await visible(page.locator('.markdown-table')); await visible(page.locator('.code-block .token.keyword').first()); await visible(page.locator('.katex-display')); await scroll(page, 4000); } },
  'goal-plan': { route: 'fleet', scene: 'picture-plan', open: lead },
  fleet: { route: 'fleet', scene: 'picture-done', open: async page => { await lead(page); await top(page, '.fleet-lead'); } },
  'fleet-review': { route: 'fleet', scene: 'picture-done', open: async page => {
    await lead(page); await button(page, 'Review changes').click();
    await button(page, 'Apply to my branch…').evaluate(element => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await scroll(page, 28);
  } },
  receipts: { route: 'chat', scene: 'picture-receipts', open: async page => { await visible(button(page, 'Save as CSV')); await scroll(page, -2000); } },
  usage: { route: 'chat-usage', open: async page => { await screens.usage.open(page); await scroll(page, -36); } },
  settings: { route: 'settings', open: screens['settings, connection'].open },
  setup: { route: 'setup-lm', scene: 'first-run', open: page => visible(page.locator('[data-route="local"]')) },
  snip: { route: 'empty', query: 'quick-ask', width: 640, height: 120, open: async (page, client) => {
    await visible(page.getByText('Gemma 4', { exact: true }));
    await client.evaluate(({ app }) => app.flowProbe.snip());
    await visible(page.locator('.quick-snip img'));
    await page.getByRole('textbox', { name: 'Ask about the snip' }).fill('Where could this be, and what time of day is it?');
  } },
};
const published = Object.fromEntries([
  ...['chat', 'goal-plan', 'fleet', 'fleet-review', 'receipts', 'usage', 'settings', 'snip'].map(name => ['docs/screenshots/showcase/' + name + '.png', name + '-dark.png']),
  ['docs/screenshots/showcase/light.png', 'chat-light.png'],
  ['docs/screenshots/dark/setup.png', 'setup-dark.png'],
  ['docs/brand/orbit-banner.jpg', 'banner.jpg'],
  ['docs/social-preview.png', 'social.png'],
]);

/** Text on the left, the real empty chat on the right, on one solid color. */
const card = ({ width, height, type, gap, shot, from, left }) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Schibsted Grotesk"; src: url("${pathToFileURL(resolve('docs/site/fonts/schibsted_grotesk_variable.ttf'))}"); font-weight: 400 900 }
* { box-sizing: border-box; margin: 0 }
body { width: ${width}px; height: ${height}px; overflow: hidden; position: relative; background: #111315; color: #eceef0; font-family: "Schibsted Grotesk" }
.words { position: absolute; left: ${left}px; top: 0; height: 100%; display: flex; flex-direction: column; justify-content: center }
.name { display: flex; align-items: center; gap: .35em; font-size: ${type * .54}px; font-weight: 600 } .name img { width: 1.35em; height: 1.35em }
h1 { margin-top: ${gap}px; font-size: ${type}px; line-height: 1.14; font-weight: 600; letter-spacing: -.02em }
p { margin-top: ${gap}px; color: #a5abb2; font-size: ${type * .33}px }
.app { position: absolute; left: ${from}px; top: ${gap * 1.6}px; width: ${shot}px; border-radius: 14px; outline: 1px solid #2a2d31 }
</style><div class="words"><div class="name"><img src="${pathToFileURL(resolve('docs/site/mark.svg'))}">Orbit Desktop</div>
<h1>Your models.<br>One workspace.</h1><p>Open source for Windows</p></div><img class="app" src="empty-small-dark.png">`;

/** The screenshot comes from the browser itself, because it can draw at twice the size without a sharper monitor. */
async function shoot(page, file, { width, height, scale = 2, jpeg }) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  // A pointer left over the sidebar would light up whichever row it is on.
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    document.activeElement?.blur();
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)));
    await Promise.all(document.getAnimations().map(item => item.effect?.getComputedTiming().endTime === Infinity ? item.cancel() : item.finished.catch(() => undefined)));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const { data } = await cdp.send('Page.captureScreenshot', jpeg ? { format: 'jpeg', quality: 90 } : { format: 'png' });
  await writeFile(join(out, file), Buffer.from(data, 'base64'));
  await cdp.detach();
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await run('pictures', async (client, page) => {
  await launchedHost(client);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await page.clock.setFixedTime(now);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['dark', 'light']) for (const [name, picture] of Object.entries(pictures)) {
    const { route, scene = route, open, query = 'fixture=' + route, ...size } = picture;
    const view = { ...window, ...size };
    await page.setViewportSize(view);
    await client.evaluate(({ app }, [scene, route, theme]) => app.flowProbe.scene(scene, route, theme), [scene, route, theme]);
    await page.goto('orbit://app/index.html?' + query);
    await open(page, client);
    await shoot(page, name + '-' + theme + '.png', view);
  }
  for (const [file, size] of Object.entries({
    'banner.jpg': { width: 1600, height: 500, type: 72, gap: 26, left: 96, from: 880, shot: 624, scale: 1, jpeg: true },
    'social.png': { width: 1280, height: 640, type: 68, gap: 32, left: 80, from: 640, shot: 580, scale: 1 },
  })) {
    await writeFile(join(out, file + '.html'), card(size));
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(pathToFileURL(join(out, file + '.html')).href);
    await shoot(page, file, size);
  }
});

const changed = [];
for (const [target, drawn] of Object.entries(published)) {
  const old = await readFile(target).catch(() => undefined), next = await readFile(join(out, drawn));
  if (old?.equals(next)) continue;
  changed.push(target);
  if (!check) { await mkdir(dirname(target), { recursive: true }); await copyFile(join(out, drawn), target); }
}
for (const name of changed) console.log((check ? 'Out of date: ' : 'Updated: ') + name);
console.log(Object.keys(published).length - changed.length + ' of ' + Object.keys(published).length + ' pictures already matched. All screens: ' + out);
if (check && changed.length) process.exitCode = 1;
