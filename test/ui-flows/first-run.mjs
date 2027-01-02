// Every way through first run, each from a new install, with an in-process stand-in for the PC and the providers.
import assert from 'node:assert/strict';
import { button, launchedHost, stats, visible } from './launch.mjs';

/** Anything that would leave the app, start a program's sign-in, open a page or use the microphone. */
const outward = ['testConnection', 'models', 'saveConnection', 'create', 'send', 'quickSend', 'ollamaPull', 'ollamaStart', 'ollamaDownload',
  'openKeyPage', 'openLink', 'codexLogin', 'dictationStart', 'driveVoice'];
const checks = ['ollamaStatus', 'probeLocal', 'codexStatus', 'cloudModel'];
const looked = ['probeLocal', 'probeLocal'];
const example = /small project/;

export async function firstRun(client, page) {
  await launchedHost(client);
  const calls = async names => (await stats(client)).calls.filter(name => names.includes(name));
  const outbound = async () => (await stats(client)).outbound;
  const change = next => client.evaluate(({ app }, next) => app.flowProbe.change(next), next);
  const route = name => page.locator('[data-route="' + name + '"]');
  const test = page.locator('[data-test]'), model = page.locator('.onboard-fields select').last();
  async function begin(pc) {
    await client.evaluate(({ app }, pc) => app.flowProbe.begin(pc), pc);
    await page.goto('orbit://app/index.html');
    await visible(route('local'));
    // The first screen only asks this PC's own two model servers whether they are there.
    for (let wait = 0; wait < 100 && (await calls(checks)).length < 2; wait++) await page.waitForTimeout(50);
    assert.deepEqual(await calls([...outward, ...checks]), looked);
  }
  async function finish(sent) {
    await test.click();
    await visible(page.getByText('The in-process model is ready.', { exact: true }));
    assert.deepEqual(await outbound(), sent, 'One test message, to the chosen model');
    await button(page, 'Start chatting').click();
    await visible(page.locator('#message-box'));
    assert.match(await page.locator('#message-box').inputValue(), example);
    assert.deepEqual(await calls(['send']), [], 'The example waits for the person');
  }
  /** The one click on the download goes all the way to the chat. */
  async function pulled() {
    await button(page, 'Get ministral-3:3b · 3 GB').click();
    await visible(page.locator('#message-box'));
    assert.match(await page.locator('#message-box').inputValue(), example);
    assert.deepEqual(await outbound(), [['testConnection', 'ollama', 'ministral-3:3b', false]], 'One test message, to the downloaded model');
    assert.deepEqual(await calls(['saveConnection', 'send']), ['saveConnection'], 'The example waits for the person');
  }
  const status = text => visible(page.locator('.provider-setup').getByText(text));

  // Ollama missing: get it on a click, find it, download a model on a click, test it.
  await begin({ recognizers: 1 });
  await route('local').click();
  await status(/isn’t on this PC yet/);
  assert.equal(await test.isDisabled(), true);
  assert.deepEqual(await calls(outward), [], 'Looking for Ollama opens and sends nothing');
  await button(page, 'Download Ollama ↗').click();
  assert.deepEqual(await calls(outward), ['ollamaDownload']);
  // Installed meanwhile. Pagoda notices without a click, and starts it on one.
  await change({ ollama: { state: 'stopped', models: [] } });
  await status(/installed but not running/);
  await button(page, 'Start Ollama').click();
  await status(/No models installed yet/);
  assert.deepEqual(await calls(outward), ['ollamaDownload', 'ollamaStart'], 'No model is downloaded without a click');
  await pulled();
  // The microphone waits for the voice button, also when Windows can take dictation.
  const voice = button(page, 'Voice typing');
  await visible(voice);
  assert.deepEqual(await calls(['dictationStart']), []);
  await voice.click();
  await visible(page.locator('.voice-toolbar'));
  assert.deepEqual(await calls(['dictationStart']), ['dictationStart']);

  // Ollama running without a model.
  await begin({ ollama: { state: 'running', models: [] } });
  await route('local').click();
  await status(/No models installed yet/);
  assert.equal(await test.isDisabled(), true);
  assert.deepEqual(await calls(outward), []);
  await pulled();

  // Ollama ready. A model on Ollama's servers is listed but not picked, and not counted.
  await begin({ ollama: { state: 'running', models: ['demo:120b-cloud', 'demo:4b'] } });
  await visible(route('local').getByText('Found Ollama with 1 model. Use it?', { exact: true }));
  await page.setViewportSize({ width: 400, height: 300 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'Only the setup page itself scrolls');
  await page.setViewportSize({ width: 1280, height: 840 });
  await route('local').click();
  await status(/Ollama is running on this PC/);
  assert.equal(await model.inputValue(), 'demo:4b');
  assert.deepEqual(await calls(outward), []);
  await finish([['testConnection', 'ollama', 'demo:4b', false]]);

  // LM Studio alone: the choice for a model on this PC goes straight to it.
  await begin({ lmstudio: ['demo-local', 'demo-other'] });
  await visible(route('pc').getByText('Found LM Studio with 2 models. Use it?', { exact: true }));
  await route('pc').click();
  assert.equal(await page.locator('[data-provider]').inputValue(), 'lmstudio');
  await visible(page.locator('[data-test]:enabled'));
  assert.equal(await model.inputValue(), 'demo-local');
  assert.deepEqual(await calls(outward), []);
  await finish([['testConnection', 'lmstudio', 'demo-local', false]]);

  // An API key. The key comes first; the model is asked for once the provider has answered.
  await begin();
  await route('key').click();
  const key = page.locator('input[type=password]');
  assert.equal(await page.getByLabel('Model', { exact: false }).count(), 0, 'No model field before the key is checked');
  await button(page, 'Check key').click();
  await visible(page.locator('#onboard-error').getByText('Enter your API key.', { exact: true }));
  assert.equal(await key.getAttribute('aria-invalid'), 'true');
  // Focus moves to the key a frame later. Typing before that would land in the wrong field.
  await visible(page.locator('input[type=password]:focus'));
  assert.deepEqual(await calls([...outward, ...checks]), looked, 'Nothing is sent before a key is set');
  await key.fill('not-a-real-key');
  const provider = await page.locator('[data-provider]').inputValue();
  await button(page, 'Check key').click();
  await visible(page.locator('.onboard-fields select:focus'));
  assert.equal(await model.inputValue(), '', 'No hosted model is picked for the person');
  assert.deepEqual(await calls(outward), ['models']);
  await model.selectOption('demo-model');
  await finish([['models', provider, '', true], ['testConnection', provider, 'demo-model', true]]);

  // The ChatGPT plan, through the Codex CLI.
  await begin();
  await route('plan').click();
  await status(/Codex CLI not found/);
  assert.equal(await button(page, 'Sign in').isDisabled(), true);
  assert.equal(await test.isDisabled(), true);
  await change({ codex: 'signed-out' });
  await button(page, 'Check again').click();
  await status(/Sign in with ChatGPT to use your plan/);
  assert.equal(await test.isDisabled(), true);
  assert.deepEqual(await calls(outward), []);
  await button(page, 'Sign in').click();
  await status(/Signed in with ChatGPT/);
  await finish([['testConnection', 'codex', 'default', false]]);

  // Skip.
  await begin();
  await button(page, 'Skip setup').click();
  await visible(page.locator('#message-box'));
  assert.equal(await page.locator('#message-box').inputValue(), '');
  assert.deepEqual(await calls([...outward, ...checks]), looked, 'Skipping sends nothing');
}
