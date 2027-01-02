// Whole journeys through the real, built app: its own main process, storage and network code, a new profile
// for each journey and a pretend provider on loopback. Run "npm run build" first.
//   node test/journeys/run.mjs [part of a journey's name]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { model, startProvider } from './provider.mjs';

const executablePath = join(execFileSync(process.execPath, ['scripts/run-electron.mjs', '--prepare'], { encoding: 'utf8' }).trim(), 'electron.exe');
const results = resolve('.cache/journeys');
const visible = locator => locator.waitFor({ state: 'visible' });
const gone = locator => locator.waitFor({ state: 'detached' });
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function open(profile) {
  const env = { ...process.env, ORBIT_HEADLESS: '1', ORBIT_LANGUAGE: 'en' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath, env, timeout: 60_000,
    args: [resolve('test/journeys/app.cjs'), '--user-data-dir=' + profile] });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return { app, page, async close() {
    const lost = await app.evaluate(() => globalThis.journey.gone);
    await app.close();
    assert.deepEqual(lost, [], 'A process of the app died');
    assert.deepEqual(errors, [], 'Uncaught errors in the window');
  } };
}

/** The first run, up to the first empty chat, with the pretend provider as an OpenAI compatible server. */
async function connect(page, url) {
  await page.locator('[data-route="key"]').click();
  await page.locator('[data-provider]').selectOption('custom');
  await page.getByRole('textbox', { name: 'Base URL', exact: true }).fill(url);
  await button(page, 'Find models').click();
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOption(model);
  await button(page, 'Test model').click();
  await button(page, 'Start chatting').click();
  await visible(page.locator('#message-box'));
}
async function send(page, text) {
  await page.locator('#message-box').fill(text);
  await button(page, 'Send message').click();
}
const palette = async (page, words, result) => {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Find a chat or action' }).fill(words);
  await visible(page.getByRole('option', { name: result, selected: true }));
  await page.keyboard.press('Enter');
};

const journeys = {
  'first run, a reply, and the chat after a restart': async ({ page, provider, reopen }) => {
    await connect(page, provider.url);
    await send(page, 'hello there');
    await visible(page.getByText('Echo: hello there', { exact: true }));
    assert.equal(provider.sent('hello there'), 1);
    page = (await reopen()).page;
    await page.locator('.chat-history-title').filter({ hasText: 'hello there' }).click();
    await visible(page.getByText('Echo: hello there', { exact: true }));
    assert.equal(provider.sent('hello there'), 1, 'A restart sends nothing again');
  },

  'stop ends a reply and the next message works': async ({ page, provider }) => {
    await connect(page, provider.url);
    await send(page, 'slow please');
    await visible(page.getByText(/word5 /));
    await button(page, 'Stop').click();
    await gone(button(page, 'Stop'));
    assert.equal(await page.getByText(/finished\./).count(), 0);
    await send(page, 'after the stop');
    await visible(page.getByText('Echo: after the stop', { exact: true }));
    assert.equal(provider.sent('slow please'), 1);
  },

  'a change is written only after Allow': async ({ app, page, provider, folder }) => {
    await writeFile(join(folder, 'notes.txt'), 'old\n');
    await connect(page, provider.url);
    await app.evaluate((_electron, path) => { globalThis.journey.folder = path; }, folder);
    await palette(page, 'Open folder', 'Open folder');
    const openFolder = page.locator('main').getByRole('button', { name: 'Open folder', exact: true });
    await openFolder.click();
    // Without trust the folder is not opened.
    while (!(await app.evaluate(() => globalThis.journey.asked)).includes('Trust this folder?')) await page.waitForTimeout(50);
    await visible(openFolder);
    await app.evaluate(() => { globalThis.journey.answer = 'Trust and continue'; });
    await openFolder.click();
    await visible(page.locator('.access-chip').filter({ hasText: 'Ask first' }));
    await page.locator('.mode-chip').click();
    await page.locator('.mode-menu[open] .flyout button').filter({ hasText: 'Act' }).first().click();
    const card = page.locator('.review-card');

    await send(page, 'tool write_file {"path":"no.txt","text":"never"}');
    await visible(card);
    assert.deepEqual(await readdir(folder), ['notes.txt'], 'Nothing is written while Orbit asks');
    await card.locator('.approval-actions .secondary').last().click();
    await gone(card);
    await button(page, 'Send message').waitFor();
    assert.deepEqual(await readdir(folder), ['notes.txt'], 'Nothing is written after a no');

    await send(page, 'tool write_file {"path":"yes.txt","text":"written"}');
    await visible(card);
    await card.locator('.approval-actions .primary').click();
    await gone(card);
    await visible(page.getByText('The tool said: Updated yes.txt.', { exact: true }));
    assert.equal(await readFile(join(folder, 'yes.txt'), 'utf8'), 'written');
    assert.equal(await readFile(join(folder, 'notes.txt'), 'utf8'), 'old\n');
  },

  'a failed save keeps Orbit open and is made good later': async ({ app, page, provider, reopen }) => {
    await connect(page, provider.url);
    await app.evaluate(() => {
      const files = process.getBuiltinModule('node:fs/promises');
      globalThis.journey.write = files.writeFile;
      files.writeFile = async () => { throw Object.assign(new Error('The disk is full.'), { code: 'ENOSPC' }); };
    });
    await page.locator('#message-box').fill('words that are not on the disk yet');
    while (!(await app.evaluate(() => globalThis.journey.asked)).some(message => message.includes('the disk is full'))) await page.waitForTimeout(50);
    // The warning asks the person to keep Orbit open, so its only button must not close it.
    await page.waitForTimeout(500);
    assert.equal(page.isClosed(), false, 'The warning closed Orbit');
    await app.evaluate(() => { process.getBuiltinModule('node:fs/promises').writeFile = globalThis.journey.write; });
    await page.locator('#message-box').press('End');
    await page.locator('#message-box').pressSequentially('!');
    page = (await reopen()).page;
    await page.locator('.chat-history-title').filter({ hasText: 'New chat' }).click();
    await page.waitForFunction(() => document.querySelector('#message-box')?.value === 'words that are not on the disk yet!');
  },

  'a saved prompt and a setting are kept': async ({ page, provider, reopen }) => {
    await connect(page, provider.url);
    await button(page, 'Library').click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Weekly note');
    await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Write my weekly note.');
    await button(page, 'Save prompt').click();
    await visible(page.getByText('Weekly note', { exact: true }).first());
    await button(page, 'Close library').click();
    await button(page, 'Settings').click();
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('zh-CN');
    await visible(page.getByRole('heading', { name: '设置', exact: true }));
    page = (await reopen()).page;
    await visible(button(page, '设置'));
    await button(page, '设置').click();
    await page.getByRole('combobox', { name: '语言', exact: true }).selectOption('en');
    await button(page, 'Close settings').click();
    await button(page, 'Library').click();
    await visible(page.getByText('Weekly note', { exact: true }).first());
  },

  'the phone page shows a code only after it is asked for': async ({ page, provider }) => {
    await connect(page, provider.url);
    await button(page, 'Phone').click();
    await visible(page.getByText('Off. Nothing on this PC listens for phones.'));
    // One press turns the access on and shows the code. The page says so first.
    assert.equal(await button(page, 'Show pairing code').isEnabled(), true);
    await visible(page.getByText('This also turns on “Let paired phones connect”, so paired phones can reach this PC.', { exact: true }));
    assert.equal(await page.getByRole('img', { name: 'Pairing code' }).count(), 0);
  },

  'the command palette finds a chat and an action': async ({ page, provider }) => {
    await connect(page, provider.url);
    await send(page, 'the museum tour');
    await visible(page.getByText('Echo: the museum tour', { exact: true }));
    await page.keyboard.press('Control+n');
    await visible(page.getByRole('button', { name: /Drop screenshots/ }));
    await palette(page, 'museum', /museum tour/);
    await visible(page.getByText('Echo: the museum tour', { exact: true }));
    await palette(page, 'Settings', /^Settings/);
    await visible(page.getByRole('heading', { name: 'Settings', exact: true }));
  },

  'a temporary chat leaves nothing on the disk': async ({ page, provider, profile, reopen }) => {
    await connect(page, provider.url);
    await button(page, 'Temporary chat').click();
    await send(page, 'sundial secret');
    await visible(page.getByText('Echo: sundial secret', { exact: true }));
    page = (await reopen()).page;
    await visible(page.locator('#message-box'));
    assert.equal(await page.getByText(/sundial secret/).count(), 0);
    const kept = [];
    for (const entry of await readdir(profile, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const bytes = await readFile(join(entry.parentPath, entry.name)).catch(() => Buffer.alloc(0));
      if (bytes.includes('sundial secret') || bytes.includes(Buffer.from('sundial secret', 'utf16le'))) kept.push(entry.name);
    }
    assert.deepEqual(kept, [], 'Files that still hold the temporary chat');
  },

  'a failing and a missing provider are explained': async ({ page, provider }) => {
    await connect(page, provider.url);
    await send(page, 'please fail');
    await visible(page.getByText('OpenAI compatible is unavailable right now. Try again later.'));
    await visible(button(page, 'Try again'));
    await send(page, 'works again');
    await visible(page.getByText('Echo: works again', { exact: true }));
    await provider.stop();
    await send(page, 'anyone there');
    await visible(page.getByText(/Nothing answered at/).first());
    await visible(page.locator('#message-box'));
  },
};

await rm(results, { recursive: true, force: true });
await mkdir(results, { recursive: true });
const wanted = process.argv[2] ?? '';
let failed = 0;
for (const [name, journey] of Object.entries(journeys).filter(([title]) => title.includes(wanted))) {
  const profile = await mkdtemp(join(tmpdir(), 'orbit-journey-'));
  const folder = await mkdtemp(join(tmpdir(), 'orbit-journey-folder-'));
  const provider = await startProvider();
  let running = await open(profile);
  const reopen = async () => { await running.close(); return running = await open(profile); };
  try {
    await journey({ ...running, provider, folder, profile, reopen });
    await running.close();
    console.log('passed  ' + name);
  } catch (error) {
    failed++;
    const file = join(results, name.replace(/\W+/g, '-'));
    await running.page.screenshot({ path: file + '.png' }).catch(() => {});
    await writeFile(file + '.txt', error.stack + '\n\n' + await running.page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => 'The page did not answer.'));
    await running.app.close().catch(() => {});
    console.error('FAILED  ' + name + '\n' + error.stack);
  } finally {
    await provider.stop().catch(() => {});
    for (const path of [profile, folder]) await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
if (failed) { console.error(failed + ' failed. Pictures and page texts are in .cache/journeys.'); process.exitCode = 1; }
