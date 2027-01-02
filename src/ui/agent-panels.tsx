import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { Todo } from '../todos';
import { todoProgress } from '../todos';
import { Icon, RenderMessage } from './visuals';

/** Reasons come from Pagoda's own list. The catalog translates those it knows and leaves the rest as they are. */
const riskText = (risk: string) => uiText(risk as Parameters<typeof uiText>[0]);

/** What makes a risk matter most, in three words. Pagoda's reasons are fixed texts, so their wording decides. */
export function riskEffect(risks: readonly string[]) {
  if (risks.some(risk => /^(?:Deletes|Throws away|Force-pushes|Moves the project)/.test(risk))) return en.risk_gone;
  return risks.some(risk => /^(?:Publishes|Uses the network|Sends)/.test(risk)) ? en.risk_leaves : en.risky;
}

export function RiskList({ risks }: { risks?: readonly string[] }) {
  if (!risks?.length) return null;
  return <div className="risk-box" role="note" aria-label={uiText(en.why_this_command_is_risky)}>
    <p className="risk-heading"><Icon name="warning" size={16}/><strong>{uiText(riskEffect(risks))}</strong> {uiText(en.orbit_asks_twice_before_it_runs_this_command)}</p>
    <ul>{risks.map(risk => <li key={risk}>{riskText(risk)}</li>)}</ul>
  </div>;
}

const stateLabel = { pending: en.l10n_not_started, active: en.l10n_in_progress, done: en.flow_copy_19 } as const;

const roomy = () => typeof matchMedia !== 'function' || !matchMedia('(max-height: 620px)').matches;

/** Where the work is: the plan the owner accepted, or the agent's own checklist. It folds away once every item is done, so a finished task gives the room back to the reply. */
export function TodoPanel({ todos, planned = false }: { todos?: readonly Todo[]; planned?: boolean }) {
  const complete = Boolean(todos?.length) && todos!.every(todo => todo.state === 'done');
  const [expanded, setExpanded] = useState(() => !complete && roomy());
  const completeNow = useRef(complete);
  completeNow.current = complete;
  useEffect(() => { setExpanded(!complete && roomy()); }, [complete]);
  useEffect(() => {
    const query = matchMedia('(max-height: 620px)');
    const fit = () => setExpanded(!query.matches && !completeNow.current);
    query.addEventListener('change', fit);
    return () => query.removeEventListener('change', fit);
  }, []);
  if (!todos?.length) return null;
  const progress = todoProgress(todos);
  const now = todos.findIndex(todo => todo.state === 'active') + 1 || progress.done;
  const percent = Math.round((progress.done / progress.total) * 100);
  return <section className="todo-panel" aria-label={uiText(planned ? en.plan : en.task_checklist)}>
    <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>
        <span className="todo-heading">{uiText(planned ? en.plan : en.checklist)}</span>
        <span className="todo-count">· {uiText(en.flow_copy_28, now, progress.total)}</span>
        {progress.active && <span className="todo-current" title={progress.active}>{progress.active}</span>}
        <span className="todo-meter" role="progressbar" aria-label={uiText(en.checklist_progress)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
          aria-valuetext={uiText(en.of_done, progress.done, progress.total)}>
          <span style={{ width: percent + '%' }}/>
        </span>
      </summary>
      <ol className="todo-list">
        {todos.map((todo, index) => <li key={index + todo.text} className={'todo-item ' + todo.state}>
          <span className="todo-box" aria-hidden="true">{todo.state === 'done' ? <Icon name="check" size={12}/> : null}</span>
          <span className="todo-text">{todo.text}</span>
          <span className="visually-hidden">{uiText(stateLabel[todo.state])}</span>
        </li>)}
      </ol>
    </details>
  </section>;
}

/** Where a summary takes over from the messages before it. `originals` is left out when there is nothing before it to show. */
export function SummaryNotice({ text, originals }: { text: string; originals?: { shown: boolean; toggle: () => void } }) {
  return <section className="summary-notice" aria-label={uiText(en.context_summarized)}>
    <div className="summary-line">
      <span className="summary-title">{uiText(en.context_summarized)}</span>
      {originals && <button type="button" className="fleet-toggle" aria-expanded={originals.shown} onClick={originals.toggle}>{uiText(originals.shown ? en.context_hide_originals : en.context_show_originals)}</button>}
    </div>
    <details><summary>{uiText(en.context_read_summary)}</summary>
      <p className="muted">{uiText(en.orbit_now_sends_these_notes_to_the_model_in)}</p>
      <div className="summary-text markdown"><RenderMessage text={text}/></div>
    </details>
  </section>;
}
