import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import type { FleetSnapshot, FleetTask } from '../src/fleet-types';
import type { ToolStep } from '../src/shared';
import { Fleet, fleetAnnouncement, fleetPromptTarget, fleetTaskStatus } from '../src/ui/fleet';
import { ChangePreview } from '../src/ui/diff';
import Settings from '../src/ui/settings';
import { WorkActivity } from '../src/ui/work-activity';

// Fleet loads its data in effects, which never run in a server render, so each useState call in
// Fleet gets a starting value by its position. The order is read from the source itself.
const seeds = vi.hoisted(() => ({ values: new Map<number, unknown>(), next: 0 }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  const useState = (initial: unknown) => {
    const index = seeds.next++;
    return actual.useState(seeds.values.has(index) ? seeds.values.get(index) : initial);
  };
  return { ...actual, default: { ...actual, useState }, useState };
});

const source = (name: string) => readFileSync(resolve(__dirname, '..', 'src', 'ui', name), 'utf8').replace(/\r\n/g, '\n');
const fleetSource = source('fleet.tsx');
const stateOrder = [...fleetSource.slice(fleetSource.indexOf('export function Fleet(')).matchAll(/const \[(\w+), \w+\] = useState/g)]
  .map(match => match[1]);
const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

function renderFleet(state: Record<string, unknown>) {
  seeds.values.clear();
  seeds.next = 0;
  for (const [name, value] of Object.entries(state)) seeds.values.set(stateOrder.indexOf(name), value);
  try { return renderToStaticMarkup(<Fleet close={noop} openSettings={noop}/>); }
  finally { seeds.values.clear(); seeds.next = 0; }
}

afterEach(() => { seeds.values.clear(); seeds.next = 0; });

const task = (id: string, status: FleetTask['status'], extra: Partial<FleetTask> = {}): FleetTask => ({
  id, title: 'Task ' + id, goal: 'Do the thing', provider: 'any', model: 'model-x', autonomy: 'review', maxTurns: 40,
  status, health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0,
  pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});

const snapshot = (extra: Partial<FleetSnapshot> = {}): FleetSnapshot => ({
  now: 0, concurrency: 2, keys: [], tasks: [],
  totals: { keys: 1, ready: 1, cooling: 0, requests: 0, tokens: 0, rateLimits: 0, running: 0, queued: 0 }, ...extra,
});

const turn = (index: number) => ({ index, at: 1, keyLabel: 'Key 1', nudge: '', status: 'done' as const, text: 'Turn text', tokens: 1 });

describe('fleet task list', () => {
  it('reads the state order from the source', () => {
    expect(stateOrder).toContain('announcement');
    expect(stateOrder.indexOf('snapshot')).toBeGreaterThanOrEqual(0);
  });

  it('is a list with one item per task, named by its title and status', () => {
    const html = renderFleet({ snapshot: snapshot({ tasks: [task('a', 'running'), task('b', 'done')] }) });
    expect(count(html, 'role="list" aria-labelledby="fleet-group-')).toBe(2);
    expect(count(html, 'role="listitem"')).toBe(2);
    expect(html).toContain('aria-labelledby="fleet-task-a-title fleet-task-a-status"');
    expect(html).toContain('<span role="heading" aria-level="4" id="fleet-task-a-title" tabindex="-1"><button type="button" class="fleet-open" aria-expanded="false"><strong>Task a</strong></button></span>');
    expect(html).toContain('<span class="visually-hidden" id="fleet-task-b-status">' + fleetTaskStatus(task('b', 'done')) + '</span>');
  });

  it('has one polite live region for the screen, not one per task', () => {
    const html = renderFleet({ snapshot: snapshot({ tasks: [task('a', 'running'), task('b', 'queued'), task('c', 'paused')] }),
      announcement: 'Task a: Finished.' });
    expect(count(html, 'aria-live="polite"')).toBe(1);
    expect(html).toContain('<p class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">Task a: Finished.</p>');
    const list = html.slice(html.indexOf('role="list"'));
    expect(list).not.toContain('aria-live');
    expect(list).not.toContain('role="status"');
  });

  it('names each task action with the task', () => {
    const html = renderFleet({ snapshot: snapshot({ tasks: [task('a', 'running'), task('b', 'paused')] }) });
    expect(html).toContain('aria-label="Pause Task a">Pause</button>');
    expect(html).toContain('aria-keyshortcuts="Control+X"><span>Stop</span><span class="visually-hidden"> Task a</span><kbd aria-hidden="true">Ctrl+X</kbd></button>');
    expect(html).toContain('aria-label="Resume Task b">Resume</button>');
    expect(html).toContain('<span>Remove</span><span class="visually-hidden"> Task b</span><kbd aria-hidden="true">Ctrl+X twice</kbd></button>');
  });

  it('lets a long open log be skipped to the next task', () => {
    const html = renderFleet({ snapshot: snapshot({ tasks: [task('a', 'running', { turns: [turn(1), turn(2)] }), task('b', 'queued')] }), open: 'a' });
    expect(html).toContain('aria-expanded="true" aria-controls="fleet-task-a-details"');
    expect(html).toContain('<ol class="fleet-turns" id="fleet-task-a-turns" aria-label="Turns for Task a">');
    expect(count(html, '>Skip to next task</button>')).toBe(1);
    expect(fleetSource).toContain("return next ? `fleet-task-${next.id}-title` : 'fleet-tasks-end';");
    expect(html).toContain('id="fleet-tasks-end"');
  });
});

describe('fleet prompts', () => {
  it('names the approval prompt and lets it take focus', () => {
    const waiting = task('a', 'needs-attention', { approval: { id: 'p1', summary: 'Run a command', kind: 'run_command', detail: 'npm test', params: {} } as FleetTask['approval'] });
    const html = renderFleet({ snapshot: snapshot({ tasks: [waiting] }) });
    expect(html).toContain('<div class="fleet-approval approval" role="group" id="fleet-approval-a" tabindex="-1" aria-label="Approval for Task a">');
    expect(fleetPromptTarget(waiting)).toBe('fleet-approval-a');
    expect(fleetTaskStatus(waiting)).toBe('Waiting for your approval');
  });

  it('sends focus to the answer box of a question', () => {
    const asking = task('a', 'needs-attention', { question: 'Which folder?' });
    const html = renderFleet({ snapshot: snapshot({ tasks: [asking] }) });
    expect(html).toContain('<label>Which folder?<textarea id="fleet-question-a"');
    expect(fleetPromptTarget(asking)).toBe('fleet-question-a');
    expect(fleetPromptTarget(task('b', 'running'))).toBeUndefined();
    expect(fleetTaskStatus(asking)).toBe('Has a question for you');
  });

  it('moves focus only when a new prompt appears and nobody is typing', () => {
    expect(fleetSource).toContain("['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)");
    expect(fleetSource).toContain('if (target && !typing) document.getElementById(target)?.focus();');
  });
});

describe('fleet announcements', () => {
  it('says nothing on the first snapshot or when nothing changed', () => {
    const tasks = [task('a', 'running')];
    expect(fleetAnnouncement(undefined, tasks)).toBe('');
    expect(fleetAnnouncement(new Map([['a', fleetTaskStatus(tasks[0])]]), tasks)).toBe('');
  });

  it('announces each changed task once, in one message', () => {
    const before = new Map([['a', fleetTaskStatus(task('a', 'running'))], ['b', fleetTaskStatus(task('b', 'running'))]]);
    const after = [task('a', 'done'), task('b', 'running'), task('c', 'queued'),
      task('b2', 'running', { question: 'Which?' })];
    const message = fleetAnnouncement(before, after);
    expect(message).toBe(`Task a: ${fleetTaskStatus(after[0])}.`);
    expect(fleetAnnouncement(new Map([['b2', fleetTaskStatus(task('b2', 'running'))]]), after)).toBe('Task b2: Has a question for you.');
  });
});

describe('work activity steps', () => {
  it('uses native disclosures and says each step status in text', () => {
    const steps: ToolStep[] = [
      { id: '1', name: 'read_file', params: { path: 'a.md' }, status: 'running' },
      { id: '2', name: 'read_file', params: { path: 'b.md' }, status: 'approved' },
      { id: '3', name: 'read_file', params: { path: 'c.md' }, status: 'failed' },
    ];
    const html = renderToStaticMarkup(<WorkActivity steps={steps}/>);
    expect(count(html, '<details><summary>')).toBe(4);
    for (const label of ['Running', 'Completed', 'Failed']) expect(html).toContain('<span class="work-step-state">' + label + '</span>');
  });
});

describe('diff view', () => {
  it('makes file paths headings and gives changed lines a spoken label', () => {
    const html = renderToStaticMarkup(<ChangePreview changes={[{ path: 'edit.txt', before: 'a\nb', after: 'a\nc' }]}/>);
    expect(html).toContain('<strong role="heading" aria-level="3">edit.txt</strong>');
    expect(html).toContain('aria-label="added line"');
    expect(html).toContain('aria-label="removed line"');
  });
});

describe('settings groups', () => {
  it('names each settings card and its related fields as groups', () => {
    const html = renderToStaticMarkup(<Settings data={defaultData()} voiceMissing={false} update={noop} close={noop} runSetup={noop}
      unarchive={noop} deleteChat={noop}/>);
    for (const id of ['settings-general', 'settings-connection', 'settings-approvals', 'settings-continuity', 'settings-appearance']) {
      expect(html).toContain('role="group" aria-labelledby="' + id + '"');
      expect(html).toContain('<h2 id="' + id + '">');
    }
    expect(html).toContain('class="quick-settings" role="group" aria-label="Quick ask"');
    expect(html).toContain('class="form-grid" role="group" aria-label="Connection details"');
  });
});

describe('model menu', () => {
  it('reports which model is chosen', () => {
    const menu = source('model-menu.tsx');
    // A star sits beside each model, so the rows are a plain group. A radio group may hold only radio buttons.
    expect(menu).toContain('role="group" aria-label={uiText(en.models_of, item.name)}');
    expect(menu).toContain('role="radio"');
    expect(menu).toContain('aria-checked={chosen}');
  });
});
