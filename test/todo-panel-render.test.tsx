import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Todo } from '../src/todos';
import { TodoPanel } from '../src/ui/agent-panels';

const todo = (text: string, state: Todo['state']): Todo => ({ text, state });

describe('TodoPanel', () => {
  it('opens while work remains', () => {
    const html = renderToStaticMarkup(<TodoPanel todos={[todo('Read the code', 'done'), todo('Add tests', 'active')]}/>);
    expect(html).toContain('<details open=""');
    expect(html).toContain('· 2 of 2</span>');
  });
  it('folds away once every item is done, keeping the count in view', () => {
    const html = renderToStaticMarkup(<TodoPanel todos={[todo('Read the code', 'done'), todo('Add tests', 'done')]}/>);
    expect(html).not.toContain('<details open');
    expect(html).toContain('· 2 of 2</span>');
  });
  it('is called the plan when the owner accepted one', () => {
    expect(renderToStaticMarkup(<TodoPanel planned todos={[todo('Read the code', 'pending')]}/>)).toContain('>Plan</span><span class="todo-count">· 0 of 1</span>');
  });
  it('shows nothing without a checklist', () => {
    expect(renderToStaticMarkup(<TodoPanel todos={[]}/>)).toBe('');
  });
});
