// Draws the Fleet demo in the README from the real app: one goal, a plan, two workers, one result to review.
// Run `npm run pictures:fleet` after a build. It needs ffmpeg on the PATH. The run is made up: no model is asked and no file is changed.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { button, launchedHost, run, visible } from './launch.mjs';

const { now } = createRequire(import.meta.url)('./pictures-host.cjs');
const out = resolve('.cache/fleet-run'), media = 'docs/media';
const canvas = { width: 1280, height: 800 }, strip = 56, scale = 1.5;
const goal = 'Add a merchant column to the receipt export';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await mkdir(media, { recursive: true });

/** Each frame has a caption and how long it stays: in the video, and in the shorter animation (0 leaves it out). */
const frames = [];
await run('pictures', async (client, page) => {
  await launchedHost(client);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await page.clock.setFixedTime(now);
  const shoot = async (file, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: canvas.width, height, deviceScaleFactor: scale, mobile: false });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await writeFile(join(out, file), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const frame = async (title, video, short) => {
    const name = 'app-' + frames.length + '.png';
    await page.mouse.move(0, 0);
    await shoot(name, canvas.height - strip);
    frames.push({ title, video, short, name });
  };
  const at = (name, text) => client.evaluate(({ app }, name) => app.flowProbe.run(name), name).then(() => visible(page.getByText(text).first()));
  const show = (locator, block = 'start') => locator.first().evaluate((element, block) => element.scrollIntoView({ block, behavior: 'instant' }), block);

  await page.setViewportSize({ width: canvas.width, height: canvas.height - strip });
  await client.evaluate(({ app }) => app.flowProbe.scene('picture-start', 'fleet', 'dark'));
  await page.goto('orbit://app/index.html?fixture=fleet');
  await page.getByRole('button', { name: 'Task fleet' }).first().click();
  await page.locator('[data-fleet="lead"]').click();
  await button(page, 'Choose folder').click();
  await visible(page.getByText('D:\\Projects\\receipts').first());
  await page.getByLabel('Spending cap for the whole run (US$)').fill('2');
  const card = page.locator('.fleet-lead');
  await show(card);
  const words = goal.split(' ');
  for (let count = 0; count <= words.length; count++) {
    await page.getByLabel('Goal', { exact: true }).fill(words.slice(0, count).join(' '));
    await frame('1. Give one goal and a spending cap.', count === words.length ? 3 : count ? .3 : 1.5, count === words.length ? 1 : count ? .1 : .4);
  }
  await at('picture-plan', 'The plan is ready.');
  await show(card);
  await frame('2. Read the plan and its rough cost. Nothing starts until you approve.', 7, 2.4);
  for (const [step, video, short] of [[1, 2.5, .8], [2, 2.5, .8], [3, 2.5, .8], [4, 3, .8]]) {
    await at('picture-run-' + step, ['US$0.02 of', 'US$0.10 of', 'US$0.21 of', 'US$0.29 of'][step - 1]);
    await show(card);
    await frame('3. Two models work in their own copies of the project.', video, short);
  }
  await at('picture-done', 'ready for your review');
  await show(card);
  await frame('4. The result waits on its own branch.', 5, 2);
  frames.at(-1).still = true;
  await button(page, 'Review changes').click();
  const apply = button(page, 'Apply to my branch…');
  await visible(apply);
  await show(apply, 'end');
  await frame('5. Read every change. Your checks passed on this exact result.', 7, 2.6);
  await apply.click();
  await visible(page.getByRole('region', { name: 'Review before undoing' }));
  await show(card);
  await frame('6. Applied to your branch, with an undo.', 4, 1.6);

  await page.setViewportSize(canvas);
  for (const [index, { title, name }] of frames.entries()) {
    await writeFile(join(out, 'frame.html'), `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Schibsted Grotesk"; src: url("${pathToFileURL(resolve('docs/site/fonts/schibsted_grotesk_variable.ttf'))}"); font-weight: 400 900 }
* { box-sizing: border-box; margin: 0 } body { width: ${canvas.width}px; height: ${canvas.height}px; overflow: hidden; background: #111315; color: #eceef0; font-family: "Schibsted Grotesk" }
header { height: ${strip}px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #2a2d31; font-size: 20px; font-weight: 600 }
small { font-size: 14px; font-weight: 400; color: #a5abb2 } img { display: block; width: ${canvas.width}px }
</style><header>${title}<small>Example project, simulated run</small></header><img src="${name}">`);
    await page.goto(pathToFileURL(join(out, 'frame.html')).href);
    await shoot('frame-' + String(index).padStart(2, '0') + '.png', canvas.height);
  }
});

const list = (name, length) => writeFile(join(out, name), frames.flatMap((frame, index) =>
  Array(Math.round(frame[length] * 10)).fill("file 'frame-" + String(index).padStart(2, '0') + ".png'\nduration 0.1")).join('\n') + '\n');
await list('video.txt', 'video');
await list('short.txt', 'short');
const ffmpeg = (...options) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', ...options], { cwd: out });
ffmpeg('video.txt', '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-movflags', '+faststart', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', 'fleet-run.mp4');
ffmpeg('short.txt', '-vf', 'fps=10,scale=1200:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', 'fleet-run.gif');
await copyFile(join(out, 'fleet-run.mp4'), join(media, 'fleet-run.mp4'));
await copyFile(join(out, 'fleet-run.gif'), join(media, 'fleet-run.gif'));
await copyFile(join(out, 'frame-' + String(frames.findIndex(frame => frame.still)).padStart(2, '0') + '.png'), join(media, 'fleet-run.png'));
console.log('Updated ' + media + '. Every frame: ' + out);
