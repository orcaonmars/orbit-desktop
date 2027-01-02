import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import * as english from '../src/ui/locales/en';
import chinese from '../src/ui/locales/zh-CN';
import { chooseLanguage, translatedIssue } from '../src/ui/locale';
import { Note, rich, shortened } from '../src/ui/text';
import { chinese as nativeChinese } from '../src/main/native-text';
import { ErrorNote } from '../src/ui/error-note';

const texts = Object.entries(english) as [string, string][];
const natives = [...nativeChinese];
const code = readdirSync('src/ui').filter(name => name.endsWith('.tsx')).map(name => readFileSync(join('src/ui', name), 'utf8')).join('\n');

describe('the texts of the app', () => {
  it('are whole, so no language has to glue pieces together', () => {
    const pieces = [...texts, ...Object.entries(chinese)].filter(([, text]) => text !== text.trim() || /^[·,;，；。]|[·，；]$/.test(text));
    expect(pieces).toEqual([]);
  });

  it('use curly apostrophes', () => {
    expect(texts.filter(([, text]) => /\w'(?:s|t|re|ll|ve|d|m)\b/.test(text))).toEqual([]);
  });

  it('never say OK, and never raise their voice', () => {
    expect(texts.filter(([, text]) => /\bok(?:ay)?\b/i.test(text) || /\w!(?:\s|$)/.test(text))).toEqual([]);
  });

  it('use one word for each thing', () => {
    const all = [...texts.map(([, text]) => text), ...natives.map(([text]) => text)];
    const network = /\b(?:your|the) connection (?:and|to|dropped)|secure connection|accepts connections/gi;
    // What you chat with is a model, and the network is the only connection.
    expect(all.filter(text => /\bconnections?\b/i.test(text.replace(network, '')))).toEqual([]);
    // The model writes replies.
    expect(all.filter(text => /\bresponses?\b/i.test(text))).toEqual([]);
    // Steps are allowed. Only a lead's plan and its result are approved.
    expect(all.filter(text => /\b(?:grant|approval|approve request)/i.test(text))).toEqual([]);
    expect(all.filter(text => /\b(?:attention|action required|completed successfully|abort|kill|persona)\b(?!:)/i.test(text))).toEqual([]);
  });

  it('stay calm: no greetings, no dashes, no jokes while working', () => {
    const all = [...texts.map(([, text]) => text), ...natives.map(([text]) => text)];
    expect(all.filter(text => /—|\bgood (?:morning|afternoon|evening)\b|^(?:hi|hello|hey|welcome)\b/i.test(text))).toEqual([]);
    expect(all.filter(text => /\b(?:pondering|brewing|conjuring|cooking|noodling|vibing|percolating|wizarding)\b/i.test(text))).toEqual([]);
    expect(natives.filter(([text]) => /\bok(?:ay)?\b/i.test(text) || /\w!(?:\s|$)/.test(text))).toEqual([]);
  });

  it('are never longer than 160 characters', () => {
    // These say what a phone or a model gets to see and do, and the owner decides by them. They keep every detail.
    const whole = ['use_a_model_running_locally_in_lm_studio_orbit', 'phone_approve_results_help', 'phone_approve_settings_help', 'phone_approve_pulls_help'];
    const long = texts.filter(([name, text]) => !name.startsWith('command_help_') && !whole.includes(name) && text.length > 160);
    expect(long).toEqual([]);
  });

  it('put the rest behind Details once they pass 120 characters', () => {
    const open = texts.filter(([, text]) => text.length > 120).map(([name]) => name)
      // The help of the / menu opens as a document of its own.
      .filter(name => !name.startsWith('command_help_'))
      .filter(name => code.replace(new RegExp('<Note\\b[^>]*>\\{uiText\\(en\\.' + name + '\\b', 'g'), '').match(new RegExp('\\ben\\.' + name + '\\b')));
    expect(open).toEqual([]);
  });
});

describe('long texts', () => {
  const first = 'Pagoda copies these files into its data folder and never changes the ones you picked.';
  const second = 'Remove the plugin to delete the copies again.';

  it('keep whole sentences and lose none', () => {
    expect(shortened('Short.')).toEqual(['Short.', '']);
    expect(shortened(first + ' ' + second)).toEqual([first, second]);
    expect(shortened('Version 1.2 is out. ' + first + ' ' + second)).toEqual(['Version 1.2 is out. ' + first, second]);
    const endless = 'word '.repeat(40).trim();
    expect(shortened(endless)).toEqual([endless, '']);
  });

  it('show the first sentence and the rest under Details', () => {
    const html = renderToStaticMarkup(<Note id="help">{first + ' ' + second}</Note>);
    expect(html).toBe('<p class="muted" id="help">' + first + '</p><details class="more-text"><summary>Details</summary><div>' + second + '</div></details>');
    expect(renderToStaticMarkup(<Note>{first}</Note>)).not.toContain('<details');
  });

  it('keep the raw text of an error under Details and announce only the sentence', () => {
    const html = renderToStaticMarkup(<ErrorNote error="connect ECONNREFUSED 127.0.0.1:1234" name="LM Studio"/>);
    expect(html).toMatch(/^<p class="error" role="alert">Nothing answered at LM Studio\.[^<]*<\/p><details/);
    expect(html).toContain('<code>connect ECONNREFUSED 127.0.0.1:1234</code>');
  });

  it('put elements where the sentence of each language wants them', () => {
    expect(renderToStaticMarkup(<p>{rich(english.relay_from_to, <b>A</b>, <b>B</b>)}</p>)).toMatch(/<b>A<\/b>.*<b>B<\/b>/);
  });
});

describe('errors saved before the texts changed', () => {
  afterEach(async () => { await chooseLanguage('en'); vi.unstubAllGlobals(); });
  it('are still translated with a straight apostrophe', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    await chooseLanguage('zh-CN');
    const saved = english.provider_requires_vision.replace('’', "'");
    expect(saved).toContain("'");
    expect(translatedIssue(saved)).toBe(chinese[english.provider_requires_vision]);
    expect(translatedIssue("Something else can't work")).toBe("Something else can't work");
  });
});
