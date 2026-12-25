import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { presets, type Connection, type Thread } from '../src/shared';
import { ComparisonView, keepWait } from '../src/ui/comparison-view';
import { Library, Phone } from '../src/ui/library';
import { setupError, setupProblem } from '../src/ui/onboarding';
import { ArchivedChats, itemName, Memory } from '../src/ui/personal';
import { ProjectPage, projectNameError } from '../src/ui/projects';
import ShortcutsSheet from '../src/ui/shortcuts-sheet';
import { shortcut, shortcuts, type Shortcut } from '../src/ui/shortcuts';

const shortcutRows = Object.values(shortcuts).flatMap(({ keys, label }) => keys.map(name => [name, label] as const));

const noop = () => {};
const source = (name: string) => readFileSync(resolve('src/ui', name), 'utf8').replace(/\r\n/g, '\n');
const connection = (kind: Connection['kind'], extra: Partial<Connection> = {}): Connection =>
  ({ id: '', kind, name: presets[kind].label, url: presets[kind].url, model: '', ...extra });

describe('item names on list actions', () => {
  it('shortens long item text and names empty items', () => {
    expect(itemName('  Weekly\n summary ')).toBe('Weekly summary');
    expect(itemName('x'.repeat(80))).toHaveLength(60);
    expect(itemName('x'.repeat(80)).endsWith('...')).toBe(true);
    expect(itemName('   ')).toBe('without a name');
  });

  it('names the memory each delete button removes', () => {
    const memory = [{ id: 'm1', text: 'Prefers metric units', created: 1 }];
    const html = renderToStaticMarkup(<Memory data={{ ...defaultData(), memory }} update={noop}/>);
    expect(html).toContain('aria-label="Delete memory Prefers metric units"');
  });

  it('names the archived chat on Unarchive and Delete', () => {
    const chats = [{ id: 't1', title: 'Trip ideas' }] as Thread[];
    const html = renderToStaticMarkup(<ArchivedChats chats={chats} unarchive={noop} remove={noop}/>);
    expect(html).toContain('aria-label="Unarchive chat Trip ideas"');
    expect(html).toContain('aria-label="Delete chat Trip ideas"');
  });

  it('names saved prompts and personas in the library', () => {
    const data = { ...defaultData(), prompts: [{ title: 'Weekly summary', text: 'Sum up the week' }, { title: '', text: 'Untitled prompt text' }],
      personas: [{ name: 'Tutor', tagline: 'Explains', instructions: 'Teach' }], activePersona: 'Tutor' } as ReturnType<typeof defaultData>;
    const prompts = renderToStaticMarkup(<Library data={data} update={noop} close={noop} usePrompt={noop}/>);
    expect(prompts).toContain('aria-label="Use prompt Weekly summary Sum up the week"');
    expect(prompts).toContain('aria-label="Use prompt Untitled prompt text"');
    const personas = renderToStaticMarkup(<Library data={data} update={noop} close={noop} usePrompt={noop} initial="persona"/>);
    expect(personas).toContain('aria-label="Copy code for assistant Tutor"');
    expect(personas).toMatch(/aria-label="In use: Tutor" aria-pressed="true"/);
  });

  it('names phone folders and paired phones on Remove and Revoke', () => {
    const library = source('library.tsx');
    expect(library).toContain("aria-label={uiText(en.phone_remove_folder, itemName(folder.name))}");
    expect(library).toContain("aria-label={uiText(en.phone_revoke_access, itemName(device.name))}");
  });

  it('names the reply each Keep this one button keeps and explains when it is unavailable', () => {
    const html = renderToStaticMarkup(<ComparisonView original={{ model: 'model-a' }} candidate={{ model: 'model-b', streaming: true }}
      keep={noop} keeping={false} close={noop} save={noop} canvas={noop} stop={noop}/>);
    expect(html).toContain('aria-label="Keep this one, the reply from model-a"');
    expect(html).toContain('title="' + keepWait + '"');
  });
});

describe('disabled buttons explain why', () => {
  it('points empty library buttons at their reasons', () => {
    const html = renderToStaticMarkup(<Library data={defaultData()} update={noop} close={noop} usePrompt={noop}/>);
    for (const id of ['prompt-pack-reason', 'save-prompt-reason', 'import-code-reason']) {
      expect(html).toContain('aria-describedby="' + id + '"');
      expect(html).toContain('id="' + id + '"');
    }
  });

  it('announces the phone status check without treating unloaded lists as empty', () => {
    const html = renderToStaticMarkup(<Phone close={noop}/>);
    expect(html).toContain('role="status">Checking phone access…');
    expect(html).not.toContain('Show pairing code');
    expect(html).not.toContain('No phones are paired.');
    expect(html).not.toContain('No folders yet.');
  });
});

describe('task controls', () => {
  it('ties the trust hooks box to the warning about what trusted commands can do', () => {
    const controls = source('task-controls.tsx');
    expect(controls).toContain('<small id="hook-trust-note">');
    expect(controls).toContain("aria-describedby={info.hooks.length ? 'hook-trust-note' : undefined}");
  });
});

describe('form validation', () => {
  it('finds the first setup field that stops Continue, in screen order', () => {
    expect(setupProblem(connection('custom', { url: ' ' }), '', [])?.field).toBe('url');
    expect(setupProblem(connection('openai'), '', [])).toEqual({ field: 'key', message: 'Enter your API key.' });
    expect(setupProblem(connection('openai'), 'k', [])).toEqual({ field: 'model', message: 'Enter a model ID.' });
    expect(setupProblem(connection('openai'), 'k', ['gpt'])).toEqual({ field: 'model', message: 'Choose a model to continue.' });
    expect(setupProblem(connection('openai', { model: 'gpt' }), '', [])).toEqual({ field: 'key', message: 'Enter your API key.' });
    expect(setupProblem(connection('openai', { model: 'gpt', keyMask: '...abcd' }), '', [])).toBeUndefined();
    expect(setupProblem(connection('openai', { model: 'gpt' }), 'k', [])).toBeUndefined();
    expect(setupProblem(connection('ollama', { model: 'small' }), '', [])?.message).toContain('Refresh models');
    expect(setupProblem(connection('ollama', { model: 'small' }), '', ['small'])).toBeUndefined();
  });

  it('only sends a refused connection to the API key field when the screen has one', () => {
    const refused = 'Ollama turned down the API key. Check it in Settings > Model connection.';
    for (const kind of ['ollama', 'lmstudio'] as const) {
      const problem = setupError(refused, kind);
      expect(problem.field).toBe('model');
      expect(problem.message).not.toMatch(/API key/);
      expect(problem.message).toContain(kind === 'ollama' ? 'Ollama refused access' : 'LM Studio refused access');
    }
    expect(setupError('OpenAI turned down the API key.', 'openai')).toEqual({ field: 'key',
      message: 'The provider rejected access. Check your API key and whether it can use this model.' });
  });

  it('marks the onboarding field invalid, links the message and moves focus there', () => {
    const onboarding = source('onboarding.tsx');
    expect(onboarding).toContain("{ 'aria-invalid': true as const, 'aria-describedby': 'onboard-error' }");
    expect(onboarding).toContain('<p id="onboard-error"');
    expect(onboarding).toContain('noValidate');
    expect(onboarding).toContain('problemAt(problem.message, problem.field)');
    expect(onboarding).toMatch(/input\?\.focus\(\);\s*\}, \[target\]\);/);
    expect(onboarding).toContain('type="submit" data-test disabled={unavailable}');
    expect(onboarding).toContain('type="button" className="primary" data-start disabled={unavailable}');
  });

  it('keeps project Save available and sends a blank name back to its field', () => {
    const project = { id: 'p1', name: ' ', color: 'tide', instructions: '', files: [], created: 1, updated: 1 } as unknown as Parameters<typeof ProjectPage>[0]['project'];
    const html = renderToStaticMarkup(<ProjectPage project={project} chats={[]} update={noop} openChat={noop} openFile={noop} deleteProject={noop}/>);
    expect(html).toContain('<button class="primary">Save</button>');
    expect(html).not.toContain('aria-invalid');
    const projects = source('projects.tsx');
    expect(projects).toMatch(/setNameError\(uiText\(projectNameError\)\);\n\s*nameField\.current\?\.focus\(\);/);
    expect(projects).toContain("aria-describedby={nameError ? 'project-name-error' : undefined}");
    expect(projectNameError).toBe('Enter a project name to save.');
  });

  it('marks a rejected share code invalid and returns focus to it', () => {
    const library = source('library.tsx');
    expect(library).toContain('setCodeInvalid(true); codeField.current?.focus();');
    expect(library).toContain("aria-describedby={codeInvalid && error ? 'library-error' : undefined}");
    expect(library).toContain('<ErrorNote id="library-error"');
  });
});

describe('shortcuts sheet', () => {
  function press(keys: string) {
    const parts = keys.split('+');
    const last = parts[parts.length - 1];
    const key = last === 'Esc' ? 'Escape' : last === 'Del' ? 'Delete' : last === 'Up arrow' ? 'ArrowUp' : last === 'Space' ? ' ' : last.toLowerCase();
    return shortcut({ key, ctrlKey: parts.includes('Ctrl'), shiftKey: parts.includes('Shift'), altKey: false, metaKey: false, isComposing: false });
  }

  it('lists a row for every shortcut the app handles', () => {
    const listed = new Set(shortcutRows.map(([keys]) => press(keys)).filter((id): id is Shortcut => Boolean(id)));
    // Enter queues a message and Shift+Tab changes the mode only in the message box, which decides that itself.
    expect([...listed].sort()).toEqual(Object.keys(shortcuts).filter(action => !['queue', 'send-now', 'plan-act'].includes(action)).sort());
  });

  it('only lists keys that do something', () => {
    const composerKeys = ['Enter', 'Ctrl+Enter', 'Shift+Tab'];
    for (const [keys, label] of shortcutRows) {
      if (composerKeys.includes(keys)) continue;
      expect(press(keys), keys + ' ' + label).toBeDefined();
    }
  });

  it('renders each row in the sheet', () => {
    const html = renderToStaticMarkup(<ShortcutsSheet close={noop}/>);
    for (const { keys, label } of Object.values(shortcuts)) {
      expect(html).toContain('<dt>' + label + '</dt><dd>' + keys.map(name => '<kbd>' + name + '</kbd>').join('') + '</dd>');
    }
  });
});
