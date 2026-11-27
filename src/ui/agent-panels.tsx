import type { Todo } from '../todos';
import { todoProgress } from '../todos';
import { Icon, RenderMessage } from './visuals';

export function RiskList({ risks }: { risks?: readonly string[] }) {
  if (!risks?.length) return null;
  return <div className="risk-box" role="note" aria-label="Why this command is risky">
    <p className="risk-heading"><span className="risk-label">Risky</span>Orbit asks twice before it runs this command.</p>
    <ul>{risks.map(risk => <li key={risk}>{risk}</li>)}</ul>
  </div>;
}

const stateLabel: Record<Todo['state'], string> = { pending: 'Not started', active: 'In progress', done: 'Done' };

export function TodoPanel({ todos }: { todos?: readonly Todo[] }) {
  if (!todos?.length) return null;
  const progress = todoProgress(todos);
  const percent = Math.round((progress.done / progress.total) * 100);
  return <section className="todo-panel" aria-label="Task checklist">
    <details open>
      <summary>
        <span className="todo-heading">Checklist</span>
        <span className="todo-count">{progress.done} of {progress.total} done</span>
        {progress.active && <span className="todo-current" title={progress.active}>{progress.active}</span>}
        <span className="todo-meter" role="progressbar" aria-label="Checklist progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: percent + '%' }}/>
        </span>
      </summary>
      <ol className="todo-list">
        {todos.map((todo, index) => <li key={index + todo.text} className={'todo-item ' + todo.state}>
          <span className="todo-box" aria-hidden="true">{todo.state === 'done' ? <Icon name="check" size={12}/> : null}</span>
          <span className="todo-text">{todo.text}</span>
          <span className="visually-hidden">{stateLabel[todo.state]}</span>
        </li>)}
      </ol>
    </details>
  </section>;
}

export function SummaryNotice({ text, replaced }: { text: string; replaced?: number }) {
  return <details className="summary-notice">
    <summary>
      <span className="summary-rule" aria-hidden="true"/>
      <span className="summary-title">Earlier work summarized{replaced ? ', ' + replaced + ' messages' : ''}</span>
      <span className="summary-rule" aria-hidden="true"/>
    </summary>
    <p className="muted">Orbit now sends these notes to the model in place of the older messages. The full history stays here.</p>
    <div className="summary-text markdown"><RenderMessage text={text}/></div>
  </details>;
}
