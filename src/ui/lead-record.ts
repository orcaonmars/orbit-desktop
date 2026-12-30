import * as en from './locales/en';
import { leadCostOpen, leadLimits, leadPaid, type LeadActor, type LeadCost, type LeadModel, type LeadRunView } from '../fleet-lead';
import { shareText } from '../private-text';
import { isLocalProvider, presets } from '../shared';
import { checkStates, costKinds, decisions, effortNames, outcomes, phaseText, roles, spent, taskStates, usd } from './lead-labels';
import { message as uiText } from './locale';

// A saved file can reach someone else, so it says who acted instead of "You".
const actors = { owner: en.fleet_lead_record_owner, phone: en.fleet_lead_record_phone, lead: en.fleet_lead_record_lead, orbit: en.fleet_lead_by_orbit } as const satisfies Record<LeadActor, string>;

/** Shown as code, whatever backticks it holds. */
function fenced(value: string) {
  const fence = '`'.repeat(Math.max(0, ...(value.match(/`+/g) ?? []).map(run => run.length)) + 1);
  return fence === '`' ? '`' + value + '`' : `${fence} ${value} ${fence}`;
}

/** Makes one run's text safe to share, without the project's place on this PC. */
function writer(folder: string) {
  const share = (text: string) => shareText(text, folder).replace(/\s+/g, ' ').trim();
  /** Text from the owner, a model or a tool: on one line, and shown as text wherever Markdown is read. A web address becomes code, because an escaped one still turns into a link. */
  const plain = (text: string) => share(text).split(/((?:https?:\/\/|ftp:\/\/|www\.)[^\s|`]+)/i)
    .map((part, index) => index % 2 ? fenced(part) : part.replace(/[\\`*_[\]<>|#~&!]/g, '\\$&')).join('');
  const model = ({ provider, model: name, effort }: LeadModel) => presets[provider].label + ' · ' + plain(name) + (effort ? ' (' + uiText(effortNames[effort]) + ')' : '');
  return { plain, model, code: (text: string) => fenced(share(text)) };
}

const time = (at: number) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');
const row = (cells: string[]) => '| ' + cells.join(' | ') + ' |';
const table = (head: string[], rows: string[][]) => [row(head), row(head.map(() => '---')), ...rows.map(row)];

/** What the replies called their own model. Never filled in from the model that was asked for. */
export const servedNames = ({ served }: Pick<LeadCost, 'served'>) =>
  served?.length ? served.map(name => name || uiText(en.fleet_lead_not_reported)).join(', ') : uiText(en.fleet_lead_not_reported);

/**
 * A run as one Markdown file: the goal, who decided what, which models worked where, the checks and the cost. The project's
 * place on this PC, command output and changed files are left out. What isn't known is named as such, never shown as zero.
 */
export function runRecord(run: LeadRunView): string {
  const { plain, model, code } = writer(run.folder);
  const who = (entry?: { by: LeadActor; at: number }) => entry && uiText(actors[entry.by]) + ', ' + time(entry.at) + ' UTC';
  const logged = (kind: LeadRunView['log'][number]['kind']) => run.log.filter(entry => entry.kind === kind).at(-1);
  const cut = (run.log[0]?.seq ?? 1) > 1;
  const nobody = uiText(en.fleet_lead_record_nobody), unrecorded = uiText(en.fleet_lead_record_unrecorded);
  const paid = leadPaid(run), programs = run.tasks.some(task => task.agent);
  const planned = run.phase === 'planning' || run.phase === 'plan-review';
  // Only the plan under review now counts: an earlier approval belonged to another plan.
  const approval = who(run.approval) ?? (planned ? nobody : who(logged('plan-approved')) ?? (cut || logged('worker-started') ? unrecorded : nobody));
  const applied = who(logged('applied')) ?? (run.phase === 'applied' ? unrecorded : nobody);
  const facts: [string, string][] = [
    [uiText(en.goal), plain(run.goal)],
    [uiText(en.fleet_lead_record_state), uiText(phaseText(run)) + (run.problem ? ' ' + plain(run.problem) : '')],
    [uiText(en.fleet_lead_record_started_by), uiText(en.fleet_lead_record_owner) + ', ' + time(run.createdAt) + ' UTC'],
    [uiText(en.fleet_lead_record_approved_by), approval],
    [uiText(en.fleet_lead_record_applied_by), applied],
    ...(run.undone ? [[uiText(en.fleet_lead_record_undone_by), (who(logged('undone')) ?? unrecorded) + ' ' + code(run.undone)] as [string, string]] : []),
    [uiText(en.fleet_autonomy_title), uiText(run.full ? en.fleet_lead_record_on : en.fleet_lead_record_off)],
    [uiText(en.fleet_lead_record_from), code(run.commit)],
    ...(run.candidate ? [[uiText(en.fleet_lead_record_result), (run.branch ? code(run.branch) + ' ' : '') + code(run.candidate)] as [string, string]] : []),
    [uiText(en.fleet_lead_record_where), uiText(en.fleet_lead_record_where_pc)],
    [uiText(en.fleet_lead_record_limits), uiText(en.fleet_lead_limits, run.parallel, run.turns, run.minutes)],
  ];
  const lines = ['# ' + uiText(en.fleet_lead_record_title), '', ...facts.map(([name, value]) => `- **${name}:** ${value}`), ''];

  if (run.tasks.length) lines.push('## ' + uiText(en.tasks), '', ...table(['#', uiText(en.name), uiText(en.fleet_lead_record_scope), uiText(en.fleet_lead_record_state), uiText(programs ? en.fleet_lead_program_worker : en.model)],
    run.tasks.map(task => [String(task.number), plain(task.name) + ' (' + uiText(roles[task.role]) + ')', code(task.scope), uiText(taskStates[task.state]), task.agent ? plain(task.agent.name) : model(run.models[task.model])])), '');

  const workers = run.tasks.flatMap(task => (task.attempts ?? []).map(item => `- ${time(item.at)} ${uiText(en.task_724742, task.number)}, ${uiText(en.fleet_lead_attempt, item.attempt)}`
    + `${item.fix ? ', ' + uiText(en.fleet_lead_attempt_fix, item.fix) : ''}: **${uiText(outcomes[item.outcome])}** · ${item.agent ? plain(item.agent.name) : model(run.models[item.model])} · ${code(item.base.slice(0, 12))}`
    + (item.commit ? ' → ' + code(item.commit.slice(0, 12)) : '') + (item.reason ? ': ' + plain(item.reason) : '')));
  lines.push('## ' + uiText(en.fleet_lead_record_workers), '');
  if (!workers.length) lines.push(uiText(en.fleet_lead_record_no_workers), '');
  else {
    lines.push(uiText(en.fleet_lead_record_workers_help), '');
    // A full list may have lost older workers. Nothing says whether it did.
    for (const task of run.tasks) if ((task.attempts?.length ?? 0) >= leadLimits.attempts) lines.push(uiText(en.fleet_lead_record_workers_cut, task.number, leadLimits.attempts), '');
    lines.push(...workers, '');
  }

  lines.push('## ' + uiText(en.fleet_lead_costs), '');
  if (programs) lines.push(uiText(en.fleet_lead_program_cost), '');
  if (paid) lines.push(uiText(en.fleet_lead_record_total, spent(run.spentMicros), usd(run.capMicros)), '');
  if (run.unknownMicros) lines.push(uiText(en.fleet_lead_costs_unknown, spent(run.unknownMicros)), '');
  if (leadCostOpen(run)) lines.push(uiText(en.fleet_lead_cost_open) + '.', '');
  if (run.heldMicros) lines.push(uiText(en.fleet_lead_costs_held, usd(run.heldMicros)), '');
  if (!run.costs) lines.push(uiText(en.fleet_lead_record_no_costs), '');
  else if (!run.costs.length) lines.push(uiText(en.fleet_lead_record_none_yet), '');
  else lines.push(...table(([en.fleet_lead_costs_for, en.model, en.fleet_lead_costs_served, en.fleet_lead_costs_count, en.fleet_lead_costs_reported, en.l10n_unknown, en.fleet_lead_record_payer] as const).map(name => uiText(name)),
    run.costs.map(item => {
      const local = isLocalProvider(item.provider);
      return [uiText(costKinds[item.kind]), model(item), plain(servedNames(item)), String(item.count),
        local && !item.unknown ? uiText(en.fleet_lead_cost_free) : item.count === item.unknown && !item.micros ? uiText(en.fleet_lead_not_reported) : 'US$' + spent(item.micros),
        item.unknownMicros ? uiText(en.fleet_lead_costs_up_to, item.unknown, spent(item.unknownMicros)) : String(item.unknown || '–'),
        local ? '–' : uiText(en.fleet_lead_record_payer_key, presets[item.provider].label)];
    })), '');

  lines.push('## ' + uiText(en.fleet_lead_record_checks), '');
  if (!run.check) lines.push(uiText(en.fleet_lead_record_no_checks), '');
  else lines.push(uiText(en.fleet_lead_record_checked, run.check.commit.slice(0, 12), time(run.check.at) + ' UTC'), '',
    ...run.check.steps.map(step => `- ${code(step.command)}: ${uiText(checkStates[step.state])}${step.exitCode === undefined ? '' : ' (' + uiText(en.fleet_lead_check_exit, step.exitCode) + ')'}`),
    ...(run.check.problem ? ['', plain(run.check.problem)] : []), '');

  lines.push('## ' + uiText(en.fleet_lead_record_timeline), '');
  if (cut) lines.push(uiText(en.fleet_lead_record_earlier, leadLimits.log), '');
  for (const entry of run.log) lines.push(`- ${time(entry.at)} **${uiText(actors[entry.by])}** ${uiText(decisions[entry.kind])}${entry.task ? ' · ' + uiText(en.task_724742, entry.task) : ''}`
    + (entry.detail ? ': ' + plain(entry.detail) : '') + (entry.leaves ? ' (' + uiText(en.fleet_lead_log_leaves) + ')' : ''));
  return [...lines, '', '---', '', uiText(en.fleet_lead_record_footer), ''].join('\n');
}
