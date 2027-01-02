import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import type { AppData, Message } from '../src/shared';
import { ComparisonView } from '../src/ui/comparison-view';
import { Plugins } from '../src/ui/plugins';
import { Library } from '../src/ui/library';
import { phoneDot } from '../src/ui/phone-health';

const nothing = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

function library(data: AppData, initial?: 'prompts' | 'persona' | 'backups') {
  return renderToStaticMarkup(<Library data={data} update={nothing} close={nothing} usePrompt={nothing} initial={initial}/>);
}

describe('Library', () => {
  it('offers its heading as a keyboard focus destination outside the tab order', () => {
    expect(library(defaultData())).toContain('<h1 id="library-title" tabindex="-1">Library</h1>');
  });

  it('shows the editor first, but opens persona import when there is nothing to select', () => {
    expect(library(defaultData())).toContain('<details class="setting-card library-import"><summary>Import a prompt pack</summary>');
    expect(library(defaultData(), 'persona')).toContain('<details class="setting-card library-import" open="">');
    expect(library(defaultData())).toContain('aria-labelledby="library-title"');
  });

  it('does not report an empty plugin list or offer installation before the first load', () => {
    const html = renderToStaticMarkup(<Plugins note={nothing}/>);
    expect(html).toContain('role="status">Loading plugins…');
    expect(html).not.toContain('No plugins yet.');
    expect(html).toContain('disabled="">Add a plugin folder');
  });

  it('shows an empty prompt list with sharing and saving switched off', () => {
    const html = library(defaultData());
    expect(html).toContain('No saved prompts yet.');
    expect(html).toMatch(/disabled=""[^>]*>Copy prompt pack/);
    expect(html).toMatch(/disabled=""[^>]*>Save prompt/);
    expect(html).toContain('aria-pressed="true">Saved prompts');
    expect(html).toContain('orbit-prompts:v1:');
  });

  it('lists saved prompts with their titles and escapes their text', () => {
    const data = { ...defaultData(), prompts: [{ title: 'Review', text: 'Check <this> & that' }, { title: 'Plan', text: 'Write a plan' }] };
    const html = library(data);
    expect(count(html, 'class="saved-item"')).toBe(2);
    expect(html).toContain('<strong>Review</strong> <small>Check &lt;this&gt; &amp; that</small>');
    expect(html).not.toContain('No saved prompts yet.');
    expect(html).not.toMatch(/disabled=""[^>]*>Copy prompt pack/);
  });

  it('marks the persona in use and gives others a default tagline', () => {
    const persona = (name: string, tagline = '') => ({ name, tagline, instructions: 'x', greeting: '', starters: [] });
    const data = { ...defaultData(), personas: [persona('Tutor', 'Patient help'), persona('Critic')], activePersona: 'Tutor' };
    const html = library(data, 'persona');
    expect(html).toContain('aria-pressed="true">In use');
    expect(html).toContain('aria-pressed="false">Use in new chats');
    expect(html).toContain('<small>Imported Pagoda assistant</small>');
    expect(html).toContain('orbit-persona:v1:');
    expect(html).not.toContain('Saved prompts</h2>');
  });

  it('shows only the backup import on the backups tab', () => {
    const html = library(defaultData(), 'backups');
    expect(html).toContain('Import Android chats');
    expect(html).toContain('>Choose a backup</button>');
    expect(html).not.toContain('Import code');
  });
});

describe('phone status dot', () => {
  it('prefers a connected phone, then a listening bridge', () => {
    expect(phoneDot()).toEqual({ status: 'unreachable' });
    expect(phoneDot({ listening: true } as never)).toEqual({ status: 'running' });
    expect(phoneDot({ listening: false, devices: [{ connected: true }] } as never)).toEqual({ status: 'paired' });
    expect(phoneDot({ listening: true, devices: [{ connected: false }] } as never)).toEqual({ status: 'running' });
  });
});

describe('ComparisonView', () => {
  const reply = (id: string, text: string, extra: Partial<Message> = {}): Message => ({ id, role: 'assistant', text, status: 'done', ...extra });
  const view = (props: Partial<Parameters<typeof ComparisonView>[0]>) => renderToStaticMarkup(<ComparisonView
    original={{ model: 'model-a', reply: reply('a', 'First answer') }} candidate={{ model: 'model-b', reply: reply('b', 'Second answer') }}
    keep={nothing} keeping={false} close={nothing} save={nothing} canvas={nothing} stop={nothing} {...props}/>);

  it('shows both replies with keep buttons and no stop button when finished', () => {
    const html = view({});
    expect(html).toContain('aria-label="model-a"');
    expect(html).toContain('First answer');
    expect(html).toContain('Second answer');
    expect(count(html, '>Keep this one</button>')).toBe(2);
    expect(count(html, 'disabled=""')).toBe(0);
    expect(html).not.toContain('>Stop</button>');
  });

  it('locks both choices and offers Stop while the second reply streams', () => {
    const html = view({ candidate: { model: 'model-b', reply: reply('', 'Partial', { status: 'streaming' }), streaming: true } });
    expect(count(html, 'disabled=""')).toBe(2);
    expect(html).toContain('>Stop</button>');
    expect(html).toContain('aria-label="Pagoda is writing"');
  });

  it('splits a long model name to keep its ending visible', () => {
    const name = 'organization/very-long-model-name-v2';
    const html = view({ original: { model: name, reply: reply('a', 'x') } });
    expect(html).toContain('<span>' + name.slice(0, -8) + '</span><span>' + name.slice(-8) + '</span>');
    const short = view({ original: { model: 'short', reply: reply('a', 'x') } });
    expect(short).toContain('<span>short</span><span></span>');
  });

  it('shows the error, a stopped reply and a waiting note', () => {
    const html = view({
      original: { model: 'model-a', reply: reply('a', 'cut', { status: 'cancelled' }) },
      candidate: { model: 'model-b', reply: reply('b', '', { status: 'error' }), waiting: true },
    });
    expect(html).toContain('<p class="stopped-reply">Stopped</p>');
    expect(html).toContain('Pagoda could not finish the reply. Try again.');
    expect(html).toContain('Still waiting for the model.');
  });

  it('disables closing while a choice is being kept', () => {
    const html = view({ keeping: true });
    expect(html).toMatch(/disabled=""[^>]*aria-label="Close comparison"|aria-label="Close comparison"[^>]*disabled=""/);
  });
});
