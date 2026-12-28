// Check the native text and actionable buttons exposed to Windows screen readers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { launchedHost, run, stats, visible } from './launch.mjs';
import { screens } from './accessibility-screens.mjs';

const execute = promisify(execFile);
async function read(client, page, title, text, buttons) {
  // On Windows Playwright starts Electron through a shell. Ask the browser process
  // for its own PID alongside its handle, so the ownership check sees the same pair.
  const { handle, owner } = await client.evaluate(({ BrowserWindow }) => {
    const buffer = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
    return { handle: String(buffer.length === 8 ? buffer.readBigUInt64LE() : buffer.readUInt32LE()), owner: process.pid };
  });
  for (const scale of [1, 2]) {
    await client.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor), scale);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    // Windows can still be populating the accessibility tree after a navigation.
    let missing;
    for (let attempt = 0; attempt < 4; attempt++) {
      const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', 'test/ui-flows/reader-window.ps1',
        '-WindowHandle', handle, '-FixtureProcess', String(owner)], { windowsHide: true, timeout: 15000 });
      const nodes = JSON.parse(stdout);
      const names = nodes.map(node => node.name).join(' ').replace(/\s+/g, ' ');
      missing = [...text.filter(label => !names.includes(label)),
        ...buttons.filter(label => !nodes.some(node => node.button && node.name.trim() === label))];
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
