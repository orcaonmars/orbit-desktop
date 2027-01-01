import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codexLogin, codexStatus } from '../src/main/codex-provider';
import { cliSearchPath, cliTestHooks, codexAppExecutable, systemNetwork, systemProxyEnvironment } from '../src/main/installed-cli';
import { FleetService } from '../src/main/fleet/service';
import { parseHeadlessArgs, runHeadless } from '../src/main/headless';
import { decodeHistory } from '../src/main/history-codec';
import { listModels, sendSetupTest, streamChat } from '../src/main/provider';
import { parseTool, toolDefinitions } from '../src/main/tools';
import { presets, type Connection } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: {} }));

let directory: string;
const connection: Connection = { kind: 'codex', name: presets.codex.label, url: presets.codex.url, id: 'cli', model: 'default' };
const message = { id: 'user', role: 'user' as const, text: 'Only on stdin' };
const signal = () => AbortSignal.timeout(15_000);
const send = (model: string, emit = (_: string) => {}, stop = signal()) =>
  streamChat({ ...connection, model }, undefined, [message], stop, emit);

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orbit fake cli '));
  vi.stubEnv('PATH', directory);
  cliTestHooks.codexAppLocation = async () => undefined;
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No HTTP requests allowed'); }));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

// A real child process on both platforms. On Windows exercise npm's JS entry, never cmd.exe.
async function install(mode = 'signed-in') {
  const windows = process.platform === 'win32';
  const file = windows ? join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js') : join(directory, 'codex');
  if (windows) vi.stubEnv('PATH', [directory, dirname(process.execPath)].join(delimiter));
  await mkdir(dirname(file), { recursive: true });
  const script = String.raw`const fs = require('node:fs');
const args = process.argv.slice(2);
const mode = ${JSON.stringify(mode)};
const marker = ${JSON.stringify(join(directory, "login-ok"))};
if (process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY || process.env.CODEX_ACCESS_TOKEN) process.exit(9);
if (args[0] === 'login') {
  if (!args[1]) {
    fs.writeFileSync(marker, 'ok', { flag: 'wx' });
    process.exit(0);
  }
  if (args[1] !== 'status') process.exit(7);
  if (mode === 'proxy') console.error(process.env.HTTPS_PROXY === 'http://127.0.0.1:9' && process.env.NO_PROXY === 'localhost'
    && process.env.NODE_EXTRA_CA_CERTS === 'ca.pem' ? 'Logged in using ChatGPT' : 'Not logged in');
  else if (mode === 'windows-proxy') console.error(process.env.HTTPS_PROXY === 'http://127.0.0.1:9' ? 'Logged in using ChatGPT' : 'Not logged in');
  else if (mode === 'other') console.error('Logged in using an API key');
  else if (mode === 'ambiguous') console.log('Logged in using ChatGPT\nNot logged in');
  else if (mode === 'unknown') console.log('Other status');
  else if (mode === 'signed-in' || fs.existsSync(marker)) console.error('Logged in using ChatGPT');
  else { console.error('Not logged in'); process.exitCode = 1; }
} else {
  if (args[0] !== 'exec' || args.at(-1) !== '-' || args.join(' ').includes('Only on stdin')
    || !['--json', '--ephemeral', '--ignore-user-config', 'read-only', 'features.shell_tool=false'].every(flag => args.includes(flag))) process.exit(6);
  const input = fs.readFileSync(0, 'utf8');
  if (!input.trim()) process.exit(8);
  const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'auto';
  const send = obj => process.stdout.write(JSON.stringify(obj) + '\r\n');
  const answer = (text, type = 'item.completed') => send({ type, item: { type: 'agent_message', text } });
  const complete = () => process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 9, output_tokens: 3 } }));
  send({ type: 'thread.started' });
  send({ type: 'turn.started' });
  console.error('Private diagnostics');
  if (model === 'bad') process.stdout.write('not JSON\n');
  else if (model === 'long') { answer('a'.repeat(1_000_001)); complete(); }
  else if (model === 'failed') send({ type: 'turn.failed', error: 'Private diagnostics' });
  else if (model === 'native') send({ type: 'item.started', item: { type: 'command_execution', command: 'private' } });
  else if (model === 'stop') { answer('first'); setTimeout(() => { answer('late'); complete(); }, 30000); }
  else if (model === 'helper') {
    // The program exits, but a helper it started keeps the output open.
    require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'],
      { cwd: require('node:os').homedir(), stdio: ['ignore', 'inherit', 'ignore'], detached: true, windowsHide: true }).unref();
    answer('first');
  }
  else if (model === 'cutoff') answer('partial');
  else if (model === 'huge') process.stdout.write('x'.repeat(2000001));
  else if (model === 'tool' || model === 'forbidden') {
    if (!input.includes('Allowed tools:')) process.exit(6);
    const fence = String.fromCharCode(96).repeat(3);
    answer('Proposing one change.\n' + fence + 'orbit-tool\n' + JSON.stringify({
      name: model === 'tool' ? 'write_file' : 'not_allowed', arguments: { path: 'proposed.txt', text: 'new' }
    }) + '\n' + fence);
    complete();
  } else if (model === 'headless') { answer('Ready.\nSTATUS: DONE'); complete(); }
  else if (model === 'auto') { answer('Hello'); complete(); }
  else {
    if (model !== 'example' || !input.includes('Only on stdin')) process.exit(6);
    send({ type: 'item.completed', item: { type: 'reasoning', text: 'not for display' } });
    answer('Hi', 'item.updated');
    answer('Hi there.');
    answer('More 🌱');
    complete();
  }
}`;
  await writeFile(file, (windows ? '' : '#!' + process.execPath + '\n') + script, { mode: 0o700 });
}

describe('installed ChatGPT connection', () => {
  it('keeps only explicit installed program locations for child lookup', () => {
    const path = ['', '.', 'bin', process.cwd(), join(directory, 'node_modules', '.bin'), '"' + directory + '"', directory];
    expect(cliSearchPath(path.join(delimiter))).toEqual([directory]);
  });

  it('passes proxy and certificate settings to sign-in', async () => {
    await install('proxy');
    expect(await codexStatus()).toBe('signed-out');
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9');
    vi.stubEnv('NO_PROXY', 'localhost');
    vi.stubEnv('NODE_EXTRA_CA_CERTS', 'ca.pem');
    expect(await codexStatus()).toBe('signed-in');
  });

  it.runIf(process.platform === 'win32')('gets the proxy from the Windows settings, unless the owner set one for programs', async () => {
    const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'];
    for (const name of names) vi.stubEnv(name, undefined);
    try {
      expect(await systemProxyEnvironment()).toEqual({});
      systemNetwork.resolveProxy = vi.fn(async () => 'PROXY 127.0.0.1:9;DIRECT');
      const proxy = { HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1,::1' };
      expect(await systemProxyEnvironment()).toEqual(proxy);
      expect(systemNetwork.resolveProxy).toHaveBeenCalledWith('https://chatgpt.com/');
      await install('windows-proxy');
      expect(await codexStatus()).toBe('signed-in');
      vi.stubEnv('ALL_PROXY', 'http://127.0.0.1:8');
      expect(await systemProxyEnvironment()).toEqual({});
      vi.stubEnv('ALL_PROXY', undefined);
      systemNetwork.resolveProxy = async () => 'HTTPS proxy.example.com:443';
      expect(await systemProxyEnvironment()).toMatchObject({ HTTPS_PROXY: 'https://proxy.example.com:443' });
      for (const answer of ['DIRECT', '', 'SOCKS5 127.0.0.1:9', 'DIRECT;PROXY 127.0.0.1:9', 'PROXY user@host:9', 'PROXY 127.0.0.1:9 --flag']) {
        systemNetwork.resolveProxy = async () => answer;
        expect(await systemProxyEnvironment(), answer).toEqual({});
      }
      systemNetwork.resolveProxy = async () => { throw new Error('closed'); };
      expect(await systemProxyEnvironment()).toEqual({});
      systemNetwork.resolveProxy = () => new Promise(() => undefined);
      expect(await systemProxyEnvironment(10)).toEqual({});
    } finally { delete systemNetwork.resolveProxy; }
  });

  it('accepts only the Codex app package under WindowsApps', () => {
    const programs = 'C:\\Program Files';
    const store = programs + '\\WindowsApps\\';
    const good = store + 'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0';
    expect(codexAppExecutable(good, programs)).toBe(good + '\\app\\resources\\codex.exe');
    expect(codexAppExecutable(good + '\\', programs)).toBe(good + '\\app\\resources\\codex.exe');
    for (const location of [
      store + 'OpenAI.Codex_26.1209.2770.0_x64__0000000000000',
      store + 'Other.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0',
      store + 'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0\\..\\Evil',
      'C:\\Users\\Someone\\WindowsApps\\OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0',
      store + 'Nested\\OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0',
      'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0', '',
    ]) expect(codexAppExecutable(location, programs)).toBeUndefined();
    expect(codexAppExecutable(good, undefined)).toBeUndefined();
  });

  it('does not accept a contradictory status report from the fixture', async () => {
    await install('ambiguous');
    expect(await codexStatus()).toBe('signed-out');
  });

  it('detects missing, signed out, login and signed in, without saving or reading a key', async () => {
    expect(await codexStatus()).toBe('missing');
    await expect(send('default')).rejects.toThrow('Install the Codex CLI');
    await install('initial');
    expect(await codexStatus()).toBe('signed-out');
    await expect(send('default')).rejects.toThrow('Sign in with ChatGPT');
    expect(await Promise.all([codexLogin(), codexLogin()])).toEqual(['signed-in', 'signed-in']);
    expect(await codexStatus()).toBe('signed-in');
    expect(await sendSetupTest(connection)).toBe('Hello');
    expect(await listModels(connection)).toEqual(['default']);
    expect(fetch).not.toHaveBeenCalled();
  }, 20_000);

  it.each(['other', 'unknown'])('does not spend on an unverified CLI login: %s', async mode => {
    await install(mode);
    expect(await codexStatus()).toBe(mode === 'other' ? 'other-login' : 'unknown');
    await expect(send('default')).rejects.toThrow('Sign in with ChatGPT');
  });

  it('restores a keyless connection and streams message updates once, not diagnostics or reasoning', async () => {
    const result = decodeHistory(JSON.stringify({ connections: [{ ...connection, keyMask: 'mask', url: 'https://invalid.test' }] }));
    expect(result.data.connections[0]).toEqual({ ...connection, toolProtocol: 'native' });
    await install();
    vi.stubEnv('OPENAI_API_KEY', 'must-not-inherit');
    const chunks: string[] = [];
    expect(await send('example', text => chunks.push(text))).toEqual({ content: 'Hi there.\n\nMore 🌱', calls: [], tokens: 12 });
    expect(chunks).toEqual(['Hi', ' there.', '\n\n', 'More 🌱']);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks for a shorter reply before forwarding an oversized item', async () => {
    await install();
    const emit = vi.fn();
    await expect(send('long', emit)).rejects.toThrow('Ask for a shorter answer');
    expect(emit).not.toHaveBeenCalled();
  });

  it('aborts a real hanging process after the first item and keeps partial text', async () => {
    await install();
    const controller = new AbortController();
    const chunks: string[] = [];
    await expect(send('stop', text => { chunks.push(text); controller.abort(); }, controller.signal)).rejects.toThrow('Stopped.');
    expect(chunks).toEqual(['first']);
    await expect(send('default', undefined, controller.signal)).rejects.toThrow('Stopped.');
  }, 10_000);

  it('stops when the program has exited but a helper still holds its output', async () => {
    await install();
    const stop = new AbortController();
    const started = Date.now();
    let text = '';
    await expect(send('helper', part => {
      text += part;
      setTimeout(() => stop.abort(), 2000);
    }, stop.signal)).rejects.toThrow('Stopped');
    expect(text).toBe('first');
    expect(Date.now() - started).toBeLessThan(12_000);
  }, 40_000);

  it.each(['bad', 'failed', 'cutoff', 'huge', 'native', '--config'])('rejects unsafe or incomplete replies: %s', async model => {
    await install();
    const result = send(model);
    await expect(result).rejects.toThrow(/unreadable|finish|ended|own tools|valid model/);
    await expect(result).rejects.not.toThrow('Private diagnostics');
  });

  it('turns a proposal into an allowed call, not a CLI operation', async () => {
    await install();
    const ask = (model: string) => streamChat({ ...connection, model }, undefined, [message], signal(), () => {}, '', toolDefinitions('act', 5));
    const result = await ask('tool');
    expect(result.content).toBe('Proposing one change.');
    expect(parseTool(result.content, result.calls, ['write_file'])).toMatchObject({
      name: 'write_file', params: { path: 'proposed.txt', text: 'new' },
    });
    await expect(ask('forbidden')).rejects.toThrow('unreadable');
  });

  it('pauses Fleet before a write and runs a headless task through the same keyless provider', async () => {
    await install();
    const secrets = { read: vi.fn(), store: vi.fn(), forget: vi.fn() };
    const makeFleet = (folder: string) => new FleetService({ directory: folder, userData: directory, secrets });
    const fleet = makeFleet(directory);
    try {
      await fleet.start();
      await fleet.createTask({ goal: 'Propose a change', provider: 'codex', model: 'tool', workspace: directory });
      await vi.waitFor(() => expect(fleet.snapshot().tasks[0]?.approval?.kind).toBe('write_file'), { timeout: 7500 });
      await expect(access(join(directory, 'proposed.txt'))).rejects.toThrow();
      expect(fleet.snapshot().totals).toMatchObject({ requests: 1, keys: 0, tokens: 12 });
    } finally { await fleet.dispose(); }
    expect(parseHeadlessArgs(['orbit', '--task', 'check', '--provider', 'codex'])).toMatchObject({ provider: 'codex', model: 'default' });
    const write = vi.fn();
    expect(await runHeadless({ goal: 'check', provider: 'codex', model: 'headless', auto: false },
      { makeFleet, userData: directory, write, error: vi.fn(), pollMs: 10 })).toBe(0);
    expect(write).toHaveBeenCalledWith('Ready.\n');
    expect(secrets.read).not.toHaveBeenCalled();
    expect(secrets.store).not.toHaveBeenCalled();
  }, 20_000);
});
