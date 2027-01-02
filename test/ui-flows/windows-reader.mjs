// Check the native text and actionable buttons exposed to Windows screen readers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { launchedHost, run, stats, visible } from './launch.mjs';
import { screens } from './accessibility-screens.mjs';

const execute = promisify(execFile);
/**
 * Reads the window once. On a busy runner Windows can take longer than one call may last, so a call that was cut off
 * is tried again until the deadline. Any other error is a real one.
 */
async function nodes(handle, owner, deadline) {
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('Windows UI Automation did not answer in time.');
    try {
      const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', 'test/ui-flows/reader-window.ps1',
        '-WindowHandle', handle, '-FixtureProcess', String(owner)], { windowsHide: true, timeout: Math.min(15000, left), maxBuffer: 16 * 1024 * 1024 });
      return JSON.parse(stdout);
    } catch (error) {
      if (!error.killed && error.signal !== 'SIGTERM') throw error;
      console.log('Windows UI Automation took too long. Trying again.');
    }
  }
}
async function read(client, page, title, text, buttons) {
  // On Windows Playwright starts Electron through a shell. Ask the browser process
  // for its own PID alongside its handle, so the ownership check sees the same pair.
  const { handle, owner } = await client.evaluate(({ BrowserWindow }) => {
    const buffer = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
    return { handle: String(buffer.length === 8 ? buffer.readBigUInt64LE() : buffer.readUInt32LE()), owner: process.pid };
  });
  // The first question makes Chromium build its accessibility tree. Its answer may still be empty, so it isn't judged.
  await nodes(handle, owner, Date.now() + 60_000);
  for (const scale of [1, 2]) {
    await client.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor), scale);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    // Windows can still be populating the accessibility tree after a navigation.
    const deadline = Date.now() + 60_000;
    let missing;
    for (let attempt = 0; attempt < 4; attempt++) {
      const found = await nodes(handle, owner, deadline);
      const names = found.map(node => node.name).join(' ').replace(/\s+/g, ' ');
      missing = [...text.filter(label => !names.includes(label)),
        ...buttons.filter(label => !found.some(node => node.button && node.name.trim() === label))];
      if (!missing.length) break;
      await delay(250);
    }
    assert.deepEqual(missing, [], title + ' at ' + scale * 100 + '% is missing text or enabled buttons in Windows UI Automation');
    console.log(title + ' at ' + scale * 100 + '% passed Windows UI Automation.');
  }
}

for (const flow of ['approvals', 'plans', 'accessibility']) {
  await run(flow, async (client, page) => {
    await launchedHost(client);
    await client.evaluate(({ app }) => app.setAccessibilitySupportEnabled(true));
    if (flow === 'accessibility') {
      const { scene, route, open } = screens['failed reply'];
      await client.evaluate(({ app }, [scene, route]) => app.flowProbe.scene(scene, route, 'dark'), [scene, route]);
      await page.goto('orbit://app/index.html?fixture=' + route);
      await open(page);
      await read(client, page, 'Failed reply', ['turned down the API key', 'Check it in Settings'], ['Try again', 'Open Settings']);
    } else {
      const approval = flow === 'approvals';
      await page.locator('.chat-history-title').filter({ hasText: approval ? 'Run the tests' : 'First visit' }).click();
      await visible(page.locator('.review-card'));
      if (approval) {
        await read(client, page, 'Approval', ['Run this command?', 'npm test'], ['Run once', 'Don’t run']);
        assert.deepEqual((await stats(client)).decided, []);
      } else {
        await read(client, page, 'Plan', ['Plan ready', 'Add the tides.'], ['Edit plan', 'Comment on step 2', 'Run plan', 'Keep planning']);
        assert.deepEqual((await stats(client)).plans, []);
      }
    }
  });
}
