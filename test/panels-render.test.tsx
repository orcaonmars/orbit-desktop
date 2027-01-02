import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { maxDraftPhotos, maxDraftUploads, type Connection, type Persona } from '../src/shared';
import type { SlashCommand } from '../src/composer';
import { RiskList, SummaryNotice, TodoPanel } from '../src/ui/agent-panels';
import { ComposerMenu, commandOptions, composerMenuId, optionId, pathOptions } from '../src/ui/composer-menu';
import { EmptyChat, EmptyTask, modelTitle } from '../src/ui/empty-chat';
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
    expect(html).toContain('<strong>Can’t be undone</strong>');
    expect(html).toContain('Pagoda asks twice before it runs this command.');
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
    expect(html).toContain('<span class="todo-count">· 2 of 4</span>');
    expect(html).toContain('<span class="todo-current" title="Write the tests">Write the tests</span>');
    expect(html).toContain('aria-valuenow="25" aria-valuetext="1 of 4 done"');
    expect(html).toContain('style="width:25%"');
    expect(count(html, 'class="todo-item done"')).toBe(1);
    expect(count(html, 'class="todo-item active"')).toBe(1);
    expect(count(html, 'class="todo-item pending"')).toBe(2);
    expect(html).toContain('<span class="visually-hidden">In progress</span>');
    expect(count(html, '<span class="visually-hidden">Not started</span>')).toBe(2);
  });

  it('shows a full meter and no current item when everything is done', () => {
    const html = renderToStaticMarkup(<TodoPanel todos={[{ text: 'One', state: 'done' }, { text: 'Two', state: 'done' }]}/>);
    expect(html).toContain('· 2 of 2</span>');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).not.toContain('todo-current');
    expect(count(html, '<span class="visually-hidden">Done</span>')).toBe(2);
  });
});

describe('SummaryNotice', () => {
  it('marks where the summary takes over and offers the originals', () => {
    const html = renderToStaticMarkup(<SummaryNotice text="Notes so far" originals={{ shown: false, toggle: () => undefined }}/>);
    expect(html).toContain('<span class="summary-title">Earlier messages summarized</span>');
    expect(html).toContain('aria-expanded="false">Show originals<');
    expect(html).toContain('Notes so far');
    expect(renderToStaticMarkup(<SummaryNotice text="x" originals={{ shown: true, toggle: () => undefined }}/>)).toContain('Hide originals');
  });

  it('offers nothing when no message comes before it', () => {
    expect(renderToStaticMarkup(<SummaryNotice text="x"/>)).not.toContain('<button');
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
  it('is titled with the model and offers the drop row and the phone link, with nothing the sidebar already has', () => {
    const html = renderToStaticMarkup(<EmptyChat model="qwen3:8b" setPrompt={noop} attach={noop} phonePaired={false} openPhone={noop}/>);
    expect(html).toContain('<h1><bdi>qwen3:8b</bdi></h1>');
    expect(count(html, 'class="mark"')).toBe(1);
    expect(html.indexOf('class="mark"')).toBeLessThan(html.indexOf('<h1>'));
    expect(html).toContain('class="drop-zone"');
    expect(html).toContain('Pair your phone');
    expect(html).not.toMatch(/Good (?:morning|afternoon|evening)|Still up|Pick up where|class="starter"/);
  });

  it('asks for a model when there is none, and names the sign-in when the plan picks the model', () => {
    expect(renderToStaticMarkup(<EmptyChat setPrompt={noop}/>)).toContain('<h1>Choose a model</h1>');
    expect(modelTitle('default', { name: 'ChatGPT' })).toBe('ChatGPT');
    expect(modelTitle('qwen3:8b', { name: 'Ollama' })).toBe('qwen3:8b');
    expect(modelTitle('')).toBeUndefined();
    expect(modelTitle(undefined, { name: 'Ollama' })).toBeUndefined();
  });

  it('says when the phone is already paired', () => {
    expect(renderToStaticMarkup(<EmptyChat setPrompt={noop} phonePaired openPhone={noop}/>)).toContain('Your phone is paired');
  });

  it('puts the screenshot action first, with the real limits in one line', () => {
    const html = renderToStaticMarkup(<EmptyChat setPrompt={noop} attach={noop} openPhone={noop}/>);
    expect(html.indexOf('<button')).toBe(html.indexOf('<button type="button" class="drop-zone"'));
    expect(count(html, `<span>Up to ${maxDraftPhotos} photos, read in batches, or ${maxDraftUploads} files.</span>`)).toBe(1);
  });

  it('lists an assistant\'s own prompts under its name', () => {
    const persona: Persona = { name: 'Tutor', instructions: '', tagline: '', greeting: '',
      starters: [{ title: 'Quiz me', hint: 'Five quick questions', prompt: 'Quiz me on ', icon: 'bulb' }] };
    const html = renderToStaticMarkup(<EmptyChat persona={persona} setPrompt={noop}/>);
    expect(html).toContain('<h2>Tutor</h2>');
    expect(html).toContain('<span>Quiz me</span><small>Five quick questions</small>');
  });

  it('shows nothing extra for an assistant with no prompts', () => {
    const persona: Persona = { name: 'Plain', instructions: '', tagline: '', greeting: '', starters: [] };
    expect(count(renderToStaticMarkup(<EmptyChat persona={persona} setPrompt={noop}/>), 'class="empty-row"')).toBe(0);
  });

  it('keeps the model as the title in a project and names the project', () => {
    const html = renderToStaticMarkup(<EmptyChat model="qwen3:8b" projectName="Thesis" setPrompt={noop} attach={noop}/>);
    expect(html).toContain('<h1><bdi>qwen3:8b</bdi></h1>');
    expect(html).toContain('<strong>Thesis</strong>');
    expect(html).toContain('Chats here use this project’s instructions and files.');
    expect(html).not.toContain('class="drop-zone"');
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
    { label: 'New chat', icon: 'plus' as const, shortcut: 'new-chat' as const, run: noop },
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
    expect(plain).toContain('placeholder="Search available models" autofocus="" value=""');
  });

  it('shows one loading group per connection and marks the current one', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[local, cloud]} selected={cloud} open toggle={noop} choose={noop} settings={noop}/>);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('<section aria-label="Ollama"><h2 class="model-provider-heading">Ollama</h2>');
    expect(html).toContain('<h2 class="model-provider-heading">OpenAI<small>Current</small></h2>');
    expect(count(html, 'class="model-state"')).toBe(2);
    expect(html).toContain('aria-label="Search models"');
    expect(html).toContain('>Manage models</button>');
    expect(html).not.toContain('No models yet.');
  });

  it('explains how to add a connection when there are none', () => {
    const html = renderToStaticMarkup(<ModelMenu connections={[]} open toggle={noop} choose={noop} settings={noop}/>);
    expect(html).toContain('<span>Choose a model</span>');
    expect(html).toContain('No models yet. Add a local model or provider in Settings.');
    expect(html).not.toContain('Search models');
  });
});
