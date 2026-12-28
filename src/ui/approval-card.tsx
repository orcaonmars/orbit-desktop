import { useLayoutEffect, type ReactNode } from 'react';
import type { Message, ToolStep, WorkspaceChange } from '../shared';
import { RiskList } from './agent-panels';
import { ApprovalActions } from './approval-actions';
import { ChangePreview } from './diff';
import { message as uiText, type English } from './locale';
import * as en from './locales/en';
import { rich } from './text';
import { siteName } from './work-activity';

const count = (many: English, one: English, number: number) => number === 1 ? uiText(one) : uiText(many, number);

function navigationQuestion(params: ToolStep['params']) {
  switch (params.action) {
    case 'scroll_down': return uiText(en.ask_scroll_down);
    case 'scroll_up': return uiText(en.ask_scroll_up);
    case 'back': return uiText(en.ask_go_back);
    case 'switch_tab': return uiText(en.ask_switch_tab, params.tab);
    case 'close': return uiText(en.ask_close_tab);
    case 'wait': return uiText(en.ask_wait_page);
  }
}

/** The request as a question a person can answer with yes or no. */
export function approvalQuestion({ name, params, changes }: Pick<ToolStep, 'name' | 'params' | 'changes'>): string {
  if (changes) {
    if (name === 'restore') return count(en.ask_restore_files, en.ask_restore_file, changes.length);
    return changes.every(change => change.after === null) ? count(en.ask_delete_files, en.ask_delete_file, changes.length)
      : changes.every(change => change.before === null) ? count(en.ask_create_files, en.ask_create_file, changes.length)
        : count(en.ask_edit_files, en.ask_edit_file, changes.length);
  }
  const site = String(params.site ?? uiText(en.approval_open_page));
  switch (name) {
    case 'run_command': return uiText(en.ask_run_command);
    case 'delegate': return uiText(en.ask_delegate, params.agent);
    case 'browse_page': return uiText(en.ask_open_site, siteName(params.url));
    case 'browser_action': return navigationQuestion(params) ?? (params.action === 'screenshot' ? uiText(en.share_a_screenshot_of, site)
      : uiText(params.action === 'type' ? en.ask_type_on : params.action === 'select' ? en.ask_choose_on : en.ask_click_on, site));
    case 'drive_app': return uiText(params.preview !== 'no' ? en.ask_drive_preview : en.ask_drive);
    case 'read_file': return uiText(en.ask_read_file);
    case 'search_files': return uiText(en.ask_search_files);
    case 'list_files': return uiText(en.ask_list_folder);
    default: return name.startsWith('mcp__') ? uiText(en.ask_use_tool, params.tool, params.server) : uiText(en.flow_copy_17);
  }
}

/** What the model wrote just before it asked. It is the model's own claim, so it stays short and plain. */
export function approvalReason(messages: readonly Message[], step: Pick<ToolStep, 'callId'>) {
  const asked = step.callId && [...messages].reverse().find(message => message.role === 'assistant' && message.toolCalls?.some(call => call.id === step.callId));
  const text = asked ? asked.text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text.length > 200 ? text.slice(0, 199).trimEnd() + '…' : text;
}

const answers = (step: ToolStep): [English, English] => step.name === 'run_command' ? [en.approval_run_once, en.approval_dont_run]
  : step.name === 'write_file' || step.name === 'edit_file' ? [en.approval_edit_once, en.approval_dont_edit] : [en.approval_allow_once, en.approval_dont_allow];

export default function ApprovalCard({ step, folder, messages, review, changes, diffOpen, toggleDiff, shown, allowInProject, ...actions }: {
  step: ToolStep; folder?: string; messages: readonly Message[];
  review?: { label?: string; choices: ReactNode }; changes?: WorkspaceChange[];
  diffOpen: boolean; toggleDiff: () => void; allowInProject: () => void;
  /** The card loads a moment after the chat, which can only then bring it into view. */
  shown?: (id: string) => void;
} & Pick<Parameters<typeof ApprovalActions>[0], 'feedback' | 'setFeedback' | 'confirming' | 'setConfirming' | 'decide' | 'draft' | 'escape'>) {
  const { name, params } = step, reason = approvalReason(messages, step);
  const [yes, no] = answers(step);
  useLayoutEffect(() => shown?.(step.id), []);
  const well = (text: ReactNode, under?: ReactNode) => <div className="approval-object"><pre className="scroll">{text}</pre>{under && <p>{under}</p>}</div>;
  return <section className="approval review-card" aria-labelledby="review-operation-title">
    <p className="approval-asker" role="status">{uiText(en.orbit)}<span className="visually-hidden">{uiText(en.flow_copy_17)}</span></p>
    <h2 id="review-operation-title">{approvalQuestion(step)}</h2>
    {changes ? <>
      {changes.length > 1 && well(changes.slice(0, 5).map(change => change.path).join('\n'), changes.length > 5 && uiText(en.approval_more, changes.length - 5))}
      {review?.choices}
      {changes.length ? <ChangePreview changes={changes}/> : <p role="status">{uiText(en.choose_at_least_one_change_or_reject_the_proposal)}</p>}
      <button type="button" className="secondary diff-button" onClick={toggleDiff}>{diffOpen ? uiText(en.close_review_panel) : uiText(en.open_review_panel)}</button>
    </> : name === 'run_command' ? well(params.command, (folder ?? '') + (step.shell ? ' · ' + uiText(en.approval_runs_in_sandbox) + ' · ' + uiText(step.network ? en.approval_network_on : en.approval_network_off) : '')
      + (step.openAdapter ? '. ' + uiText(en.approval_network_open, step.openAdapter) : ''))
      : name === 'delegate' ? well(params.task, params.provider + ' · ' + params.model)
        : name === 'browse_page' ? well(params.url, uiText(en.approval_private_page, siteName(params.url)))
          : name === 'browser_action' && navigationQuestion(params) ? well(params.site, params.action === 'wait' ? params.text : undefined)
          : name === 'browser_action' ? well(<>{params.label}{(params.action === 'type' || params.action === 'select') && '\n' + params.text}</>,
            <>{uiText(en.approval_site_submission, String(params.site ?? uiText(en.approval_open_page)))}{params.submit === 'yes' && ' ' + uiText(en.then_presses_enter)}</>)
            : name === 'drive_app' ? well(params.goal, <>{uiText(en.the_window_directly_behind_orbit_orbit_minimizes_while_drive)} {uiText(params.preview !== 'no' ? en.plans_one_step_without_touching_the_app : en.safe_steps_run_risky_steps_wait_for_f8)}</>)
              : name.startsWith('mcp__') ? well(params.arguments, params.server + ' · ' + params.tool)
                : well(params.path ?? '.', params.pattern ? String(params.pattern) : uiText(en.read_only))}
    {reason && <p className="approval-why">{uiText(en.approval_why, reason)}</p>}
    <RiskList risks={step.risks}/>
    <ApprovalActions {...actions} approvalLabel={review?.label ?? uiText(yes)} rejectLabel={uiText(no)}
      standing={step.standing ? { label: rich(en.approval_allow_project, <code>{params.command}</code>), allow: allowInProject } : undefined} noSelection={changes?.length === 0}
      requiresConfirmation={Boolean(step.risks?.length)} risks={step.risks} command={params.command ?? params.arguments}/>
  </section>;
}
