import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FleetKey, FleetSnapshot } from '../src/fleet-types';
import type { McpStatus } from '../src/main/mcp/registry';
import { externalKey, type Permission } from '../src/preferences';
import { FleetKeys, McpServers } from '../src/ui/fleet-keys';

// Both sections load their data in effects, which never run in a server render, so each useState call
// gets a starting value by its position. The order is read from the source itself.
const seeds = vi.hoisted(() => ({ values: new Map<number, unknown>(), next: 0 }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  const useState = (initial: unknown) => {
    const index = seeds.next++;
    return actual.useState(seeds.values.has(index) ? seeds.values.get(index) : initial);
  };
  return { ...actual, default: { ...actual, useState }, useState };
});

const source = readFileSync(resolve(__dirname, '..', 'src', 'ui', 'fleet-keys.tsx'), 'utf8').replace(/\r\n/g, '\n');
const order = (name: string) => [...source.split('export function ' + name + '(')[1].split('\nexport ')[0].matchAll(/const \[(\w+), \w+\] = useState/g)].map(match => match[1]);
const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

function draw(names: string[], state: Record<string, unknown>, element: React.ReactElement) {
  seeds.values.clear();
  seeds.next = 0;
  for (const [name, value] of Object.entries(state)) {
    expect(names).toContain(name);
    seeds.values.set(names.indexOf(name), value);
  }
  return renderToStaticMarkup(element);
}
const renderKeys = (state: Record<string, unknown> = {}) => draw(order('FleetKeys'), state, <FleetKeys/>);
const renderServers = (state: Record<string, unknown> = {}, policy?: Record<string, Permission>) =>
  draw(order('McpServers'), state, <McpServers policy={policy} change={noop}/>);

afterEach(() => { seeds.values.clear(); seeds.next = 0; });

const key = (id: string, state: FleetKey['state'], extra: Partial<FleetKey> = {}): FleetKey => ({
  id, provider: 'openai', label: 'Key ' + id, mask: '…' + id.padStart(4, '0'), enabled: state !== 'disabled',
  requests: 12, tokens: 15_400, rateLimits: 0, failures: 0, state, ...extra,
});

const snapshot = (extra: Partial<FleetSnapshot> = {}): FleetSnapshot => ({
  now: 0, concurrency: 4, keys: [], tasks: [],
  totals: { keys: 3, ready: 2, cooling: 1, requests: 1_250, tokens: 2_500_000, rateLimits: 7, running: 1, queued: 2 }, ...extra,
});

describe('fleet keys', () => {
  it('names the key in each row action', () => {
    const html = renderKeys({ snapshot: snapshot({ keys: [key('1', 'ready'), key('2', 'disabled')] }) });
    for (const name of ['Turn off Key 1', 'Remove Key 1', 'Turn on Key 2', 'Remove Key 2']) expect(html).toContain('aria-label="' + name + '"');
  });

  it('shows loading and empty states', () => {
    expect(renderKeys()).toContain('Loading keys…');
    const empty = renderKeys({ snapshot: snapshot() });
    expect(empty).toContain('No keys yet. Paste one or more keys above, then choose Add keys.');
    expect(empty).toContain('<button class="primary" disabled="">Add keys</button>');
  });

  it('labels each key state with its tooltip, wait and usage', () => {
    const keys = [
      key('1', 'ready'), key('2', 'busy'),
      key('3', 'cooling', { cooldownUntil: 45_000, rateLimits: 3 }),
      key('4', 'disabled', { disabledReason: 'The provider rejected this key.' }),
    ];
    const html = renderKeys({ snapshot: snapshot({ keys }), now: 0 });
    expect(html).toContain('<span class="fleet-pill ready">Ready</span>');
    expect(html).toContain('<span class="fleet-pill busy">In use</span>');
    expect(html).toContain('title="The provider asked Pagoda to wait. Pagoda uses this key again when the wait ends.">Resting · 45 s</span>');
    expect(html).toContain('title="Pagoda does not use this key. Choose Turn on to use it again.">Off</span>');
    expect(html).toContain('<small>OpenAI · …0001</small>');
    expect(html).toContain('12 requests · 15.4K tokens · Limits: 3');
    expect(html).toContain('<span class="fleet-key-note">The provider rejected this key.</span>');
    expect(count(html, '>Turn off</button>')).toBe(3);
    expect(count(html, '>Turn on</button>')).toBe(1);
    expect(html).toContain('disabled="" title="Stop the task using this key first">Remove</button>');
    expect(count(html, 'title="Remove this key">Remove</button>')).toBe(3);
  });

  it('rounds a long wait to minutes and enables adding pasted keys', () => {
    const html = renderKeys({ snapshot: snapshot({ keys: [key('1', 'cooling', { cooldownUntil: 600_000 })] }), now: 0, keysText: 'one\ntwo' });
    expect(html).toContain('Resting · 10 min');
    expect(html).toContain('<button class="primary">Add keys</button>');
  });

  it('asks for an address only for a custom provider and shows the concurrency', () => {
    expect(renderKeys({ snapshot: snapshot() })).not.toContain('API address');
    const custom = renderKeys({ snapshot: snapshot(), provider: 'custom' });
    expect(custom).toContain('API address');
    expect(custom).toContain('<strong>4</strong></label>');
  });
});

describe('fleet MCP servers', () => {
  const status = (extra: Partial<McpStatus> = {}): McpStatus => ({ servers: [], problems: [], ...extra });

  it('shows loading, empty and problem states', () => {
    expect(renderServers()).toContain('Loading MCP servers…');
    expect(renderServers({ mcp: status() })).toContain('Add a server to mcp.json in the Pagoda data folder');
    const problems = renderServers({ mcp: status({ problems: ['mcp.json is not valid JSON.'] }) });
    expect(problems).toContain('<p class="error" role="alert">mcp.json is not valid JSON.</p>');
    expect(count(problems, 'mcp.json is not valid JSON.')).toBe(1);
    expect(problems).not.toContain('Add a server to mcp.json');
  });

  it('labels unchecked, checked and failed servers', () => {
    const html = renderServers({ mcp: status({ servers: [
      { name: 'files', revision: 'r1', command: 'node server.js' },
      { name: 'docs', revision: 'r2', command: 'https://example.com/mcp', transport: 'http', tools: ['search', 'fetch'] },
      { name: 'broken', revision: 'r3', command: 'missing.exe', error: 'spawn missing.exe ENOENT' },
    ] }) });
    expect(html).toContain('<strong>files</strong><small>Local · node server.js</small></span><span class="fleet-pill ">Not checked</span>');
    expect(html).toContain('<strong>docs</strong><small>HTTP · https://example.com/mcp</small></span><span class="fleet-pill ready">2 tools</span>');
    expect(html).toContain('<span class="fleet-pill disabled">Failed</span>');
    const missing = 'Pagoda can’t find the file. It may have been moved, renamed or deleted. Choose it again.';
    expect(html).toContain('<p class="error fleet-mcp-error" role="alert">' + missing + '</p><details class="more-text"><summary>Details</summary><div><code>spawn missing.exe ENOENT</code>');
    expect(count(html, missing)).toBe(1);
    expect(count(html, 'spawn missing.exe ENOENT')).toBe(1);
    expect(html).not.toContain('fleet-key-note');
    for (const name of ['files', 'docs', 'broken']) expect(html).toContain(`<button class="secondary" aria-label="Check ${name}">Check</button>`);
    expect(count(html, '>Check</button>')).toBe(3);
  });

  it('shows one rule per tool with the saved policy chosen', () => {
    const server = { name: 'docs', revision: 'r2', command: 'https://example.com/mcp', transport: 'http' as const, tools: ['search', 'fetch'], config: 'c1' };
    const html = renderServers({ mcp: status({ servers: [server] }) }, { [externalKey('docs', 'fetch', 'c1')]: 'deny' });
    expect(html).toContain('aria-label="docs · search"');
    const picked = (tool: string) => {
      const at = html.indexOf('aria-label="docs · ' + tool + '"');
      return /<option value="(\w+)" selected=""/.exec(html.slice(at, html.indexOf('</select>', at)))?.[1];
    };
    expect(picked('search')).toBe('ask');
    expect(picked('fetch')).toBe('deny');
  });

  it('marks the server being checked and turns every check off', () => {
    const html = renderServers({ checking: 'b', mcp: status({ servers: [
      { name: 'a', revision: 'r1', command: 'a.exe' }, { name: 'b', revision: 'r2', command: 'b.exe' },
    ] }) });
    expect(html).toContain('<button class="secondary" aria-label="Checking b" disabled="">Checking</button>');
    expect(html).toContain('<button class="secondary" aria-label="Check a" disabled="">Check</button>');
    expect(count(html, 'disabled="">Check')).toBe(2);
  });

  it('offers sign-in for a server that asked, sign-out once signed in, and cancel while waiting', () => {
    const http = { command: 'https://example.com/mcp', transport: 'http' as const };
    const html = renderServers({ mcp: status({ servers: [
      { name: 'a', revision: 'r1', ...http, signIn: 'needed', error: 'a needs you to sign in.' },
      { name: 'b', revision: 'r2', ...http, signIn: 'signed-in', tools: ['search'] },
    ] }) });
    expect(html).toContain('<span class="fleet-pill disabled">Sign-in needed</span>');
    expect(html).toContain('<button class="primary" aria-label="Sign in to a">Sign in</button>');
    expect(html).toContain('<button class="secondary" aria-label="Sign out of b">Sign out</button>');
    expect(html).toContain('a asks you to sign in. Choose Sign in, then allow Pagoda in your browser.');
    expect(html).not.toContain('role="alert" title');
    const waiting = renderServers({ signingIn: 'a', mcp: status({ servers: [{ name: 'a', revision: 'r1', ...http, signIn: 'needed' }] }) });
    expect(waiting).toContain('<button class="secondary" aria-label="Cancel sign-in to a">Cancel sign-in</button>');
    expect(waiting).toContain('Finish signing in to a in your browser.');
    expect(waiting).toContain('<button class="secondary" aria-label="Check a" disabled="">Check</button>');
  });

  it('does not treat a failed request as loading', () => {
    const servers = renderServers({ serverError: 'Offline' });
    expect(servers).not.toContain('Loading MCP servers');
    expect(servers).toContain('>Try again</button>');
  });
});
