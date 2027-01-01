// Electron-only end-to-end test of Orbit's browser. A scripted model reads each page exactly as a real model would
// (pageForModel) and picks controls by their numbers, on a made-up car rental site served from memory.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow, nativeImage } from 'electron';
import { BrowserPreview } from '../../src/main/browser-vision';
import { pageForModel, type BrowserAction, type PageRead } from '../../src/main/browse';
import { actOnPage, browseTestHooks, closeAllPages, closePages, controlKey, openPage, openedPage } from '../../src/main/browse-window';
import type { FleetTask } from '../../src/fleet-types';
import { executeApproval, runStep, type FleetBrowser } from '../../src/main/fleet/steps';

const site = 'rentals.sunline.example';
/** Another public site, and a public name whose address is on the local network. */
const pictures = 'pictures.cdn.example', inward = 'inward.example';
const reached: string[] = [];
const folder = app.commandLine.getSwitchValue('site');
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const prices: Record<string, [string, number]> = { eco: ['Economy', 38.5], cmp: ['Compact', 44], suv: ['Standard SUV', 71.25] };

async function serve(request: Request) {
  const url = new URL(request.url);
  reached.push(url.host);
  if (url.host === pictures) return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', { headers: { 'content-type': 'image/svg+xml' } });
  if (url.host !== site) return new Response('Not here', { status: 404 });
  if (url.pathname === '/') return new Response(await readFile(join(folder, 'index.html')), { headers: { 'content-type': 'text/html' } });
  if (url.pathname === '/chart') {
    const chart = '<!doctype html><body style="background:#75481a"><h1>Quarterly usage</h1>'
      + '<img alt="Chart" src="/graphic.svg" onload="document.title = &quot;Loaded chart&quot;">';
    return new Response(chart, { headers: { 'content-type': 'text/html' } });
  }
  if (url.pathname === '/away') return new Response(null, { status: 302, headers: { location: 'https://' + inward + '/' } });
  if (url.pathname === '/gallery') return new Response('<!doctype html><title>Gallery</title><h1>Gallery</h1><p id="seen"></p>' + [pictures, inward, '192.168.0.1']
    .map(host => `<img src="https://${host}/a.svg" onload="seen.textContent += ' shown:${host}'" onerror="seen.textContent += ' missing:${host}'">`).join(''), { headers: { 'content-type': 'text/html' } });
  if (url.pathname === '/graphic.svg') return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="red"/></svg>',
    { headers: { 'content-type': 'image/svg+xml' } });
  if (url.pathname === '/api/places') {
    await wait(1500); // Longer than the settle time, so only waiting for the request finds the list.
    const all = ['Phoenix Sky Harbor Airport (PHX)', 'Phoenix Downtown', 'Phoenix North', 'Tucson Airport (TUS)'];
    return json(all.filter(name => name.toLowerCase().includes((url.searchParams.get('q') ?? '').toLowerCase())));
  }
  const days = (query: URLSearchParams) => (Date.parse(query.get('back') ?? '') - Date.parse(query.get('pickup') ?? '')) / 86_400_000;
  if (url.pathname === '/api/quotes') {
    await wait(900);
    const query = url.searchParams;
    if (!query.get('place') || !(days(query) > 0)) return json({ error: 'Choose a location and both dates.' });
    const cars = Object.entries(prices).filter(([id]) => !query.get('car') || id === query.get('car'))
      .map(([id, [name, daily]]) => ({ id, name, daily: '$' + daily.toFixed(2) }));
    return json({ place: query.get('place'), cars });
  }
  if (url.pathname === '/quote') {
    const query = url.searchParams;
    const [name, daily] = prices[query.get('id') ?? ''] ?? ['Unknown', 0];
    const total = daily * days(query) + (query.get('miles') === 'true' ? 25 : 0);
    const body = `<!doctype html><title>Your quote</title><main><h1>Your quote</h1><p>${name} at ${query.get('place')}</p>`
      + `<p>${query.get('pickup')} to ${query.get('back')}, ${query.get('pay') === 'later' ? 'pay at the counter' : 'pay now'}</p>`
      + `<p>Total: $${total.toFixed(2)}</p><p><a href="/terms" target="_blank">Rental terms</a></p><button>Reserve</button></main>`;
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  }
  if (url.pathname === '/terms') return new Response('<!doctype html><title>Rental terms</title><main><h1>Rental terms</h1><p>Drivers must hold a valid licence.</p></main>', { headers: { 'content-type': 'text/html' } });
  return new Response('Not found', { status: 404 });
}

/** The number of the first control whose line matches, as a model would read it off the page. */
function pick(page: string, pattern: RegExp) {
  const line = page.split('\n').find(text => /^\[\d+\] /.test(text) && pattern.test(text));
  assert.ok(line, 'No control matches ' + pattern + ' in:\n' + page);
  return Number(/^\[(\d+)\]/.exec(line)![1]);
}

const owner = 'browse-test';
let reading = '';
let steps = 0;
async function act(action: BrowserAction, element?: number, text = '', submit = false, tab?: number) {
  steps++;
  // As in the app, the approval is for one exact control, and the step only runs on that control.
  const control = element === undefined ? undefined : openedPage(owner)?.control(element);
  const page = await actOnPage(owner, action, element, text, submit, control ? controlKey(control, openedPage(owner)!.url(), action, text, submit) : undefined, undefined, tab);
  reading = page ? pageForModel(page) : '';
  console.log('Step ' + steps + ': ' + action + (element ? ' ' + element : '') + (tab ? ' ' + tab : '') + (text ? ' "' + text + '"' : ''));
  return reading;
}

async function checkReview(png: Buffer) {
  const owner = new BrowserWindow({ show: false, width: 480, height: 720,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'review-fixture', backgroundThrottling: false } });
  const preview = new BrowserPreview();
  try {
    const connection = { id: 'fixture', kind: 'custom' as const, name: 'Viewer', model: 'chart-reader', url: 'https://viewer.example/v1' };
    const expired = { ...preview.stage('review', 'view', connection, Buffer.from(png)), expiresAt: Date.now() - 1 };
    const current = preview.stage('review', 'view', connection, Buffer.from(png));
    await owner.loadFile(join(__dirname, 'review', 'browser-review.html'));
    const choices = await owner.webContents.executeJavaScript('window.review(...' + JSON.stringify([expired, current]) + ')');
    assert.deepEqual(choices, [{ approved: true, receipt: current.receipt }]);
    const confirmed = preview.take('review', 'view', connection, choices[0].receipt);
    assert.ok(confirmed.equals(png), 'Only the exact picture shown on the PC can be shared');
    confirmed.fill(0);
    console.log('Review renderer: expired preview cleared, visible chart confirmed once.');
  } finally { preview.clear(); owner.destroy(); }
}

async function run() {
  const lookups: string[] = [];
  browseTestHooks.lookup = async host => { lookups.push(host); assert.ok([site, pictures, inward].includes(host)); return [{ address: host === inward ? '192.168.0.7' : '203.0.113.10' }]; };
  browseTestHooks.prepare = session => session.protocol.handle('https', serve);

  // Guards still hold with the test site in place.
  await assert.rejects(openPage(owner, 'http://localhost:9/'), /this computer or your local network/);

  // No late lookup may recreate a tab after Stop, or after web access was turned off and on.
  const lookup = browseTestHooks.lookup;
  for (const close of [() => closePages(owner), closeAllPages]) {
    let finish!: (addresses: { address: string }[]) => void;
    browseTestHooks.lookup = () => new Promise(resolve => { finish = resolve; });
    const opening = openPage(owner, 'https://' + site + '/chart');
    close();
    await assert.rejects(opening, /stopped/);
    finish([{ address: '203.0.113.10' }]);
    await Promise.resolve();
    assert.equal(openedPage(owner), undefined);
  }
  browseTestHooks.lookup = lookup;

  // Pictures load from any public host. A public name that points inward loads nothing, also after a redirect.
  const gallery = await openPage(owner, 'https://' + site + '/gallery');
  for (const seen of ['shown:' + pictures, 'missing:' + inward, 'missing:192.168.0.1']) assert.ok(gallery.text.includes(seen), seen + ' in ' + gallery.text);
  assert.ok(!reached.includes(inward) && !reached.includes('192.168.0.1'), 'Nothing inward was asked for');
  // Only these in-memory pages are asked before the check of a redirect ends. Over a real connection the request waits for it.
  await assert.rejects(openPage(owner, 'https://' + site + '/away').then(page => { if (!page.url.includes(inward)) throw new Error('kept out'); }));
  // One lookup when a page opens, and one for all its requests to the same host.
  assert.ok(lookups.filter(host => host === pictures).length === 1);
  console.log('Pictures load from public hosts only.');
  closePages(owner);

  const chart = await openPage(owner, 'https://' + site + '/chart');
  assert.equal(chart.title, 'Loaded chart');
  const tab = openedPage(owner)!;
  const view = tab.revision();
  const image = nativeImage.createFromBuffer(await tab.capture(view));
  console.log('Browser viewport:', image.getSize());
  assert.ok(image.getSize().width >= 1000, 'Capture a readable viewport');
  assert.ok(image.getSize().height >= 700);
  const pixel = image.crop({ x: 145, y: 170, width: 1, height: 1 }).toBitmap();
  assert.ok(pixel[2] > 240 && pixel[1] < 10, 'Capture includes the actual red chart, not a blank background');
  await checkReview(image.toPNG());
  await assert.rejects(actOnPage(owner, 'screenshot', undefined, '', false, undefined), /on the PC/);
  const page: PageRead = await openPage(owner, 'https://' + site + '/');
  await assert.rejects(tab.capture(view), /page changed/);
  await assert.rejects(tab.capture(tab.revision()), /private field/);
  reading = pageForModel(page);
  assert.match(reading, /\[\d+\] combo box "Pick-up location"/);
  assert.match(reading, /date field "Pick-up date" \(type as YYYY-MM-DD\)/);
  assert.match(reading, /menu "Car class" = "Any class" options: "Any class", "Economy", "Compact", "Standard SUV"/);
  assert.doesNotMatch(reading, /Minivan/, 'Disabled choices are not offered');

  // A location list that appears while typing, after a request in the background.
  await act('type', pick(reading, /combo box "Pick-up location"/), 'Phoen');
  assert.match(reading, /option "Phoenix Downtown"/, 'The suggestions are read after they load');
  await act('click', pick(reading, /option "Phoenix Downtown"/));
  assert.match(reading, /combo box "Pick-up location" = "Phoenix Downtown"/);

  // A date field drawn by the system takes the date directly.
  await assert.rejects(act('type', pick(reading, /date field "Pick-up date"/), 'next Friday'), /written as YYYY-MM-DD/);
  await act('type', pick(reading, /date field "Pick-up date"/), '2027-01-08');
  assert.match(reading, /date field "Pick-up date" = "2027-01-08"/);

  // A date picker drawn by the site: open it, then choose a day.
  await act('click', pick(reading, /dropdown "Return date Choose a date"/));
  await act('click', pick(reading, /calendar day "January 12, 2027"/));
  assert.match(reading, /dropdown "Return date January 12, 2027"/);

  // A menu, a radio button and a checkbox.
  await assert.rejects(act('select', pick(reading, /menu "Car class"/), 'Minivan'), /no single choice/);
  await act('select', pick(reading, /menu "Car class"/), 'standard suv');
  assert.match(reading, /menu "Car class" = "Standard SUV"/);
  await act('click', pick(reading, /radio button "Pay at the counter"/));
  assert.match(reading, /radio button "Pay at the counter" = "checked"/);
  await act('click', pick(reading, /checkbox "Unlimited miles"/));
  assert.match(reading, /checkbox "Unlimited miles" = "checked"/);

  // Never into a password field, even when asked.
  await assert.rejects(act('type', pick(reading, /password field/), 'hunter2'), /never into password fields/);

  // Results load in the background and are drawn a moment later: wait for them.
  await act('click', pick(reading, /button "Search cars"/));
  if (!/View quote for Standard SUV/.test(reading)) await act('wait', undefined, 'View quote');
  assert.match(reading, /1 cars at Phoenix Downtown/);
  await act('click', pick(reading, /link "View quote for Standard SUV"/));
  assert.match(reading, /Standard SUV at Phoenix Downtown/);
  assert.match(reading, /2027-01-08 to 2027-01-12, pay at the counter/);
  assert.match(reading, /Total: \$310\.00/, 'Four days at $71.25 and unlimited miles');

  // A link that opens a new window opens a tab beside the quote, and the quote stays in view.
  await act('click', pick(reading, /link "Rental terms"/));
  assert.match(reading, /Total: \$310\.00/);
  assert.match(reading, /Open tabs[^\n]*\n\[1\] Your quote - rentals\.sunline\.example \(this tab\)\n\[2\] /);
  await act('switch_tab', undefined, '', false, 2);
  assert.match(reading, /Drivers must hold a valid licence/);
  assert.match(reading, /\[2\] Rental terms - rentals\.sunline\.example \(this tab\)/);
  await act('close');
  assert.match(reading, /Total: \$310\.00/);
  assert.doesNotMatch(reading, /Open tabs/);

  // The model opens a second search in its own tab to compare, then closes it.
  reading = pageForModel(await openPage(owner, 'https://' + site + '/', undefined, true));
  assert.match(reading, /\[2\] Sunline Rentals: find a car - rentals\.sunline\.example \(this tab\)/);
  await act('type', pick(reading, /combo box "Pick-up location"/), 'Tucson');
  assert.match(reading, /option "Tucson Airport \(TUS\)"/);
  await act('switch_tab', undefined, '', false, 1);
  assert.match(reading, /Total: \$310\.00/);
  await act('switch_tab', undefined, '', false, 2);
  assert.match(reading, /combo box "Pick-up location" = "Tucson"/, 'Each tab keeps its own state');
  await assert.rejects(act('switch_tab', undefined, '', false, 3), /There is no tab 3/);
  await act('close');

  await act('back');
  assert.match(reading, /Find a car/);
  assert.equal(await act('close'), '');
  assert.equal(openedPage(owner), undefined);
  await fleetInParallel();
  console.log('Browser end-to-end test passed in ' + steps + ' steps.');
}

/** Three Fleet tasks, each with explicit input reviews, search three places at once, each in its own browser. */
async function fleetInParallel() {
  const browser: FleetBrowser = { open: openPage, act: actOnPage, page: openedPage, close: closePages };
  const places = ['Sky Harbor', 'North', 'Tucson'];
  const results = await Promise.all(places.map(async (place, index) => {
    const task = { id: 'parallel-' + index, title: place, goal: 'Find ' + place, provider: 'openai', model: 'm', autonomy: 'review', browse: 'allow',
      maxTurns: 10, status: 'running', health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0,
      consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1 } satisfies FleetTask;
    const call = async (name: string, args: Record<string, unknown>, review = false) => {
      const outcome = await runStep({ task, text: '', calls: [{ id: 'c', name, arguments: JSON.stringify(args) }], userData: '',
        signal: new AbortController().signal, browser });
      if (review) {
        assert.equal(outcome.approval?.kind, 'browser_action', 'Page input must wait for review');
        assert.equal(outcome.approval.params.action, args.action);
        assert.equal(outcome.approval.params.element, args.element);
        assert.equal(outcome.approval.params.text, args.text);
        assert.equal(outcome.approval.params.site, site);
        return executeApproval(task, outcome.approval, '', new AbortController().signal, browser);
      }
      assert.equal(outcome.approval, undefined);
      return outcome.toolResult ?? outcome.text ?? '';
    };
    let page = await call('browse_page', { url: 'https://' + site + '/' });
    page = await call('browser_action', { action: 'type', element: pick(page, /combo box "Pick-up location"/), text: place }, true);
    page = await call('browser_action', { action: 'click', element: pick(page, new RegExp('option "[^"]*' + place)) }, true);
    const chosen = /combo box "Pick-up location" = "([^"]+)"/.exec(page)?.[1];
    // A task may not type into a password field even when it may open pages automatically.
    assert.match(await call('browser_action', { action: 'type', element: pick(page, /password field/), text: 'x' }), /never into password fields/);
    assert.equal(await call('finish', { summary: 'Chose ' + chosen }), 'Chose ' + chosen + '\nSTATUS: DONE');
    assert.equal(openedPage('fleet:' + task.id), undefined, 'Finishing closes the task\'s browser');
    return chosen;
  }));
  assert.deepEqual(results, ['Phoenix Sky Harbor Airport (PHX)', 'Phoenix North', 'Tucson Airport (TUS)']);
  console.log('Three Fleet tasks searched at once: ' + results.join('; '));
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => undefined);
app.whenReady().then(run).then(() => { closeAllPages(); app.exit(0); }, error => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  closeAllPages();
  app.exit(1);
});
