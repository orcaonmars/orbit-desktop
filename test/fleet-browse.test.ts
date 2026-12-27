import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FleetBrowse, FleetTask } from '../src/fleet-types';
import type { PageControl, PageRead } from '../src/main/browse';
import { executeApproval, fleetRules, fleetToolNames, runStep, type FleetBrowser } from '../src/main/fleet/steps';
import { sanitizeTask } from '../src/main/fleet/store';
import { Fleet } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';

function taskFor(browse?: FleetBrowse): FleetTask {
  return { id: randomUUID(), title: 'Quotes', goal: 'Get a quote from each location', provider: 'openai', model: 'm', autonomy: 'review',
    ...(browse ? { browse } : {}), maxTurns: 10, status: 'running', health: 'healthy', healthNote: '', checkpoint: '', turns: [],
    interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1 };
}

/** A browser that records what it was asked to do and shows one page with a search field, a password field and a button. */
function fakeBrowser() {
  const calls: string[] = [];
  let open = false;
  const controls: PageControl[] = [{ ref: 1, kind: 'combo box', label: 'Location' }, { ref: 2, kind: 'password field', label: 'Password' },
    { ref: 3, kind: 'button', label: 'Search' }];
  const page = (url: string): PageRead => ({ url, title: 'Rentals', text: 'Find a car', links: [], controls });
  const browser: FleetBrowser = {
    async open(owner, url, _signal, newTab) { calls.push(['open', owner, url, newTab].join(' ')); open = true; return page(url); },
    async act(owner, action, ref, text, _submit, expected, _signal, tab) {
      calls.push(['act', owner, action, ref, text, expected?.replace('\u0000', '|'), tab].filter(item => item !== undefined && item !== '').join(' '));
      if (action === 'close') { open = false; return undefined; }
      return page('https://rentals.example/');
    },
    page: () => open ? { control: (ref: number) => controls.find(control => control.ref === ref), url: () => 'https://rentals.example/' } : undefined,
    close(owner) { calls.push('close ' + owner); open = false; },
  };
  return { browser, calls };
}

const call = (name: string, args: Record<string, unknown>) => [{ id: 'c1', name, arguments: JSON.stringify(args) }];
const step = (task: FleetTask, name: string, args: Record<string, unknown>, browser?: FleetBrowser) =>
  runStep({ task, text: '', calls: call(name, args), userData: '', signal: new AbortController().signal, browser });

describe('fleet tasks on web pages', () => {
  it.each(['allow', 'ask'] as const)('reviews the next tool after a page enters model history with %s', async browse => {
    const { browser, calls } = fakeBrowser();
    const hours = await readFile('test/fixtures/public-hours.html', 'utf8');
    const open = browser.open;
    browser.open = async (...args) => ({ ...await open(...args), text: hours });
    const fleet = new Fleet({ pool: new KeyPool(), runTurn: async ({ task, history, signal }) => {
      const followUp = history.some(message => message.text.includes('use the notes tool'));
      const request = followUp ? call('browser_action', { action: 'scroll_down' }) : call('browse_page', { url: 'https://rentals.example/' });
      const result = await runStep({ task, calls: request, text: '', userData: '', signal, browser });
      return { text: 'Checking hours', tokens: 5, ...result };
    } });
    const task = fleet.create({ goal: 'Check weekend hours', model: 'local', provider: 'ollama', browse });
    fleet.tick();
    await fleet.drain();
    if (browse === 'ask') {
      const first = task.approval!;
      expect(first.kind).toBe('browse_page');
      fleet.runApprovedStep(task.id, signal => executeApproval(task, first, '', signal, browser));
      await fleet.drain();
    }
    fleet.tick();
    await fleet.drain();
    expect(calls).toHaveLength(1);
    expect(task.approval?.kind).toBe('browser_action');
    expect(task.approval?.summary).toContain('Scroll down');
    const restored = sanitizeTask(JSON.parse(JSON.stringify(task)))!;
    expect(restored.reviewAfterPage).toBe(true);
    expect(sanitizeTask({ ...restored, reviewAfterPage: undefined })?.reviewAfterPage).toBe(true);
    expect(sanitizeTask({ ...restored, turns: [], pendingNudge: '' })?.reviewAfterPage).toBe(true);
    expect(fleetRules(restored, true).join('\n')).not.toContain('use finish');
    expect(fleetToolNames(restored, true)).toEqual(['browse_page', 'browser_action']);
    expect((await step(restored, 'browse_page', { url: 'https://library.example/' }, browser)).approval?.kind).toBe('browse_page');
    expect(calls).toHaveLength(1);
    const stale = { ...restored.approval!, params: { action: 'scroll_down', site: 'different.example' } };
    await expect(executeApproval(restored, stale, '', new AbortController().signal, browser)).rejects.toThrow('new review');
    await executeApproval(restored, restored.approval!, '', new AbortController().signal, browser);
    expect(calls).toHaveLength(2);
    expect(calls.at(-1)).toContain('scroll_down');
  });

  it('keeps workspace reads and automatic edits behind review after a page, even with the browser off', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'orbit-library-'));
    try {
      const file = join(workspace, 'hours.txt');
      await writeFile(file, 'Nine');
      const task: FleetTask = { ...taskFor('allow'), workspace, autonomy: 'auto', reviewAfterPage: true };
      for (const [name, params] of [['list_files', {}], ['read_file', { path: 'hours.txt' }], ['search_files', { pattern: 'Nine' }]] as const) {
        const proposal = await step(task, name, params);
        expect(proposal.toolResult).toBeUndefined();
        expect(proposal.approval?.kind).toBe(name);
        const saved = sanitizeTask({ ...task, status: 'needs-attention', approval: proposal.approval })!;
        const changed = { ...saved.approval!, params: { ...saved.approval!.params, path: 'other.txt' } };
        await expect(executeApproval(saved, changed, '', new AbortController().signal)).rejects.toThrow('new review');
        const result = await executeApproval(saved, saved.approval!, '', new AbortController().signal);
        expect(result).toContain(name === 'list_files' ? 'hours.txt' : 'Nine');
      }
      const edit = await step(task, 'write_file', { path: 'hours.txt', text: 'Ten' });
      expect(edit.approval?.kind).toBe('write_file');
      expect(await readFile(file, 'utf8')).toBe('Nine');
    } finally {
      await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it('offers the browser only to tasks the owner let open pages, while pages are on', () => {
    expect(fleetToolNames({}, false)).toEqual([]);
    expect(fleetToolNames({}, true)).toEqual(['ask_user', 'finish', 'browse_page', 'browser_action']);
    expect(fleetToolNames({ workspace: 'C:\\work' }, true)).toContain('read_file');
    expect(fleetRules({}, false)).toEqual([]);
    expect(fleetRules({}, true).join('\n')).toMatch(/orbit-tool[\s\S]*browse_page/);
  });

  it('leaves a text task without the browser as plain text', async () => {
    expect(await step(taskFor(), 'browse_page', { url: 'https://rentals.example/' })).toEqual({});
    const { browser } = fakeBrowser();
    expect((await step(taskFor('ask'), 'read_file', { path: 'a.txt' }, browser)).toolResult).toMatch(/could not be used/);
  });

  it('does not open an automatic page if its checkpoint fails', async () => {
    const { browser, calls } = fakeBrowser();
    const outcome = await runStep({ task: taskFor('allow'), text: '', userData: '', browser,
      signal: new AbortController().signal, calls: call('browse_page', { url: 'https://rentals.example/' }),
      beforeEffect: async () => { throw new Error('No space'); } });
    expect(outcome.toolResult).toContain('No space');
    expect(calls).toEqual([]);
  });

  it('does not translate a lost response from an active operation into an automatic retry', async () => {
    const { browser } = fakeBrowser();
    const task = taskFor('allow');
    browser.open = async () => { throw new Error('Lost response'); };
    await expect(runStep({ task, text: '', userData: '', browser, signal: new AbortController().signal,
      calls: call('browse_page', { url: 'https://rentals.example/' }),
      beforeEffect: async () => { task.effectInFlight = true; } })).rejects.toThrow('Lost response');
  });

  it('asks before opening a page, and refuses local addresses without asking', async () => {
    const { browser, calls } = fakeBrowser();
    const task = taskFor('ask');
    const outcome = await step(task, 'browse_page', { url: 'https://rentals.example/phoenix', new_tab: true }, browser);
    expect(outcome.approval).toMatchObject({ kind: 'browse_page', summary: 'Open a web page in a new tab', detail: 'https://rentals.example/phoenix',
      params: { url: 'https://rentals.example/phoenix', new_tab: 'yes' } });
    expect((await step(task, 'browse_page', { url: 'http://192.168.1.1/' }, browser)).toolResult).toMatch(/local network/);
    expect(calls).toEqual([]);
    const text = await executeApproval(task, outcome.approval!, '', new AbortController().signal, browser);
    expect(text).toContain('<<<WEB PAGE>>>');
    expect(calls).toEqual(['open fleet:' + task.id + ' https://rentals.example/phoenix true']);
    await expect(executeApproval(task, outcome.approval!, '', new AbortController().signal)).rejects.toThrow(/turned off/);
  });

  it('names the exact control on a click, runs moves at once and refuses password fields', async () => {
    const { browser, calls } = fakeBrowser();
    const task = taskFor('ask');
    expect((await step(task, 'browser_action', { action: 'click', element: 3 }, browser)).toolResult).toMatch(/No page is open/);
    await browser.open('fleet:' + task.id, 'https://rentals.example/', undefined, false);
    const click = await step(task, 'browser_action', { action: 'click', element: 3 }, browser);
    expect(click.approval).toMatchObject({ kind: 'browser_action', summary: 'Click on rentals.example', detail: '[3] button "Search"',
      params: { action: 'click', element: 3, key: expect.stringMatching(/^[a-f0-9]{64}$/), site: 'rentals.example' } });
    const typing = await step(task, 'browser_action', { action: 'type', element: 1, text: 'Phoenix', submit: true }, browser);
    expect(typing.approval?.detail).toBe('[1] combo box "Location"\nPhoenix\nThen presses Enter.');
    expect((await step(task, 'browser_action', { action: 'type', element: 2, text: 'secret' }, browser)).toolResult).toMatch(/never into password fields/);
    expect((await step(task, 'browser_action', { action: 'click', element: 9 }, browser)).toolResult).toMatch(/no control 9/);
    expect((await step(task, 'browser_action', { action: 'scroll_down' }, browser)).toolResult).toContain('Find a car');
    await executeApproval(task, click.approval!, '', new AbortController().signal, browser);
    expect(calls.slice(1)).toEqual(['act fleet:' + task.id + ' scroll_down', 'act fleet:' + task.id + ' click 3 ' + click.approval!.params.key]);
  });

  it('allows reading many pages but waits for review before interacting with any control', async () => {
    const { browser, calls } = fakeBrowser();
    const task = taskFor('allow');
    await browser.open('fleet:' + task.id, 'https://rentals.example/', undefined, false);
    const click = await step(task, 'browser_action', { action: 'click', element: 3 }, browser);
    const typing = await step(task, 'browser_action', { action: 'type', element: 1, text: 'Phoenix' }, browser);
    expect(click.approval?.kind).toBe('browser_action');
    expect(typing.approval?.kind).toBe('browser_action');
    expect(calls).toHaveLength(1);
    const reviewed = typing.approval!;
    const changed = { ...reviewed, params: { ...reviewed.params, text: 'Tucson' } };
    await expect(executeApproval(task, changed, '', new AbortController().signal, browser)).rejects.toThrow('new review');
    const page = browser.page;
    browser.page = owner => ({ ...page(owner)!, url: () => 'https://rentals.example/other' });
    await expect(executeApproval(task, click.approval!, '', new AbortController().signal, browser)).rejects.toThrow('new review');
    expect(calls).toHaveLength(1);
  });

  it('never grants screenshots through a Fleet page or approval', async () => {
    const { browser, calls } = fakeBrowser();
    const task = taskFor('allow');
    await browser.open('fleet:' + task.id, 'https://rentals.example/', undefined, false);
    const shot = await step(task, 'browser_action', { action: 'screenshot' }, browser);
    expect(shot.approval).toBeUndefined();
    expect(shot.toolResult).toMatch(/separate preview/);
    expect(calls).toHaveLength(1);
  });

  it('opens allowed pages, moves between tabs and closes the browser on finish', async () => {
    const { browser, calls } = fakeBrowser();
    const task = taskFor('allow');
    expect((await step(task, 'browse_page', { url: 'https://rentals.example/' }, browser)).toolResult).toContain('[1] combo box "Location"');
    expect((await step(task, 'browser_action', { action: 'select', element: 3, text: 'SUV' }, browser)).toolResult).toMatch(/only on a menu/);
    expect((await step(task, 'browser_action', { action: 'switch_tab', tab: 2 }, browser)).toolResult).toContain('Find a car');
    expect((await step(task, 'browser_action', { action: 'close' }, browser)).toolResult).toBe('Closed the last tab.');
    expect((await step(task, 'finish', { summary: 'Three quotes found.' }, browser)).text).toBe('Three quotes found.\nSTATUS: DONE');
    expect(calls.at(-1)).toBe('close fleet:' + task.id);
    expect(calls).toContain('act fleet:' + task.id + ' switch_tab 2');
  });

  it('keeps the web page setting and web approvals across a restart, and drops unknown values', () => {
    const task = { ...taskFor('allow'), approval: { id: randomUUID(), kind: 'browser_action', summary: 'Click on rentals.example', detail: '[3] button "Search"',
      params: { action: 'click', element: 3 }, requestedAt: 1 } };
    const saved = sanitizeTask(JSON.parse(JSON.stringify(task)));
    expect(saved?.browse).toBe('allow');
    expect(saved?.approval?.kind).toBe('browser_action');
    expect(sanitizeTask({ ...task, browse: 'always' })?.browse).toBeUndefined();
  });
});
