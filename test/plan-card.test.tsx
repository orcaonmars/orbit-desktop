import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { applyPlan, madeTitle, planChoice } from '../src/main/task-policy';
import { agentInstructions } from '../src/main/tools';
import { acceptedPlan, acceptPlan, planGoal, planLength, planTodos, readPlan } from '../src/plan';
import { accessOf } from '../src/access';
import { validTodos } from '../src/todos';
import type { Message, Thread } from '../src/shared';
import PlanCard from '../src/ui/plan-card';
import { createRandom } from './helpers/random';

const plan = ['## Plan: Add a tide check', '', 'The guide has no tide section.', '', '1. Read `docs/guide.md`.', '2. Write the check in `src/tide.ts`. (after 1)', '   - Use `npm test` to try it.', '', '   ```sh', '1. not a step', '   ```',
  '3. **Test** it (after 1 and 2)', '', 'Nothing else changes.'].join('\n');
const asked = (text: string): Message => ({ id: 'q', role: 'user', text, status: 'done' });

describe('reading a plan', () => {
  it('takes the steps apart, with what each one waits for', () => {
    const view = readPlan(plan)!;
    expect(view.intro).toBe('## Plan: Add a tide check\n\nThe guide has no tide section.');
    expect(view.outro).toBe('Nothing else changes.');
    expect(view.steps.map(({ text, after }) => ({ text, after }))).toEqual([
      { text: 'Read `docs/guide.md`.', after: [] },
      { text: 'Write the check in `src/tide.ts`.', after: [1] },
      { text: '**Test** it', after: [1, 2] },
    ]);
    expect(view.steps[1].detail).toBe('- Use `npm test` to try it.\n\n```sh\n1. not a step\n```');
  });
  it('leaves a wait for a later step in the words', () => {
    const [step] = readPlan('1. Start (after 2)\n2. End')!.steps;
    expect(step).toMatchObject({ text: 'Start (after 2)', after: [] });
  });
  it('takes the longest list, and nothing when there is none', () => {
    const view = readPlan('1. Known\n\nThe plan:\n\n1. One\n2. Two')!;
    expect(view.steps.map(step => step.text)).toEqual(['One', 'Two']);
    expect(view.intro).toContain('1. Known');
    for (const text of ['', 'No steps.', '```\n1. code\n```', '2. Two']) expect(readPlan(text)).toBeUndefined();
  });
  it('loses no line of any text', () => {
    const random = createRandom(12);
    const pieces = ['1. One', '2. Two `a/b.ts`', '3. Three (after 1)', '1) Other', '', '   detail', '```', '## Heading', 'Words', '\t- tab', '10. Ten'];
    for (let round = 0; round < 3000; round++) {
      const lines = Array.from({ length: random.int(14) }, () => pieces[random.int(pieces.length)]), view = readPlan(lines.join('\n'));
      if (!view) continue;
      const shown = [view.intro, ...view.steps.flatMap(step => [step.text, step.detail]), view.outro].join('\n');
      for (const line of lines) for (const word of line.match(/[A-Za-z]{3,}/g) ?? []) if (word !== 'after') expect(shown).toContain(word);
      const count = (text: string) => (text.match(/Words|detail|tab|Heading/g) ?? []).length;
      expect(count(shown)).toBe(count(lines.join('\n')));
    }
  });
});

describe('the goal', () => {
  it('is the plan’s own heading, or what the owner asked', () => {
    const thread = { title: 'Old', messages: [asked('Add a tide\ncheck')] };
    expect(planGoal(thread, plan)).toBe('Add a tide check');
    expect(planGoal(thread, '# Plan\n\n1. One')).toBe('Add a tide');
    expect(planGoal({ title: 'Old', messages: [] }, '1. One')).toBe('Old');
    expect(planGoal({ title: 'x', messages: [asked('word '.repeat(40))] }, '1. One').length).toBeLessThanOrEqual(80);
  });
  it('names the chat only while the owner has not', () => {
    const first = 'Add a tide check to the guide and then run all of the tests';
    expect(madeTitle({ title: first.slice(0, 54), messages: [asked(first)] })).toBe(true);
    expect(madeTitle({ title: 'New task', messages: [] })).toBe(true);
    expect(madeTitle({ title: 'My guide', messages: [asked(first)] })).toBe(false);
  });
});

describe('the answer', () => {
  it('takes only the two ways to run and a text that is still a plan', () => {
    expect(planChoice(undefined)).toEqual({});
    expect(planChoice({ access: 'ask' })).toEqual({ access: 'ask' });
    expect(planChoice({ access: 'edit', text: ' 1. One \n' })).toEqual({ access: 'edit', text: '1. One' });
    for (const bad of [null, 'edit', { access: 'full' }, { access: 'edit', more: 1 }, { text: 'none' }, { text: 3 }, { text: '1. ' + 'x'.repeat(planLength) }]) expect(() => planChoice(bad)).toThrow();
  });
  it('moves this task to Act with the chosen access, and the text as the owner left it', () => {
    const task = (): Thread => ({ id: 't', title: 'Add a tide', mode: 'plan', updated: 0, messages: [asked('Add a tide\ncheck')], options: { policy: { run_command: 'deny' } }, todos: [{ text: 'Old', state: 'done' }] });
    const edited = task(), asWritten = task(), named = { ...task(), title: 'My guide' };
    expect(applyPlan(edited, plan, { access: 'edit', text: '1. Only read' })).toBe(acceptPlan('1. Only read', true));
    expect(edited).toMatchObject({ mode: 'act', plan: '1. Only read', title: 'Add a tide', options: { policy: { run_command: 'deny' } } });
    expect(accessOf(edited.options, false)).toBe('edit');
    expect(edited.todos).toBeUndefined();
    expect(applyPlan(asWritten, plan)).toBe(acceptPlan(plan));
    expect(asWritten).toMatchObject({ title: 'Add a tide check', plan, todos: ['Read docs/guide.md.', 'Write the check in src/tide.ts.', 'Test it'].map(text => ({ text, state: 'pending' })), options: { policy: { run_command: 'deny' } } });
    applyPlan(named, plan, { access: 'ask' });
    expect(named.title).toBe('My guide');
    expect(accessOf(named.options, false)).toBe('ask');
  });
  it('turns long plans into a list that can be saved', () => {
    const todos = planTodos(Array.from({ length: 40 }, (_, index) => index + 1 + '. ' + 'word '.repeat(90)).join('\n'))!;
    expect(todos).toHaveLength(30);
    expect(validTodos(todos)).toBe(true);
  });
  it('is read back from the message that starts the work', () => {
    expect(acceptedPlan(acceptPlan('1. One'))).toEqual({ text: '1. One', edited: false });
    expect(acceptedPlan(acceptPlan('1. One', true))).toEqual({ text: '1. One', edited: true });
    expect(acceptedPlan('1. One')).toBeUndefined();
  });
  it('comes after a plan that names its goal, files and order', () => {
    const text = agentInstructions('plan', '', 4);
    for (const part of ['names the goal', 'in backticks', '(after 2)']) expect(text).toContain(part);
  });
});

describe('the card', () => {
  const render = (more: Partial<Parameters<typeof PlanCard>[0]> = {}) => renderToStaticMarkup(<PlanCard id="r" goal="Add a tide check" plan={plan} apart escape busy={false} run={vi.fn()} talk={vi.fn()} {...more}/>);
  it('shows the goal, every step and the three answers', () => {
    const html = render();
    expect(html).toContain('<h2 id="review-plan-title" title="Add a tide check">Add a tide check</h2>');
    expect(html.match(/<li value=/g)).toHaveLength(3);
    expect(html).toContain('<p class="plan-step-after">after 1</p>');
    expect([...html.matchAll(/<span>([^<]*)<\/span><kbd aria-hidden="true">(\d)/g)].map(match => match[2] + ' ' + match[1])).toEqual(['1 Run plan', '2 Run, asking before edits', '3 Keep planning']);
    expect(html).toContain('aria-label="Comment on step 2"');
    expect(html).toContain('Risky steps will still ask.');
  });
  it('doesn’t repeat steps that the reply above still shows', () => {
    const html = render({ apart: false });
    expect(html).not.toContain('<ol');
    expect(html).toContain('Run plan');
  });
});
