import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { presets, type AppData, type Connection, type Thread } from '../src/shared';
import { quickKeys } from '../src/quick-ask';
import Settings from '../src/ui/settings';
import { ArchivedChats, Memory, Personal } from '../src/ui/personal';
import { voiceHint } from '../src/ui/voice-input';

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

function render(data: AppData, voiceMissing = false, openWhatsNew?: () => void) {
  return renderToStaticMarkup(<Settings data={data} voiceMissing={voiceMissing} update={noop} close={noop} runSetup={noop}
    unarchive={noop} deleteChat={noop} openWhatsNew={openWhatsNew}/>);
}

function connection(kind: Connection['kind'], extra: Partial<Connection> = {}): Connection {
  return { id: 'c-' + kind, kind, name: presets[kind].label + ' test', url: presets[kind].url, model: 'model-a', ...extra };
}

function passwordInput(html: string) {
  return /<input[^>]*type="password"[^>]*>/.exec(html)?.[0] ?? '';
}

function selectedOption(html: string, selectStart: string) {
  const at = html.indexOf(selectStart);
  const select = html.slice(at, html.indexOf('</select>', at));
  return /<option[^>]*selected=""[^>]*>([^<]*)<\/option>/.exec(select)?.[1];
}

function pressed(html: string, group: string) {
  const at = html.indexOf('aria-label="' + group + '"');
  const block = html.slice(at, html.indexOf('</div>', at));
  return [...block.matchAll(/<button[^>]*aria-pressed="true"[^>]*>(?:<i aria-hidden="true"><\/i>)?([^<]*)<\/button>/g)].map(match => match[1]);
}

describe('settings sections', () => {
  it('shows every section heading in order', () => {
    const html = render(defaultData());
    const headings = [...html.matchAll(/<h2(?: [^>]*)?>([^<]*)<\/h2>/g)].map(match => match[1]);
    expect(headings).toEqual(['General', 'Model connection', 'Fleet keys', 'MCP servers', 'Screen and voice control', 'File and command approvals', 'Commands Orbit never runs', 'Full autonomy', 'Resume interrupted replies', 'Appearance', 'Personal', 'Memory', 'Profiles', 'Archived chats', 'About Orbit']);
  });

  it('offers update checks only in a copy that can update itself, and never turned on before an answer', () => {
    const box = (html: string) => /<input([^>]*)>Check for updates/.exec(html)?.[1];
    expect(render(defaultData())).not.toContain('Check for updates');
    expect(box(render({ ...defaultData(), updatable: true }))).not.toContain('checked');
    expect(box(render({ ...defaultData(), updatable: true, checkUpdates: true }))).toContain('checked');
  });

  it('has at most one Advanced disclosure in a section, and no other disclosure', () => {
    for (const kind of Object.keys(presets) as Connection['kind'][]) {
      const saved = connection(kind);
      const html = render({ ...defaultData(), connections: [saved], activeConnection: saved.id });
      const sections = html.split('<section class="setting-card').slice(1);
      const notes = '<details class="more-text"'; // The rest of a long text, not a place for settings.
      expect(sections).toHaveLength(15);
      for (const section of sections) expect(count(section, '<details') - count(section, notes)).toBeLessThanOrEqual(1);
      expect(count(html, '<details') - count(html, notes)).toBe(3);
      expect(count(html, '<summary>Advanced<')).toBe(3);
    }
  });

  it('keeps safety switches and warnings out of Advanced', () => {
    const open = render(defaultData()).replace(/<details[\s\S]*?<\/details>/g, '');
    for (const text of ['Only these apps', 'Never these apps', 'Always refused: terminals, password managers', 'Let tasks use Drive', 'risky steps with F8',
      'Enable Drive until I leave Settings', 'Commands wait for approval unless you allowed them', 'can still read files and use the network', 'You confirm every click',
      'No approval can start these', 'This is a safety net, not a sandbox', 'Let the lead work without asking me', 'may charge again']) {
      expect(open).toContain(text);
    }
    expect(render({ ...defaultData(), quickAsk: { enabled: true, key: quickKeys[0], snip: false } })).toContain('Nothing is sent until you do.');
  });

  it('lists every provider in the provider picker and every quick ask shortcut', () => {
    const html = render(defaultData());
    for (const spec of Object.values(presets)) expect(html).toContain('>' + spec.label + '</option>');
    for (const key of quickKeys) expect(html).toMatch(new RegExp('<option(?: selected="")?>' + key.replace(/\+/g, '\\+') + '</option>'));
    expect(selectedOption(html, 'Quick ask shortcut<select')).toBe(quickKeys[0]);
  });

  it('only shows the voice hint when voice input is missing', () => {
    expect(render(defaultData(), true)).toContain(voiceHint);
    expect(render(defaultData(), false)).not.toContain(voiceHint);
  });

  it('only offers the what is new button when there is a way to open it', () => {
    expect(render(defaultData(), false, noop)).toContain('>What’s new</button>');
    expect(render(defaultData())).not.toContain('whats-new-reopen');
  });

  it('says that answers can be wrong once, in About Orbit', () => {
    const html = render(defaultData());
    expect(html.match(/Answers can be wrong/g)).toHaveLength(1);
    expect(html.indexOf('Answers can be wrong')).toBeGreaterThan(html.indexOf('id="settings-about"'));
  });

  it('shows a quick ask problem as an alert tied to the shortcut picker', () => {
    const html = render({ ...defaultData(), quickAskNotice: 'That shortcut is taken by another app.' });
    expect(html).toContain('<p class="error" role="alert" id="quick-ask-notice">That shortcut is taken by another app.</p>');
    expect(html).toContain('aria-describedby="quick-ask-notice"');
    expect(render(defaultData())).not.toContain('quick-ask-notice');
  });

  it('starts with no connection notice and both connection buttons enabled', () => {
    const html = render(defaultData());
    expect(html).not.toContain('id="connection-notice"');
    expect(html).toMatch(/<button type="button" class="secondary">.*Test connection<\/button>/);
    expect(html).toContain('<button class="primary">Save connection</button>');
    expect(html).toContain('Run setup again');
  });
});

describe('settings model connection', () => {
  it('keeps the main fields and text size outside advanced controls', () => {
    const html = render(defaultData());
    const advanced = (section: string) => html.indexOf('<summary>Advanced<span class="visually-hidden"> · ' + section + '</span>');
    const connection = advanced('Model connection');
    expect(connection).toBeGreaterThan(html.indexOf('name="provider-pass"'));
    expect(connection).toBeLessThan(html.indexOf('Context length (tokens)'));
    expect(html.indexOf('aria-label="Text size"')).toBeLessThan(advanced('Appearance'));
    expect(html.indexOf('Interface font')).toBeGreaterThan(advanced('Appearance'));
    for (const name of ['profile', 'memory', 'archive']) {
      expect(html).toContain('role="group" aria-labelledby="settings-' + name + '"');
    }
    expect(html).toContain('class="memory-list" aria-busy="false"');
    expect(html).not.toContain('Restoring chat…');
  });

  it('starts a new LM Studio draft when there is no active connection', () => {
    const html = render(defaultData());
    expect(selectedOption(html, '<label>Provider<select')).toBe('LM Studio');
    expect(html).toContain('value="' + presets.lmstudio.url + '"');
    expect(html).toContain('(optional)');
    expect(passwordInput(html)).toContain('aria-required="false"');
    expect(passwordInput(html)).toContain('placeholder="Enter an API key"');
    expect(html).toContain('<input readonly="" placeholder="http://localhost:8000/v1" id="connection-url" value="' + presets.lmstudio.url + '"/>');
  });

  it('shows CLI sign-in without a key, server or tool protocol field', () => {
    const cli = connection('codex');
    const html = render({ ...defaultData(), connections: [cli], activeConnection: cli.id });
    expect(selectedOption(html, '<label>Provider<select')).toBe('ChatGPT (Codex)');
    expect(html).toContain('Checking for the Codex CLI');
    expect(html).toContain('>Sign in</button>');
    expect(passwordInput(html)).toBe('');
    expect(html).not.toContain('Base URL<input');
    expect(html).not.toContain('Agent tool protocol<select');
  });

  it('marks the key required for a cloud provider with no saved key', () => {
    const cloud = connection('openai');
    const html = render({ ...defaultData(), connections: [cloud], activeConnection: cloud.id });
    expect(selectedOption(html, '<label>Provider<select')).toBe('OpenAI');
    expect(html).toContain('(required)');
    expect(passwordInput(html)).toContain('aria-required="true"');
    expect(passwordInput(html)).toContain('placeholder="Enter an API key"');
    expect(html).toContain('value="OpenAI test"');
    expect(html).toContain('value="model-a"');
  });

  it('shows a saved key by its mask only and no longer requires it', () => {
    const cloud = connection('anthropic', { keyMask: '****wxyz' });
    const html = render({ ...defaultData(), connections: [cloud], activeConnection: cloud.id });
    const input = passwordInput(html);
    expect(input).toContain('placeholder="Saved ****wxyz"');
    expect(input).toContain('aria-required="false"');
    expect(input).toContain('value=""');
    expect(html).toContain('(required)');
  });

  it('lets only a custom connection edit its address', () => {
    const custom = connection('custom', { url: 'http://localhost:8000/v1' });
    const html = render({ ...defaultData(), connections: [custom], activeConnection: custom.id });
    expect(html).toContain('Base URL<input placeholder="http://localhost:8000/v1" id="connection-url" value="http://localhost:8000/v1"/>');
  });

  it('checks Ollama and offers an installed-model picker without an API key field', () => {
    const local = connection('ollama');
    const html = render({ ...defaultData(), connections: [local], activeConnection: local.id });
    expect(html).toContain('Checking for Ollama');
    expect(html).toContain('Installed model<select disabled=""');
    expect(html).toContain('Refresh models');
    expect(html).not.toContain('name="provider-pass"');
    expect(html).toMatch(/disabled="">Save connection/);
  });

  it('keeps Refresh models in the same group as the model it refreshes', () => {
    const local = connection('ollama');
    const html = render({ ...defaultData(), connections: [local], activeConnection: local.id });
    const start = html.indexOf('<div class="model-field" role="group" aria-label="Model">');
    const group = html.slice(start, html.indexOf('</div>', start));
    expect(group).toContain('Installed model<select');
    expect(group).toContain('>Refresh models</button>');
    expect(count(html, 'Refresh models</button>')).toBe(1);
  });

  it('keeps the context length and tool protocol part of the connection form', () => {
    const html = render(defaultData());
    expect(html).toContain('<form id="connection-form"');
    expect(html).toMatch(/Context length \(tokens\)<input form="connection-form"/);
    expect(html).toMatch(/Agent tool protocol<select form="connection-form"/);
  });

  it('keeps the chosen tool protocol and context length', () => {
    const local = connection('ollama', { toolProtocol: 'text', contextTokens: 32768 });
    const html = render({ ...defaultData(), connections: [local], activeConnection: local.id });
    expect(selectedOption(html, '<label>Agent tool protocol<select')).toBe('Text block fallback');
    expect(html).toContain('value="32768"');
    const plain = render({ ...defaultData(), connections: [connection('ollama')], activeConnection: 'c-ollama' });
    expect(selectedOption(plain, '<label>Agent tool protocol<select')).toBe('Native tool calling');
  });
});

describe('settings preferences', () => {
  it('marks the chosen theme, accent, reading font and text size', () => {
    const html = render({ ...defaultData(), theme: 'midnight', accent: 'ember', readingFont: 'serif', zoom: 1.5 });
    expect(pressed(html, 'Theme')).toEqual(['Midnight']);
    expect(pressed(html, 'Accent')).toEqual(['Ember']);
    expect(pressed(html, 'Reading font')).toEqual(['Serif']);
    expect(pressed(html, 'Text size')).toEqual(['150%']);
  });

  it('falls back to the signal accent, sans font and 100 percent text', () => {
    const data = { ...defaultData(), accent: undefined, readingFont: undefined, zoom: undefined };
    const html = render(data);
    expect(pressed(html, 'Accent')).toEqual(['Signal']);
    expect(pressed(html, 'Reading font')).toEqual(['Sans']);
    expect(pressed(html, 'Text size')).toEqual(['100%']);
  });

  it('shows a listed font as chosen and an unlisted one in the other font box', () => {
    const html = render({ ...defaultData(), fonts: { ui: 'Georgia', code: 'Fira Code', codeSize: 14 } });
    expect(selectedOption(html, 'id="font-interface-font"')).toBe('Georgia');
    expect(selectedOption(html, 'id="font-code-font"')).toBe('Other installed font');
    expect(html).toMatch(/<input aria-label="Code font name"[^>]*value="Fira Code"\/>/);
    expect(html).not.toContain('aria-label="Interface font name"');
    expect(count(html, '>Use font</button>')).toBe(1);
    expect(selectedOption(html, 'id="code-size"')).toBe('14 px');
  });

  it('turns the stall picker off with automatic continuing and shows the chosen wait', () => {
    const on = render({ ...defaultData(), continuity: { autoContinue: true, stallSeconds: 180 } });
    expect(selectedOption(on, 'Restart a silent reply after<select')).toBe('3 minutes');
    expect(on).not.toMatch(/Restart a silent reply after<select disabled=""/);
    const off = render({ ...defaultData(), continuity: { autoContinue: false, stallSeconds: 30 } });
    expect(off).toMatch(/Restart a silent reply after<select disabled=""/);
    expect(selectedOption(off, 'Restart a silent reply after<select')).toBe('30 seconds');
  });

  it('reflects the read-only approval switch', () => {
    const tick = (html: string) => /<input type="checkbox"( checked="")?\/>Allow read-only tools/.exec(html)?.[1];
    expect(tick(render({ ...defaultData(), approveReads: true }))).toBe(' checked=""');
    expect(tick(render({ ...defaultData(), approveReads: false }))).toBeUndefined();
  });

  it('keeps spell-check off until it is turned on', () => {
    const tick = (html: string) => /<input type="checkbox"( checked="")?\/>Check spelling as I type/.exec(html)?.[0];
    expect(tick(render(defaultData()))).toBe('<input type="checkbox"/>Check spelling as I type');
    expect(tick(render({ ...defaultData(), spellcheck: true }))).toContain('checked=""');
  });
});

describe('personal, memory and archived chats', () => {
  it('fills the personal form from saved settings', () => {
    const data = { ...defaultData(), personal: { name: 'Tester', about: 'Studies maths', reply: 'Keep it short' } };
    const html = renderToStaticMarkup(<Personal data={data} update={noop}/>);
    expect(html).toContain('value="Tester"');
    expect(html).toContain('>Studies maths</textarea>');
    expect(html).toContain('>Keep it short</textarea>');
    expect(html).toContain('<button class="primary">Save</button>');
  });

  it('lists saved memories with a delete button each, or explains how to add one', () => {
    const memory = [{ id: 'm1', text: 'Prefers metric units', created: 1 }, { id: 'm2', text: 'Writes in Markdown', created: 2 }];
    const html = renderToStaticMarkup(<Memory data={{ ...defaultData(), memory, useMemory: true }} update={noop}/>);
    expect(html).toContain('<p>Prefers metric units</p>');
    expect(count(html, 'aria-label="Delete memory ')).toBe(2);
    expect(html).toContain('checked=""');
    expect(html).not.toContain('Nothing saved yet.');
    const empty = renderToStaticMarkup(<Memory data={{ ...defaultData(), memory: [] }} update={noop}/>);
    expect(empty).toContain('Nothing saved yet. Choose Remember this on a message to add it here.');
    expect(empty).not.toContain('checked=""');
  });

  it('only lists archived chats in settings', () => {
    const chats: Thread[] = [
      { id: 'a', title: 'Old trip notes', mode: 'chat', updated: 1, messages: [], archived: true },
      { id: 'b', title: 'Current essay', mode: 'chat', updated: 2, messages: [], archived: false },
    ];
    const html = render({ ...defaultData(), threads: chats });
    expect(html).toContain('<span>Old trip notes</span>');
    expect(html).not.toContain('Current essay');
    expect(count(html, '>Unarchive</button>')).toBe(1);
    expect(renderToStaticMarkup(<ArchivedChats chats={[]} unarchive={noop} remove={noop}/>)).toContain('No archived chats.');
  });
});
