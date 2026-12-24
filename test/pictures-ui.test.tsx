import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { PictureDialog, PictureReply } from '../src/ui/pictures';
import { chooseLanguage, translatedIssue } from '../src/ui/locale';
import { pictureIssues } from '../src/main/picture-maker';
import { presets, type Connection, type Message } from '../src/shared';

const openai: Connection = { id: 'o', kind: 'openai', name: 'OpenAI', model: 'gpt-5-mini', url: presets.openai.url, keyMask: '••••' };
const google: Connection = { ...openai, id: 'g', kind: 'google', name: 'Google Gemini', url: presets.google.url };
const noop = () => {};
const dialog = (prompt: string, connections: Connection[], active?: string) =>
  renderToStaticMarkup(<PictureDialog draft={{ prompt }} connections={connections} active={active} make={noop} close={noop}/>);
const turn: Message = { id: 'p', role: 'assistant', text: '', status: 'done', displayOnly: true, model: 'gpt-image-2.6-flare', provider: 'OpenAI',
  picture: { model: 'gpt-image-2.6-flare', shape: 'square', detail: 'low' }, usage: { estimatedUsd: .025 },
  attachments: [{ id: 'a'.repeat(32), kind: 'image', name: 'Picture.png', size: 9, mime: 'image/png', width: 1024, height: 1024 }] };
const reply = (message: Message) => renderToStaticMarkup(<PictureReply message={message} open={noop} again={noop} move={noop} busy={false}/>);

afterEach(async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

it('shows the price, who charges it and what is sent before the button can be used', () => {
  const ready = dialog('A red kite', [openai, google], 'o');
  expect(ready).toContain('About US$0.025, charged by OpenAI to your API key. Only this description is sent.');
  expect(ready).toMatch(/<button class="primary">Make picture/);
  expect(ready).not.toContain('••••');
  const empty = dialog('  ', [openai, google], 'g');
  expect(empty).toContain('Describe the picture to see what it costs.');
  expect(empty).toMatch(/<button class="primary" disabled="">/);
  expect(empty).toContain('gemini-nano-banana-3');
});

it('has nothing to send without OpenAI or Google and a key', () => {
  const html = dialog('A red kite', [{ ...openai, keyMask: undefined }, { ...openai, kind: 'openrouter' }]);
  expect(html).toContain('add OpenAI or Google Gemini');
  expect(html).not.toContain('Make picture');
});

it('shows the picture with its cost, or why there is none', () => {
  expect(reply(turn)).toContain('alt="Picture made from your description"');
  expect(reply(turn)).toContain('Illustration made by AI');
  expect(reply(turn)).toContain('Try again');
  expect(reply(turn)).toContain('0.025');
  expect(reply({ ...turn, attachments: undefined, status: 'cancelled' })).toContain('The provider may still charge for this picture.');
  expect(reply({ ...turn, attachments: undefined, status: 'error', error: pictureIssues.refused })).toContain('refused to make this picture');
});

it('translates every picture problem', async () => {
  vi.stubGlobal('localStorage', { setItem: noop });
  await chooseLanguage('zh-CN');
  for (const issue of Object.values(pictureIssues)) expect(translatedIssue(issue)).toMatch(/图片/);
  expect(dialog('风筝', [openai])).toContain('只会发送这段描述');
});
