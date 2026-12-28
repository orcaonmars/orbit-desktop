import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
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

export const short = (value: unknown, max = 60) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? text.slice(0, max - 1) + '…' : text; };

/** The site of a web address, for step titles and approval cards. */
export function siteName(value: unknown) {
  try { return new URL(String(value)).host || uiText(en.activity_unnamed_page); } catch { return uiText(en.activity_unnamed_page); }
}

/** The words inside a control line such as [3] button "Search", for titles. */
export function controlName(line: unknown) {
  const match = /"([^"]*)"/.exec(String(line ?? ''));
  return match ? '“' + short(match[1], 40) + '”' : uiText(en.activity_unnamed_control);
}

type Titled = Pick<ToolStep, 'name' | 'params'> & { status?: ToolStep['status'] };

/** Whether a step did what it names. One that waits, was declined or was cut short is named as a request. */
export const happened = ({ name, status }: Titled) => !status || status === 'approved' || status === 'failed' && name === 'run_command';

export function browserStepTitle(params: Record<string, string | number>, done = true) {
  switch (params.action) {
    case 'screenshot': return uiText(en.activity_tab_screenshot, short(params.site));
    case 'click': return uiText(done ? en.activity_clicked : en.activity_click, controlName(params.label));
    case 'type': return uiText(done ? en.activity_typed : en.activity_type, controlName(params.label));
    case 'select': return uiText(done ? en.activity_selected : en.activity_select, short(String(params.text ?? ''), 40), controlName(params.label));
    case 'wait': return params.text ? uiText(en.activity_waited_for, short(String(params.text), 40)) : uiText(en.activity_waited_for_page);
    case 'scroll_down': return uiText(en.activity_scrolled_down);
    case 'scroll_up': return uiText(en.activity_scrolled_up);
    case 'back': return uiText(en.activity_went_back);
    case 'switch_tab': return uiText(en.activity_switched_tab, params.tab);
    default: return uiText(en.activity_closed_tab);
  }
}

/** A plain name for a step, naming the file, search or command it touched. */
export function stepTitle(step: Titled): string {
  const { name, params } = step, done = happened(step);
  const path = params.path ? short(params.path) : '';
  switch (name) {
    case 'delegate': return uiText(en.activity_asked_agent, String(params.agent));
    case 'use_skill': return uiText(en.activity_read_skill, String(params.name));
    case 'render_visualization': return params.title ? uiText(en.activity_showed_visual, short(String(params.title), 60)) : uiText(en.activity_visual_failed);
    case 'browse_page': return uiText(!done ? en.activity_open_page : params.new_tab === 'yes' ? en.activity_opened_new_tab : en.activity_opened_page, siteName(params.url));
    case 'browser_action': return browserStepTitle(params, done);
    case 'drive_app': return uiText(!done ? en.activity_drive : params.preview !== 'no' ? en.activity_drive_previewed : en.activity_drive_ran, short(String(params.goal ?? ''), 40));
    case 'read_file': return path ? uiText(en.activity_read_path, path) : uiText(en.activity_read_file);
    case 'list_files': return path && path !== '.' ? uiText(en.activity_listed_path, path) : uiText(en.activity_listed_folder);
    case 'search_files': {
      const action = params.pattern ? uiText(en.activity_searched_for, short(params.pattern, 40)) : uiText(en.activity_searched_files);
      return path && path !== '.' ? uiText(en.activity_searched_path, action, path) : action;
    }
    case 'write_file': return path ? uiText(done ? en.activity_wrote_path : en.activity_write_path, path) : uiText(en.activity_wrote_file);
    case 'edit_file': return path ? uiText(done ? en.activity_edited_path : en.activity_edit_path, path) : uiText(en.activity_edited_file);
    case 'run_command': return params.command ? uiText(done ? en.activity_ran_command : en.activity_run_command, short(params.command)) : uiText(en.activity_ran_any_command);
    case 'update_todos': return uiText(en.activity_updated_checklist);
    case 'ask_user': return uiText(en.activity_asked_question);
    case 'finish': return uiText(en.activity_marked_done);
    case 'restore': return uiText(en.activity_restored_files);
    default: return name.startsWith('mcp__') ? String(params.server) + ' · ' + String(params.tool) : name.replaceAll('_', ' ');
  }
}

const stepLabels = {
  pending: en.flow_copy_17, running: en.running, approved: en.activity_completed,
  rejected: en.activity_rejected, failed: en.failed, interrupted: en.activity_interrupted, blocked: en.activity_blocked,
} as const satisfies Record<ToolStep['status'], string>;

export function WorkActivity({ steps }: { steps: readonly ToolStep[] }) {
  const summary = activitySummary(steps);
  return <section className="work-activity" aria-label={uiText(en.work_activity)}>
    <details>
      <summary>
        <span className="work-activity-heading">{uiText(en.work_activity)}</span>
        <span className="work-activity-count">{uiText(en.completed, summary.completed, summary.total)}</span>
        {summary.awaiting > 0 && <span className="work-activity-alert">{uiText(en.awaiting_approval, summary.awaiting)}</span>}
        {summary.running > 0 && <span className="work-activity-alert running">{uiText(en.running_84978d, summary.running)}</span>}
        {summary.problems > 0 && <span className="work-activity-alert">{uiText(en.activity_unfinished, summary.problems)}</span>}
      </summary>
      {steps.length ? <ol className="work-step-list">
        {steps.map((step, index) => <li key={step.id} className="work-step">
          <details>
            <summary>
              <span className="work-step-number">{index + 1}</span>
              <StepStatus state={step.status}/>
              <span className="work-step-title">{stepTitle(step)}</span>
              <span className="work-step-state">{uiText(stepLabels[step.status])}</span>
            </summary>
            <div className="work-step-detail">
              {step.name === 'delegate' && <p>{step.params.task}</p>}
              {step.params.path && <p>{rich(en.file, <code>{String(step.params.path)}</code>)}</p>}
              {step.params.command && <p>{rich(en.command, <code>{String(step.params.command)}</code>)}</p>}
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
