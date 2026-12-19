import * as en from './locales/en';
import { message as uiText } from './locale';
import type { ToolStep } from '../shared';
import { StepStatus } from './utility-panels';
import { ChangePreview } from './diff';
import { subagentErrorMessage } from '../friendly-error';

export function activitySummary(steps: readonly ToolStep[]) {
  const completed = steps.filter(step => step.status === 'approved').length;
  const awaiting = steps.filter(step => step.status === 'pending').length;
  const running = steps.filter(step => step.status === 'running').length;
  const problems = steps.filter(step => ['failed', 'rejected', 'blocked', 'interrupted'].includes(step.status)).length;
  return { total: steps.length, completed, awaiting, running, problems };
}

const short = (value: unknown, max = 60) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? text.slice(0, max - 1) + '…' : text; };

/** The site of a web address, for step titles and approval cards. */
export function siteName(value: unknown) {
  try { return new URL(String(value)).host || 'a web page'; } catch { return 'a web page'; }
}

/** The words inside a control line such as [3] button "Search", for titles. */
function controlName(line: unknown) {
  const match = /"([^"]*)"/.exec(String(line ?? ''));
  return match ? '“' + short(match[1], 40) + '”' : 'a control';
}

export function browserStepTitle(params: Record<string, string | number>) {
  switch (params.action) {
    case 'screenshot': return 'Tab screenshot · ' + short(params.site);
    case 'click': return 'Clicked ' + controlName(params.label);
    case 'type': return 'Typed in ' + controlName(params.label);
    case 'select': return 'Chose “' + short(String(params.text ?? ''), 40) + '” in ' + controlName(params.label);
    case 'wait': return params.text ? 'Waited for “' + short(String(params.text), 40) + '”' : 'Waited for the page';
    case 'scroll_down': return 'Scrolled down';
    case 'scroll_up': return 'Scrolled up';
    case 'back': return 'Went back a page';
    case 'switch_tab': return 'Switched to tab ' + params.tab;
    default: return 'Closed a tab';
  }
}

/** A plain name for a step, naming the file, search or command it touched. */
export function stepTitle(step: Pick<ToolStep, 'name' | 'params'>): string {
  const { name, params } = step;
  const path = params.path ? short(params.path) : '';
  switch (name) {
    case 'delegate': return 'Ask ' + String(params.agent);
    case 'use_skill': return 'Read the ' + String(params.name) + ' skill';
    case 'browse_page': return 'Opened ' + siteName(params.url) + (params.new_tab === 'yes' ? ' in a new tab' : '');
    case 'browser_action': return browserStepTitle(params);
    case 'drive_app': return (params.preview !== 'no' ? 'Previewed with Drive: “' : 'Drove the app behind Orbit: “') + short(String(params.goal ?? ''), 40) + '”';
    case 'read_file': return path ? 'Read ' + path : 'Read a file';
    case 'list_files': return path && path !== '.' ? 'Listed ' + path : 'Listed the folder';
    case 'search_files': return (params.pattern ? 'Searched for “' + short(params.pattern, 40) + '”' : 'Searched the files') + (path && path !== '.' ? ' in ' + path : '');
    case 'write_file': return path ? 'Wrote ' + path : 'Wrote a file';
    case 'edit_file': return path ? 'Edited ' + path : 'Edited a file';
    case 'run_command': return params.command ? 'Ran ' + short(params.command) : 'Ran a command';
    case 'update_todos': return 'Updated the checklist';
    case 'ask_user': return 'Asked you a question';
    case 'finish': return 'Marked the task done';
    case 'restore': return 'Restored files';
    default: return name.startsWith('mcp__') ? String(params.server) + ' · ' + String(params.tool) : name.replaceAll('_', ' ');
  }
}

const stepLabels: Record<ToolStep['status'], string> = {
  pending: 'Waiting for your approval', running: 'Running', approved: 'Completed',
  rejected: 'Rejected', failed: 'Failed', interrupted: 'Interrupted', blocked: 'Blocked',
};

export function WorkActivity({ steps }: { steps: readonly ToolStep[] }) {
  const summary = activitySummary(steps);
  return <section className="work-activity" aria-label={uiText(en.work_activity)}>
    <details>
      <summary>
        <span className="work-activity-heading">{uiText(en.work_activity)}</span>
        <span className="work-activity-count">{uiText(en.completed, summary.completed, summary.total)}</span>
        {summary.awaiting > 0 && <span className="work-activity-alert">{uiText(en.awaiting_approval, summary.awaiting)}</span>}
        {summary.running > 0 && <span className="work-activity-alert">{uiText(en.running_84978d, summary.running)}</span>}
        {summary.problems > 0 && <span className="work-activity-alert">{uiText(en.needs_attention, summary.problems)}</span>}
      </summary>
      {steps.length ? <ol className="work-step-list">
        {steps.map((step, index) => <li key={step.id} className="work-step">
          <details>
            <summary>
              <span className="work-step-number">{index + 1}</span>
              <StepStatus state={step.status}/>
              <span className="work-step-title">{stepTitle(step)}</span>
              <span className="work-step-state">{stepLabels[step.status]}</span>
            </summary>
            <div className="work-step-detail">
              {step.name === 'delegate' && <p>{step.params.task}</p>}
              {step.params.path && <p>{uiText(en.file)}<code>{String(step.params.path)}</code></p>}
              {step.params.command && <p>{uiText(en.command)}<code>{String(step.params.command)}</code></p>}
              {step.changes?.length ? <ChangePreview changes={step.changes}/> : null}
              {step.name === 'delegate' && step.status === 'failed' && step.output ? <SubagentFailure name={String(step.params.agent)} error={step.output}/>
                : step.output && <pre className="scroll">{step.output}</pre>}
              {step.status === 'pending' && <p>{uiText(en.review_the_exact_action_below_before_granting_approval)}</p>}
            </div>
          </details>
        </li>)}
      </ol> : <p className="work-empty-activity">{uiText(en.no_computer_actions_yet_plans_and_reviewable_steps_appear)}</p>}
    </details>
  </section>;
}

/** A sub-agent that could not finish, in plain words, with the raw text kept in the tooltip. */
export function SubagentFailure({ name, error }: { name: string; error: string }) {
  const { message, detail } = subagentErrorMessage(name, error);
  return <p className="error" role="alert" title={detail && detail !== message ? detail : undefined}>{message}</p>;
}
