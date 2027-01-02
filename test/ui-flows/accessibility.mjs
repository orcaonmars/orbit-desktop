// Checks the real, rendered app for WCAG 2.0, 2.1 and 2.2 A and AA problems with axe-core, after a build.
// `npm run test:accessibility -- "fleet lead"` runs only the screens with those words in their name.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { launchedHost, run } from './launch.mjs';
import { keyboardChecks } from './accessibility-keyboard.mjs';
import { layoutChecks } from './layout.mjs';
import { screens } from './accessibility-screens.mjs';

const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const options = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  // axe leaves this WCAG 2.2 AA rule off unless it is asked for by name.
  rules: { 'target-size': { enabled: true } },
  resultTypes: ['violations', 'incomplete'],
};
const views = [
  { name: '100%', width: 1280, height: 800, zoom: 1 },
  // 400 by 300 in CSS pixels: a small window at 200%.
  { name: '200%', width: 800, height: 600, zoom: 2 },
];
const themes = ['dark', 'light'];
const windows = 3;

/**
 * The only exception. The list of commands and files opens over the page while someone types / or @, and can cover part
 * of a button behind it. axe counts the list as a neighboring target and then calls that button too small. The list is
 * gone after a choice or Escape, and the same buttons are checked uncovered on the other screens.
 */
const behindMenu = (page, target) => page.evaluate(selector => {
  const button = document.querySelector(selector)?.getBoundingClientRect(), menu = document.querySelector('.composer-menu');
  if (!button || !menu || menu.contains(document.querySelector(selector))) return false;
  const area = menu.getBoundingClientRect();
  return button.width >= 24 && button.height >= 24
    && button.left < area.right && button.right > area.left && button.top < area.bottom && button.bottom > area.top;
}, target);

async function show(client, page, name, view) {
  const { route, scene = route, open } = screens[name];
  await page.setViewportSize({ width: view.width, height: view.height });
  await client.evaluate(({ app, BrowserWindow }, [scene, route, zoom]) => {
    app.flowProbe.scene(scene, route, 'dark');
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom);
  }, [scene, route, view.zoom]);
  await page.goto('orbit://app/index.html?fixture=' + route);
  await open(page);
  await page.evaluate(axe);
}
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(item => item.effect?.getComputedTiming().endTime !== Infinity).map(item => item.finished.catch(() => undefined)));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}
const audit = (page, options) => page.evaluate(options => window.axe.run(document, options), options);

/** Contrast gets a window as tall as the page, because axe can't measure text that is scrolled out of sight. */
async function contrast(page, view) {
  const hidden = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('*')]
    .filter(item => /auto|scroll/.test(getComputedStyle(item).overflowY)).map(item => item.scrollHeight - item.clientHeight)));
  await page.setViewportSize({ width: view.width, height: view.height + hidden * view.zoom });
  await settle(page);
  const result = await audit(page, { ...options, rules: {}, runOnly: { type: 'rule', values: ['color-contrast'] } });
  await page.setViewportSize({ width: view.width, height: view.height });
  return result;
}
/** Everything axe reports for the page as it is now, one entry for each element. */
async function check(page, view) {
  await settle(page);
  const results = [await audit(page, { ...options, rules: { ...options.rules, 'color-contrast': { enabled: false } } }), await contrast(page, view)];
  const list = kind => results.flatMap(result => result[kind]).flatMap(rule => rule.nodes.map(node => ({
    rule: rule.id, impact: rule.impact, help: rule.help, target: node.target.flat().join(' '), html: node.html, why: node.failureSummary.replace(/\s+/g, ' ') })));
  const violations = [];
  let covered = 0;
  for (const item of list('violations')) {
    if (item.rule === 'target-size' && await behindMenu(page, item.target)) covered++; else violations.push(item);
  }
  return { violations, unsure: list('incomplete').length, covered };
}

/** A check that can't fail proves nothing: break one page on purpose and expect to hear about each problem. */
async function proveItFails(client, page) {
  await show(client, page, 'empty chat', views[0]);
  await page.evaluate(() => {
    const send = document.querySelector('.send-button'), caption = document.querySelector('.model-chip');
    send.removeAttribute('aria-label'); send.removeAttribute('title');
    caption.style.cssText = 'color:#444;background:#333';
    const tiny = Array.from({ length: 2 }, () => Object.assign(document.createElement('button'), { textContent: 'x', style: 'width:9px;height:9px;padding:0;font-size:8px' }));
    document.querySelector('.thread-bar').append(...tiny);
  });
  const found = new Set((await check(page, views[0])).violations.map(item => item.rule));
  for (const rule of ['button-name', 'color-contrast', 'target-size']) assert.ok(found.has(rule), 'The check missed a seeded ' + rule + ' problem');
}

// axe-core is a test tool. None of it may be in what Pagoda ships.
for (const entry of await readdir('dist', { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && /\.(?:c?js|html|css)$/.test(entry.name)) {
    assert.ok(!/axe-core|dequeuniversity/i.test(await readFile(join(entry.parentPath, entry.name), 'utf8')), 'axe-core reached the build in ' + entry.name);
  }
}

const only = process.argv[2] ?? '';
const names = Object.keys(screens).filter(name => name.includes(only));
assert.ok(names.length, 'No screen has “' + only + '” in its name.');
const problems = new Map();
const report = (rule, where, item) => {
  const key = rule + '\n' + item.html;
  if (!problems.has(key)) problems.set(key, { rule, ...item, where: [] });
  problems.get(key).where.push(where);
};
let unsure = 0, covered = 0, pages = 0;
const queue = [proveItFails, ...(only ? [] : [...keyboardChecks, ...layoutChecks]), ...views.flatMap(view => names.map(name => ({ name, view })))];
async function work(client, page) {
  await launchedHost(client);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (let job = queue.shift(); job; job = queue.shift()) {
    if (typeof job === 'function') {
      try { await job(client, page, (name, view = views[0]) => show(client, page, name, view)); }
      catch (error) { if (page.isClosed()) throw error; report(job.name, job === proveItFails ? 'a page broken on purpose' : 'named below', { html: '', target: '', help: 'this keyboard, focus or layout check failed', why: error.message }); }
      continue;
    }
    const { name, view } = job;
    try {
      await show(client, page, name, view);
      for (const theme of themes) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
        const result = await check(page, view);
        for (const item of result.violations) report(item.rule, name + ' (' + theme + ', ' + view.name + ')', item);
        unsure += result.unsure; covered += result.covered; pages++;
      }
    } catch (error) {
      if (page.isClosed()) throw error;
      report('screen did not open', name + ' (' + view.name + ')', { html: name, target: '', help: 'The check could not reach this state', why: error.message });
    }
  }
}
const started = Date.now();
try {
  await Promise.all(Array.from({ length: windows }, () => run('accessibility', work)));
} finally {
  for (const { rule, impact, help, target, html, why, where } of problems.values()) {
    console.error('\n' + rule + (impact ? ' (' + impact + ')' : '') + ': ' + help
      + '\n  Screen:  ' + where.slice(0, 4).join(', ') + (where.length > 4 ? ' and ' + (where.length - 4) + ' more' : '')
      + (target ? '\n  Element: ' + target + '\n           ' + html.slice(0, 200) : '') + '\n  Why:     ' + why.slice(0, 1500));
  }
}
console.log('\nAccessibility: ' + problems.size + ' problems. ' + names.length + ' screens, ' + pages + ' checks (dark, light, 100%, 200%) in '
  + Math.round((Date.now() - started) / 1000) + ' s. axe could not decide on ' + unsure + ' items. '
  + covered + ' buttons were partly behind an open menu.');
if (problems.size) process.exitCode = 1;
