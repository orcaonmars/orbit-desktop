import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { maxDraftPhotos, maxDraftUploads, type Connection, type Persona } from '../src/shared';
import type { SlashCommand } from '../src/composer';
import { RiskList, SummaryNotice, TodoPanel } from '../src/ui/agent-panels';
import { ComposerMenu, commandOptions, composerMenuId, optionId, pathOptions } from '../src/ui/composer-menu';
import { EmptyChat, EmptyTask, when } from '../src/ui/empty-chat';
import { ModelMenu } from '../src/ui/model-menu';
import { Palette, paletteOptionId } from '../src/ui/palette';
import { Syntax } from '../src/ui/syntax';

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('RiskList', () => {
  it('renders nothing without risks', () => {
    expect(renderToStaticMarkup(<RiskList/>)).toBe('');
    expect(renderToStaticMarkup(<RiskList risks={[]}/>)).toBe('');
  });

  it('lists each risk under a labelled note', () => {
    const html = renderToStaticMarkup(<RiskList risks={['Deletes files', 'Uses the network']}/>);
    expect(html).toContain('role="note" aria-label="Why this command is risky"');
    expect(html).toContain('Orbit asks twice before it runs this command.');
    expect(html).toContain('<li>Deletes files</li><li>Uses the network</li>');
  });
});

describe('TodoPanel', () => {
  it('renders nothing for an empty checklist', () => {
    expect(renderToStaticMarkup(<TodoPanel todos={[]}/>)).toBe('');
  });

  it('counts finished items, names the current one and sets the progress value', () => {
    const html = renderToStaticMarkup(<TodoPanel todos={[
      { text: 'Read the brief', state: 'done' },
      { text: 'Write the tests', state: 'active' },
      { text: 'Open a review', state: 'pending' },
      { text: 'Tidy up', state: 'pending' },
    ]}/>);
    expect(html).toContain('<span class="todo-count">1 of 4 done</span>');
    expect(html).toContain('<span class="todo-current" title="Write the tests">Write the tests</span>');
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain('style="width:25%"');
    expect(count(html, 'class="todo-item done"')).toBe(1);
    expect(count(html, 'class="todo-item active"')).toBe(1);
    expect(count(html, 'class="todo-item pending"')).toBe(2);
    expect(html).toContain('<span class="visually-hidden">In progress</span>');
    expect(count(html, '<span class="visually-hidden">Not started</span>')).toBe(2);
  });

  it('shows a full meter and no current item when everything is done', () => {
    const html = renderToStaticMarkup(<TodoPanel todos={[{ text: 'One', state: 'done' }, { text: 'Two', state: 'done' }]}/>);
    expect(html).toContain('2 of 2 done');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).not.toContain('todo-current');
    expect(count(html, '<span class="visually-hidden">Done</span>')).toBe(2);
  });
});

describe('SummaryNotice', () => {
  it('says how many messages the summary replaced', () => {
    const html = renderToStaticMarkup(<SummaryNotice text="Notes so far" replaced={12}/>);
    expect(html).toContain('Earlier work summarized, 12 messages');
    expect(html).toContain('Notes so far');
  });

  it('leaves the count out when it is unknown or zero', () => {
    expect(renderToStaticMarkup(<SummaryNotice text="x"/>)).toContain('<span class="summary-title">Earlier work summarized</span>');
    expect(renderToStaticMarkup(<SummaryNotice text="x" replaced={0}/>)).toContain('<span class="summary-title">Earlier work summarized</span>');
  });
});

describe('EmptyTask', () => {
  it('asks for a folder only until one is selected', () => {
    const empty = renderToStaticMarkup(<EmptyTask hasWorkspace={false} openFolder={noop}/>);
    expect(empty).toContain('Open a folder to start a task');
    expect(empty).toContain('Open folder</button>');
    const ready = renderToStaticMarkup(<EmptyTask hasWorkspace openFolder={noop}/>);
    expect(ready).toContain('Describe the task');
    expect(ready).not.toContain('Open a folder');
    expect(ready).not.toContain('<button');
  });
});

describe('EmptyChat', () => {
  const recent = [
    { id: 'a', title: 'Observation totals', updated: Date.now() - 5 * 60_000 },
    { id: 'b', title: 'Update the field guide', updated: Date.now() - 3 * 3_600_000 },
  ];

  it('offers the drop zone, recent chats and the phone link, with no suggestion cards', () => {
    const html = renderToStaticMarkup(<EmptyChat setPrompt={noop} attach={noop} recent={recent} openChat={noop}
      phonePaired={false} openPhone={noop}/>);
    expect(html).toContain('class="drop-zone"');
    expect(html).toContain('Pick up where you left off');
    expect(html).toContain('<span>Observation totals</span><small>5 min ago</small>');
    expect(html).toContain('<span>Update the field guide</span><small>3 h ago</small>');
    expect(html).toContain('Pair your phone');
    expect(html).not.toContain('class="starter"');
  });

  it('says when the phone is already paired', () => {
    expect(renderToStaticMarkup(<EmptyChat setPrompt={noop} phonePaired openPhone={noop}/>)).toContain('Your phone is paired');
  });

  it('puts the screenshot action first, then at most three chats, with the real limits in one line', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((id, index) => ({ id, title: 'Chat ' + id, updated: Date.now() - index * 60_000 }));
    const html = renderToStaticMarkup(<EmptyChat setPrompt={noop} attach={noop} recent={many} openChat={noop} openPhone={noop}/>);
    expect(html.indexOf('<button')).toBe(html.indexOf('<button type="button" class="drop-zone"'));
    expect(html.match(/<span>Chat \w<\/span>/g)).toEqual(['<span>Chat a</span>', '<span>Chat b</span>', '<span>Chat c</span>']);
    expect(count(html, `<span>Up to ${maxDraftPhotos} photos, read in batches, or ${maxDraftUploads} files.</span>`)).toBe(1);
  });

  it('lists an assistant\'s own prompts under its name', () => {
    const persona: Persona = { name: 'Tutor', instructions: '', tagline: '', greeting: '',
      starters: [{ title: 'Quiz me', hint: 'Five quick questions', prompt: 'Quiz me on ', icon: 'bulb' }] };
    const html = renderToStaticMarkup(<EmptyChat persona={persona} setPrompt={noop}/>);
    expect(html).toContain('<h2>Tutor</h2>');
    expect(html).toContain('<span>Quiz me</span><small>Five quick questions</small>');
  });

  it('shows nothing extra for an assistant with no prompts and no history', () => {
    const persona: Persona = { name: 'Plain', instructions: '', tagline: '', greeting: '', starters: [] };
    expect(count(renderToStaticMarkup(<EmptyChat persona={persona} setPrompt={noop}/>), 'class="empty-row"')).toBe(0);
  });

  it('keeps the greeting in a project and names it', () => {
    const html = renderToStaticMarkup(<EmptyChat projectName="Thesis" setPrompt={noop} attach={noop} recent={recent} openChat={noop}/>);
    expect(html).toMatch(/<h1>(?:Good morning|Good afternoon|Good evening|Still up\?)<\/h1>/);
    expect(html).toContain('<strong>Thesis</strong>');
    expect(html).toContain('Chats here use this project&#x27;s instructions and files.');
    expect(html).not.toContain('class="drop-zone"');
  });
});

describe('when', () => {
  const now = Date.UTC(2026, 11, 18, 12);
  it('reads recent times plainly', () => {
    expect(when(now - 20_000, now)).toBe('Just now');
    expect(when(now - 12 * 60_000, now)).toBe('12 min ago');
    expect(when(now - 26 * 3_600_000, now)).toBe('Yesterday');
  });
});

describe('ComposerMenu', () => {
  const options = [
    { key: 'a', label: '/plan', detail: 'Make a plan', note: 'Project', icon: 'bolt' as const },
    { key: 'b', label: '/help', icon: 'bolt' as const },
  ];

  it('marks only the selected option and shows details and notes', () => {
    const html = renderToStaticMarkup(<ComposerMenu label="Commands" options={options} selected={1} empty="None" choose={noop} hover={noop}/>);
    expect(html).toContain('id="' + composerMenuId + '" role="listbox" tabindex="0" aria-label="Commands"');
    expect(html).toContain('id="' + optionId(0) + '" role="option" aria-selected="false" class="composer-option"');
    expect(html).toContain('id="' + optionId(1) + '" role="option" aria-selected="true" class="composer-option selected"');
    expect(html).toContain('<span class="composer-option-detail">Make a plan</span><span class="composer-option-note">Project</span>');
    expect(count(html, 'composer-option-detail')).toBe(1);
    expect(html).not.toContain('composer-menu-empty');
  });

  it('shows the empty line when nothing matches', () => {
    const html = renderToStaticMarkup(<ComposerMenu label="Files" options={[]} selected={0} empty="No files match." choose={noop} hover={noop}/>);
    expect(html).toContain('<p class="composer-menu-empty">No files match.</p>');
    expect(html).not.toContain('role="option"');
  });

  it('renders command and path options built from real data', () => {
    const commands: SlashCommand[] = [
      { name: 'review', description: 'Review the diff', source: 'workspace', body: '' },
      { name: 'notes', description: 'Write notes', source: 'personal', skill: true, body: '' },
    ];
    const html = renderToStaticMarkup(<ComposerMenu label="Commands" options={[...commandOptions(commands), ...pathOptions([{ path: 'src\\ui\\app.tsx', kind: 'file' }, { path: 'docs', kind: 'folder' }])]}
      selected={0} empty="" choose={noop} hover={noop}/>);
    expect(html).toContain('/review</span><span class="composer-option-detail">Review the diff</span><span class="composer-option-note">Project</span>');
    expect(html).toContain('/notes</span><span class="composer-option-detail">Write notes</span><span class="composer-option-note">Personal skill</span>');
    expect(html).toContain('app.tsx</span><span class="composer-option-detail">src/ui</span>');
    expect(html).toContain('<span class="composer-option-label">docs/</span></div>');
  });
});

describe('Palette', () => {
  const actions = [
    { label: 'New chat', icon: 'plus' as const, keys: 'Ctrl+N', run: noop },
    { label: 'Settings', icon: 'gear' as const, run: noop },
  ];

  it('lists every action with the first one current and its keys', () => {
    const html = renderToStaticMarkup(<Palette actions={actions} chats={[]} openChat={noop} close={noop}/>);
    expect(count(html, 'role="option"')).toBe(2);
    expect(html).toContain('aria-activedescendant="' + paletteOptionId(0) + '"');
    expect(html).toContain('id="' + paletteOptionId(0) + '" role="option" aria-selected="true" class="current"');
    expect(html).toContain('id="' + paletteOptionId(1) + '" role="option" aria-selected="false" class=""');
    expect(html).toContain('<kbd>Ctrl+N</kbd>');
    expect(count(html, '<kbd>')).toBe(1);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('No chats or actions match');
  });

  it('does not list chats before anything is typed', () => {
    const chat = { id: 'c1', title: 'Budget plan', mode: 'chat' as const, updated: 1, messages: [] };
    const html = renderToStaticMarkup(<Palette actions={[]} chats={[chat]} openChat={noop} close={noop}/>);
    expect(html).not.toContain('Budget plan');
    expect(html).toContain('No chats or actions to show yet.');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-activedescendant');
  });
});

describe('Syntax', () => {
  it('shows plain code as escaped text before any highlighter loads', () => {
    expect(renderToStaticMarkup(<Syntax code={'if (a < b) { run(); }'} language="ts"/>)).toBe('if (a &lt; b) { run(); }');
    expect(renderToStaticMarkup(<Syntax code="<b>plain</b>" language="text"/>)).toBe('&lt;b&gt;plain&lt;/b&gt;');
    expect(renderToStaticMarkup(<Syntax code="" language=""/>)).toBe('');
  });
});

describe('ModelMenu', () => {
  const local: Connection = { id: 'l', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434/v1', model: 'small-model' };
  const cloud: Connection = { id: 'o', kind: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'big-model' };

  it('names the chosen model on the closed chip and hides the list', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[local, cloud]} selected={cloud} model="other-model" open={false} toggle={noop} choose={noop} settings={noop}/>);
    expect(html).toContain('<span>other-model</span>');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('model-groups');
    const fallback = renderToStaticMarkup(<ModelMenu connections={[cloud]} selected={cloud} open={false} toggle={noop} choose={noop} settings={noop}/>);
    expect(fallback).toContain('<span>big-model</span>');
  });

  it('starts the search with the text typed after /model', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[local]} selected={local} open toggle={noop} choose={noop} settings={noop} query="small"/>);
    expect(html).toContain('placeholder="Search available models" autofocus="" value="small"');
    const plain = renderToStaticMarkup(<ModelMenu connections={[local]} selected={local} open toggle={noop} choose={noop} settings={noop}/>);
    expect(plain).toContain('placeholder="Search available models" value=""');
  });

  it('shows one loading group per connection and marks the current one', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[local, cloud]} selected={cloud} open toggle={noop} choose={noop} settings={noop}/>);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('<section aria-label="Ollama"><h2 class="model-provider-heading">Ollama</h2>');
    expect(html).toContain('<h2 class="model-provider-heading">OpenAI<small>Current connection</small></h2>');
    expect(count(html, 'class="model-state"')).toBe(2);
    expect(html).toContain('aria-label="Search models"');
    expect(html).toContain('>Manage connections</button>');
    expect(html).not.toContain('No model connections yet.');
  });

  it('explains how to add a connection when there are none', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[]} open toggle={noop} choose={noop} settings={noop}/>);
    expect(html).toContain('<span>Choose a model</span>');
    expect(html).toContain('No model connections yet. Add a local model or provider in Settings.');
    expect(html).not.toContain('Search models');
  });
});
