import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectionSettings, fileErrorMessage, portErrorMessage, reachErrorMessage, saveErrorMessage, statusMessage } from '../src/friendly-error';
import { cancelOllamaPull, pullOllama, startOllama } from '../src/main/ollama-setup';
import { listModels, providerError, sendSetupTest } from '../src/main/provider';
import { setupEnglish, setupFailure as failureOf, setupKey } from '../src/main/setup-problem';
import { presets, type Connection, type SetupErrorKey } from '../src/shared';
import { checkConnection } from '../src/ui/connection-check';
import { ErrorNote } from '../src/ui/error-note';
import { chooseLanguage, interpolate, translatedSetupIssue } from '../src/ui/locale';
import { localizeSetupIssue } from '../src/ui/locales/zh-CN';
import { setupError } from '../src/ui/onboarding';

beforeEach(() => vi.stubGlobal('localStorage', { setItem: vi.fn() }));
afterEach(async () => {
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

const setupFailure = (channel: string, text: string) => failureOf(channel, new Error(text))!;
const keys = Object.keys(setupEnglish) as SetupErrorKey[];
const filled = (key: SetupErrorKey) => interpolate(setupEnglish[key], ['18813']);
/** Names, codes and commands that stay as they are in Chinese. */
const names = /Pagoda|Ollama|LM Studio|ChatGPT|Codex|CLI|API|HTTPS|OpenAI|OpenRouter|DeepSeek|Wi-Fi|ID|default|codex login|credential-phone-identity\.bin/g;
const english = (text: string) => text.replace(names, '').match(/[A-Za-z]{2,}/g);

it('gives every setup sentence one key and a Chinese text without English words', async () => {
  await chooseLanguage('zh-CN');
  for (const key of keys) {
    const failure = setupFailure('testConnection', filled(key));
    expect(failure, key).toMatchObject({ ok: false, error: filled(key), errorKey: key });
    expect(english(translatedSetupIssue(failure)), key).toBeNull();
    expect((localizeSetupIssue(key)!.match(/\{0\}/g) ?? []).length, key).toBe(setupEnglish[key].includes('{0}') ? 1 : 0);
    expect(renderToStaticMarkup(<ErrorNote error={translatedSetupIssue(failure)}/>), key).not.toMatch(/Something went wrong|\{0\}/);
  }
});

it('only knows sentences that Pagoda still says', () => {
  const plain = (text: string) => text.replace(/[‘’]|\\'/g, "'").replace(/\s+/g, ' ');
  const said = plain(['friendly-error.ts', 'main/index.ts', 'main/provider.ts', 'main/codex-provider.ts', 'main/ollama-setup.ts', 'main/storage.ts',
    'main/workspace.ts', 'main/bridge/server.ts', 'main/bridge/store.ts'].map(file => readFileSync('src/' + file, 'utf8')).join('\n'));
  // Saving and file errors are put together from parts, and the next test makes them.
  for (const key of keys.filter(item => !/setup\.(?:save|file|key|reach)/.test(item))) {
    for (const part of plain(setupEnglish[key]).split('{0}')) expect(said, key).toContain(part.replace(/\.$/, ''));
  }
});

it('has words for everything a failed save, file, port or provider can say', async () => {
  const coded = (code: string) => Object.assign(new Error(code), { code });
  const save = ['ENOSPC', 'EACCES', 'EBUSY', 'EIO'].map(code => saveErrorMessage(coded(code)));
  const files = ['ENOSPC', 'EACCES', 'EBUSY'].map(code => fileErrorMessage(coded(code))!);
  const ports = ['EADDRINUSE', 'EACCES', 'ENETDOWN', 'EIO'].map(code => portErrorMessage(coded(code), 18813));
  for (const text of [...save, ...files, ...ports]) expect(setupKey(text).errorKey, text).toBeDefined();
  const provider = [...[401, 402, 404, 408, 429, 500, 422].map(status => statusMessage(status, 'DeepSeek')), providerError('DeepSeek'),
    providerError('DeepSeek', 400, 'no models loaded'),
    ...['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'ERR_PROXY_CONNECTION_FAILED']
      .map(code => reachErrorMessage(coded(code), 'DeepSeek')!)];
  await chooseLanguage('zh-CN');
  for (const text of [...save, ...files, ...ports, ...provider]) {
    const shown = translatedSetupIssue(setupFailure('testConnection', text), 'DeepSeek');
    expect(english(shown), text).toBeNull();
    expect(shown).not.toContain(connectionSettings);
  }
  // A model list names the address it asked.
  for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND']) {
    const text = reachErrorMessage(coded(code), 'models.test:8080')!;
    expect(translatedSetupIssue(setupFailure('models', text), 'DeepSeek'), text).toMatch(/odels\.test:8080.*[\u4e00-\u9fff]/);
  }
});

it('keys what a real server, a failed download and a stopped Ollama answer', async () => {
  const server = createServer((_, response) => { response.setHeader('content-type', 'application/json').setHeader('connection', 'close'); response.end('{"nothing":1}'); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const at = (port: number): Connection => ({ id: 'x', kind: 'custom', name: 'DeepSeek', url: 'http://127.0.0.1:' + port, model: 'm' });
  const answer = (work: Promise<unknown>, channel = 'testConnection') => work.then(() => { throw new Error('It did not fail.'); },
    (error: Error) => setupFailure(channel, error.message));
  const { port } = server.address() as AddressInfo;
  const failures = [await answer(listModels(at(port)), 'models'), await answer(sendSetupTest(at(port))), await answer(sendSetupTest({ ...at(port), model: ' ' }))];
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  failures.push(await answer(listModels(at(port)), 'models'));
  failures.push(await answer(pullOllama(() => undefined, vi.fn(async () => new Response('{"error":"no space"}\n'))), 'ollamaPull'));
  const pulling = answer(pullOllama(() => undefined, vi.fn((_url, init) => new Promise<Response>((_, fail) => {
    init!.signal!.addEventListener('abort', () => fail(new Error('aborted')));
  }))), 'ollamaPull');
  failures.push(await answer(pullOllama(() => undefined), 'ollamaPull'));
  cancelOllamaPull();
  failures.push(await pulling);
  const silent = vi.fn(async () => { throw new TypeError('fetch failed'); });
  const gone = { once: (name: string, run: () => void) => { if (name === 'exit') run(); }, unref: () => undefined };
  failures.push(await answer(startOllama(silent, async () => ({ executable: process.execPath, prefix: [] }), (() => gone) as never, 2000), 'ollamaStart'));
  expect(failures.map(failure => failure.errorKey)).toEqual(['setup.notAModelList', 'setup.replyUnreadable', 'setup.modelToTest', 'setup.serverSilent',
    'setup.ollamaFailed', 'setup.ollamaBusy', 'setup.ollamaCanceled', 'setup.ollamaNotStarted']);
  await chooseLanguage('zh-CN');
  for (const failure of failures) {
    expect(english(setupError(failure, 'custom', 'm').message.replace(/http\S+/, '')), failure.error).toBeNull();
  }
});

it('keeps the key through the Settings test and names the provider of a missing key', async () => {
  const failure = setupFailure('testConnection', 'The model returned no text. Choose a chat model and try again.');
  const edit: Connection = { id: '', kind: 'deepseek', name: presets.deepseek.label, url: presets.deepseek.url, model: 'deepseek-chat' } as Connection;
  const api = { models: vi.fn(async () => ({ ok: true as const, value: ['deepseek-chat'] })), probeLocal: vi.fn(), testConnection: vi.fn(async () => failure) };
  expect(await checkConnection(edit, 'key', api)).toMatchObject({ ok: false, errorKey: 'setup.noText', models: ['deepseek-chat'] });
  await chooseLanguage('zh-CN');
  expect(translatedSetupIssue(setupFailure('saveConnection', 'Enter your DeepSeek API key.'))).toBe('请输入 DeepSeek 的 API 密钥。');
});

it('leaves English, other channels, older replies and a server’s own words alone', async () => {
  const text = 'Turn on phone access first.';
  expect(setupFailure('send', text)).toBeUndefined();
  expect(setupFailure('importBackup', text)).toBeUndefined();
  expect(failureOf('phoneSettings', Object.assign(new Error('EACCES: C:/Users/me/file'), { code: 'EACCES' })))
    .toMatchObject({ errorKey: 'setup.fileNotAllowed', error: expect.not.stringContaining('C:/') });
  expect(failureOf('phoneSettings', { code: 'EODD' })).toMatchObject({ errorKey: 'setup.failed' });
  expect(translatedSetupIssue(setupFailure('phonePair', text))).toBe(text);
  await chooseLanguage('zh-CN');
  expect(translatedSetupIssue(setupFailure('phonePair', text))).toBe('请先开启手机访问。');
  expect(translatedSetupIssue({ error: text })).toBe(text);
  expect(translatedSetupIssue(setupFailure('models', 'GPU 0 ran away'))).toBe('GPU 0 ran away');
  expect(localizeSetupIssue('constructor' as SetupErrorKey)).toBeUndefined();
});
