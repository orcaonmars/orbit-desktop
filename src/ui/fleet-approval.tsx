import { useState } from 'react';
import type { FleetApprovalFlag, FleetTask } from '../fleet-types';
import { ApprovalActions } from './approval-actions';
import { approvalQuestion } from './approval-card';
import { message as uiText, type English } from './locale';
import * as en from './locales/en';
import { Icon } from './visuals';

const flagText = {
  network: en.fleet_flag_network, automation: en.fleet_flag_automation, package: en.fleet_flag_package,
  build: en.fleet_flag_build, script: en.fleet_flag_script, server: en.fleet_flag_server,
} as const satisfies Record<FleetApprovalFlag, string>;
const count = (many: English, one: English, number: number) => number === 1 ? uiText(one) : uiText(many, number);

/** The same question the chat would ask. An agent's own words never become the question. */
export function fleetQuestion({ approval, readPage }: Pick<FleetTask, 'approval' | 'readPage'>): string {
  const { kind, params, ask, detail } = approval!;
  if (readPage) return uiText(en.ask_read_page);
  if (kind === 'write_file' || kind === 'edit_file') return uiText(en.ask_edit_file);
  if (kind !== 'agent') return approvalQuestion({ name: kind, params: kind === 'browse_page' ? { url: detail } : params });
  if (ask?.command !== undefined || ask?.kind === 'execute') return uiText(en.ask_run_command);
  const files = ask?.paths.length ?? 0;
  if (files && ask!.kind === 'edit') return count(en.ask_edit_files, en.ask_edit_file, files);
  if (files && ask!.kind === 'delete') return count(en.ask_delete_files, en.ask_delete_file, files);
  return uiText(ask?.kind === 'fetch' ? en.ask_use_network : en.ask_allow_step);
}
function answers({ approval, readPage }: Pick<FleetTask, 'approval' | 'readPage'>): [English, English] {
  const { kind, ask } = approval!;
  return readPage ? [en.read_and_share_once, en.decline_and_stop]
    : kind === 'run_command' || kind === 'agent' && (ask?.command !== undefined || ask?.kind === 'execute') ? [en.approval_run_once, en.approval_dont_run]
      : kind === 'write_file' || kind === 'edit_file' || kind === 'agent' && ask?.kind === 'edit' ? [en.approval_edit_once, en.approval_dont_edit]
        : [en.approval_allow_once, en.approval_dont_allow];
}

/** A worker's request. Its answers never cover a later one, so there is no answer for the whole project. */
export function FleetApprovalCard({ task, busy, decide }: { task: FleetTask; busy: boolean; decide: (approved: boolean, note?: string) => void }) {
  const [note, setNote] = useState<string>();
  const approval = task.approval!, [yes, no] = answers(task);
  return <div className="fleet-approval approval" role="group" id={`fleet-approval-${task.id}`} tabIndex={-1}
    aria-label={uiText(en.fleet_approval_for, task.title)}>
    <p className="approval-asker">{task.agent ? task.agent.name + ' · ' + task.title : task.title}</p>
    <h3 className="approval-question">{fleetQuestion(task)}</h3>
    <div className="approval-object"><pre className="scroll">{approval.detail}</pre></div>
    <p className="approval-why">{approval.summary}</p>
    {approval.flags?.length ? <div className="fleet-warning fleet-approval-flags" role="note">
      <p><Icon name="warning" size={16}/> {uiText(en.fleet_approval_flags)}</p>
      <ul>{approval.flags.map(flag => <li key={flag}>{uiText(flagText[flag])}</li>)}</ul>
    </div> : null}
    {approval.kind === 'agent' && <p className="fleet-note">{uiText(en.fleet_agent_after_yes)}</p>}
    <ApprovalActions feedback={note} setFeedback={setNote} confirming={false} setConfirming={() => {}} requiresConfirmation={false} scoped escape busy={busy} yesKeys="1 A"
      approvalLabel={uiText(yes)} rejectLabel={uiText(no)} noteLabel={task.readPage ? null : uiText(en.approval_worker_note)}
      decide={approved => decide(approved, approved ? undefined : note?.trim() || undefined)}/>
  </div>;
}
