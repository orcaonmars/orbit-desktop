// Draws the ten-second fares demo in the README from the real app: 200 made-up tickets, one question, one answer.
// Run `npm run pictures:fares` after a build. It needs ffmpeg on the PATH. Nothing is read, sent or paid for.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { button, launchedHost, run, visible } from './launch.mjs';

const { now } = createRequire(import.meta.url)('./pictures-host.cjs');
const out = resolve('.cache/fares');
const app = { width: 580, height: 492 };
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const frames = [];
await run('pictures', async (client, page) => {
  await launchedHost(client);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await page.clock.setFixedTime(now);
  const shoot = async ({ width, height }) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(async () => {
      if (document.activeElement?.id === 'message-box') document.activeElement.blur();
      await document.fonts.ready;
      await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    return Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  };
  const frame = async (title, note, seconds) => {
    const name = 'app-' + frames.length + '.png';
    await writeFile(join(out, name), await shoot(app));
    frames.push({ title, note, seconds, name });
  };
  await page.setViewportSize(app);
  await client.evaluate(({ app }) => app.flowProbe.scene('fares', 'empty', 'dark'));
  await page.goto('orbit://app/index.html?fixture=empty');
  await visible(page.locator('#message-box'));
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    canvas.getContext('2d').fillRect(0, 0, 2, 2);
    const blob = await new Promise(done => canvas.toBlob(done)), dataTransfer = new DataTransfer();
    for (let number = 1; number <= 200; number++) dataTransfer.items.add(new File([blob], 'fare-' + number + '.png', { type: 'image/png' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer }));
  });
  await page.locator('#message-box').fill('Which three train fares are cheapest?');
  await button(page, 'Review batches').click({ timeout: 60_000 });
  await visible(page.getByRole('dialog'));
  await button(page, 'Cancel').click();
  await frame('200 screenshots.<br>One question.', 'Nothing is sent yet.', 2);
  await button(page, 'Review batches').click();
  const send = button(page, 'Send all 21 requests');
  await visible(send);
  await send.scrollIntoViewIfNeeded();
  await frame('21 requests.<br>You decide.', 'Each request may be billed.', 2);
  await send.click();
  for (const completed of [0, 40, 80, 120, 160, 190]) {
    await client.evaluate(({ app }, completed) => app.flowProbe.fares(completed), completed);
    await visible(page.getByText('Reading ' + (completed + 1) + ' to ' + (completed + 10) + ' of 200'));
    await frame('20 batches.<br>One answer.', 'Ten screenshots in each batch.', .3);
  }
  await client.evaluate(({ app }) => app.flowProbe.fares());
  const link = page.getByRole('button', { name: /photo 37/i }).first();
  await visible(link);
  await frame('200 fares.<br>Three picks.', 'Every pick names its photo.', 2.2);
  await link.click();
  await visible(page.getByRole('dialog').locator('img'));
  await frame('Lyon, €17.<br>See for yourself.', 'Photo 37 is one click away.', 2);

  const canvas = { width: 1000, height: 512 };
  await page.setViewportSize(canvas);
  for (const [index, { title, note, name }] of frames.entries()) {
    await writeFile(join(out, 'frame.html'), `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Schibsted Grotesk"; src: url("${pathToFileURL(resolve('docs/site/fonts/schibsted_grotesk_variable.ttf'))}"); font-weight: 400 900 }
* { box-sizing: border-box; margin: 0 } body { width: 1000px; height: 512px; overflow: hidden; position: relative; background: #111315; color: #eceef0; font-family: "Schibsted Grotesk" }
.name { position: absolute; left: 40px; top: 34px; display: flex; align-items: center; gap: 9px; font-size: 21px; font-weight: 600 } .name img { width: 29px }
.words { position: absolute; left: 40px; top: 172px } h1 { font-size: 38px; line-height: 1.16; font-weight: 600; letter-spacing: -.02em } .words p { margin-top: 18px; font-size: 18px; color: #a5abb2 }
.fine { position: absolute; left: 40px; bottom: 32px; font-size: 14px; color: #a5abb2 } .app { position: absolute; right: 28px; top: 10px; border-radius: 12px; outline: 1px solid #2a2d31 }
</style><div class="name"><img src="${pathToFileURL(resolve('docs/site/mark.svg'))}">Pagoda Desktop</div><div class="words"><h1>${title}</h1><p>${note}</p></div>
<p class="fine">Fictional fares, simulated reply</p><img class="app" src="${name}">`);
    await page.goto(pathToFileURL(join(out, 'frame.html')).href);
    await writeFile(join(out, 'frame-' + String(index).padStart(2, '0') + '.png'), await shoot(canvas));
  }
});

// Ten frames a second. Each drawn screen is simply repeated for as long as it stays.
const list = frames.flatMap(({ seconds }, index) => Array(Math.round(seconds * 10)).fill("file 'frame-" + String(index).padStart(2, '0') + ".png'\nduration 0.1")).join('\n');
await writeFile(join(out, 'frames.txt'), list + '\n');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', 'frames.txt', '-vf', 'fps=10,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', 'photo-fares.gif'], { cwd: out });
await copyFile(join(out, 'photo-fares.gif'), 'docs/brand/photo-fares.gif');
await copyFile(join(out, 'frame-' + String(frames.length - 2).padStart(2, '0') + '.png'), 'docs/brand/photo-fares.png');
console.log('Updated docs/brand/photo-fares.gif and photo-fares.png. Every frame: ' + out);
