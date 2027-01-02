import { leadActive, leadEstimate, leadCostOpen, leadPaid, leadPassedOn, leadSpentUp, type LeadCapped, type LeadCheckView, type LeadRaise, type LeadDecision, type LeadPhase, type LeadRunView, type LeadApplyReview, type LeadStatus, type LeadTaskState, type LeadUnfinished } from '../../fleet-lead';
import { presets, type WorkspaceChange } from '../../shared';
import { phoneText } from './privacy';
import { ProtocolError } from './protocol';
import type { LeadStarter } from './lead-start';

export type LeadPhoneAction = 'approve' | 'decline' | 'stop' | 'continue' | 'assign' | 'raise' | 'apply' | 'send-back' | 'steer' | 'retry' | 'update';

/** What a phone may ask of the lead. There is no Full autonomy switch here, by design. */
export interface LeadBridge extends Partial<Pick<LeadStarter, 'closing' | 'startShared' | 'looks'>> {
  status(): LeadStatus;
  approve(revision: string): Promise<void>;
  decline(revision: string, note?: string): Promise<void>;
  /** Choose a task's model from this run's list, or null to leave a task that asks for a stronger one as failed. */
  assign(revision: string | undefined, task: number, model: number | null): Promise<void>;
  /** Let a capped task continue with exactly the amounts that were shown. */
  raiseCap(task: number, raise: LeadRaise): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  /** Guide unfinished work, all of it or one task. */
  steer?(note: string, task?: number): Promise<void>;
  /** Go on with the unfinished tasks of a run that ended. */
  retry?(note?: string): Promise<void>;
  /** Redo the files the owner's branch changed too. Works only under the same setting as the next four. */
  update?(): Promise<void>;
  /** The next four work only while the owner's setting lets a phone approve finished work. */
  review(): Promise<LeadApplyReview | 'applied'>;
  /** `allowed` is asked again right before the branch changes. */
  apply(review: string, allowed: () => boolean): Promise<boolean>;
  sendBack(task: number, note: string, output: boolean): Promise<void>;
  comment(file: string, line: number | undefined, note: string): Promise<void>;
}

/** Everything an approval covers, in one reply. `review` is present only when nothing in it was hidden, shortened or untested against the owner's checks. */
export interface LeadPhoneReview {
  run: string;
  review?: string;
  expires: number;
  branch: string;
  from: string;
  to: string;
  moved: boolean;
  tested: LeadApplyReview['tested'];
  files: { path: string; patch?: string }[];
  /** Files in this change that the owner's checks rely on, up to 50. Present only when there are some. An older phone ignores it. */
  touched?: string[];
  /** Part of the change can't be shown here, so only the PC can approve it. */
  applyOnPc?: true;
}

const patchLimit = 60_000, reviewLimit = 600_000, fileLimit = 200;
// Characters that can make a line look like something else.
const misleading = /[^\P{Cc}\n\r\t]|\p{Bidi_Control}/u;

/** A file name that looks the same wherever it is shown. */
export const phoneName = (value: string) => phoneText(value).replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ');

/** Changed files as a phone can show them. `whole` is false when anything was hidden, shortened or left out. */
export function phoneFiles(list: { path: string; change?: WorkspaceChange }[], patch: (change: WorkspaceChange) => string | undefined) {
  let size = 0, whole = list.length <= fileLimit;
  const files = list.slice(0, fileLimit).map(({ path, change }): { path: string; patch?: string } => {
    const text = change && patch(change);
    const shown = phoneName(path).slice(0, 300);
    // A change without a hunk, such as a new empty file, has nothing to read here.
    if (shown === path && text?.includes('\n@@ ') && text.length <= patchLimit && size + text.length <= reviewLimit && phoneText(text) === text && !misleading.test(text)) {
      size += text.length;
      return { path, patch: text };
    }
    whole = false;
    return { path: shown };
  });
  return { files, whole };
}

export function leadPhoneReview(run: string, review: LeadApplyReview, patch: (change: WorkspaceChange) => string | undefined): LeadPhoneReview {
  // The phone has no words for a task that another one overtook or for problems in the whole result, so those decisions stay on the PC.
  const { files, whole: shown } = phoneFiles(review.files, patch);
  const whole = shown && review.open.every(item => item.outdatedBy === undefined) && review.whole?.state !== 'problems';
  return { run, ...(whole && review.tested !== 'needed' ? { review: review.id } : {}), expires: review.expires, branch: phoneText(review.branch).slice(0, 200), from: review.from.slice(0, 12), to: review.to.slice(0, 12),
    moved: review.moved, tested: review.tested, files, ...(review.touched.length ? { touched: review.touched.slice(0, 50).map(path => phoneName(path).slice(0, 300)) } : {}), ...(whole ? {} : { applyOnPc: true as const }) };
}

/** One run as a phone sees it. The project's path, keys and results stay on the PC. */
export interface LeadPhoneView {
  run: string;
  phase: LeadPhase;
  goal: string;
  /** The shared folder's label, never its path. */
  folder: string;
  commit: string;
  provider: string;
  model: string;
  /** Absent when the model runs on the PC and costs nothing. */
  capUsd?: number;
  spentUsd?: number;
  /** The part of `spentUsd` that is held because its real cost is unknown. Present only when there is some. An older phone ignores it. */
  unknownUsd?: number;
  parallel: number;
  turns: number;
  minutes: number;
  full: boolean;
  /** The models this run may use for workers. Present only for a phone that can show each task's choice. */
  models?: { provider: string; model: string; effort?: string; free?: true }[];
  tasks: { number: number; name: string; scope: string; after: number[]; state: LeadTaskState; attempt: number;
    role?: string; model?: number; why?: string; race?: number; switching?: number; raise?: number; capped?: LeadCapped;
    /** A rough range for this worker. Absent when the price is unknown. */
    estimateUsd?: [low: number, high: number] }[];
  /** Present only while this exact plan can be approved from the phone. */
  revision?: string;
  /** The plan waits for review, but part of it was hidden or shortened here, so only the PC can approve it. */
  reviewOnPc?: true;
  branch?: string;
  /** The owner's guidance so far, oldest first. Without `task` it is for all unfinished tasks. An older phone ignores it. */
  notes?: { text: string; task?: number }[];
  /** What a model saw in the screenshot this goal came with. It is part of what the plan was made from. */
  shot?: string;
  /** The run ended with unfinished tasks, and `retry` goes on with them. */
  canRetry?: true;
  /** Files the owner's branch changed too, so the result can't be applied until `update` redid them. Only for a phone that may review. */
  clash?: string[];
  /** This phone may review, approve and send back the finished work. */
  canReview?: true;
  /** Paid work that was not finished when Pagoda closed, as the PC names it before Continue. `spentUsd` is what the task's workers had already
   * reported, `unknown` that some of its cost, or all, never arrived, and `idle` that it was between replies. An older phone ignores it. */
  unfinished?: { kind: LeadUnfinished['kind']; task?: number; provider: string; model: string; effort?: string; spentUsd?: number; unknown?: true; idle?: true }[];
  /** The owner's last build and test run on the PC. */
  check?: LeadCheckView['state'];
  problem?: string;
  /** The owner undid the applied work on the PC. `phase` stays `applied`. An older phone ignores it. */
  undone?: true;
  log: { seq: number; at: number; by: LeadDecision['by']; kind: LeadDecision['kind']; task?: number; detail?: string }[];
}

const phoneLogLimit = 40;

/** Explanations can quote a Git or file error. A place on the PC's disk is not the phone's business. */
function withoutPaths(value: string) {
  return /(?:^|[\s'"(])(?:[a-z]:[\\/]|\\\\|\/(?!\s|$))/i.test(value) ? 'See the PC for details.' : value;
}

/** What a phone that doesn't know `unfinished` reads instead: which tasks were already paid for, and how much. */
function paidAgain(run: LeadRunView) {
  const list = run.phase === 'interrupted' ? run.unfinished?.filter(item => item.paid) ?? [] : [];
  if (!list.length) return;
  const micros = list.reduce((sum, item) => sum + item.paid!.micros, 0), unknown = list.some(item => item.paid!.unknown);
  return 'Continue this run on the PC. It costs more, because paid work was cut short in task ' + list.map(item => item.task).join(', ')
    + '. Already spent there: ' + [micros && 'US$' + leadSpentUp(micros), unknown && 'an unknown amount'].filter(Boolean).join(' and ') + '.';
}

/** `picks` says the phone shows each task's model. Without it, a plan that uses other models than the lead's can only be approved on the PC. */
export function leadPhoneView(run: LeadRunView, folder: string, picks = false, review = false): LeadPhoneView {
  let whole = picks || run.tasks.every(task => {
    const use = run.models[task.model];
    return use.provider === run.provider && use.model === run.model && use.effort === run.effort;
  });
  const show = (value: string, limit: number) => {
    const text = phoneText(value).replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').slice(0, limit);
    if (text !== value) whole = false;
    return text;
  };
  const view: LeadPhoneView = {
    run: run.id, phase: run.phase, goal: show(run.goal, 1000), folder, commit: run.commit.slice(0, 12), provider: presets[run.provider].label, model: show(run.model, 256),
    ...(!leadPaid(run) ? {} : { capUsd: run.capMicros / 1_000_000, spentUsd: run.spentMicros / 1_000_000, ...(run.unknownMicros || leadCostOpen(run) ? { unknownUsd: (run.unknownMicros ?? 0) / 1_000_000 } : {}) }),
    parallel: run.parallel, turns: run.turns, minutes: run.minutes, full: run.full,
    ...(picks ? { models: run.models.map(item => ({ provider: presets[item.provider].label, model: show(item.model, 256), ...(item.effort ? { effort: item.effort } : {}),
      ...(leadEstimate(item, 1)?.[1] === 0 && !leadPassedOn(run, item) ? { free: true as const } : {}) })) } : {}),
    tasks: run.tasks.map(task => {
      const estimate = leadPassedOn(run, run.models[task.model]) ? undefined : leadEstimate(run.models[task.model], run.turns);
      return { number: task.number, name: show(task.name, 200), scope: show(task.scope, 300), after: [...task.after], state: task.state, attempt: task.attempt,
        ...(picks ? { role: task.role, model: task.model, ...(task.race ? { race: task.race, why: 'Several models do this task. One version is kept.' } : task.why ? { why: show(task.why, 160) } : {}), ...(task.switching === undefined ? {} : { switching: task.switching }),
          ...(task.raise === undefined ? {} : { raise: task.raise }), ...(task.capped ? { capped: { spentMicros: task.capped.spentMicros, capMicros: task.capped.capMicros, ...(task.capped.raise ? { raise: task.capped.raise } : {}) } } : {}), ...(estimate ? { estimateUsd: [estimate[0] / 1_000_000, estimate[1] / 1_000_000] as [number, number] } : {}) } : {}) };
    }),
    // Part of what the plan was made from, so an approval covers it.
    ...(run.shot ? { shot: show(run.shot, 1500) } : {}),
    ...(run.notes ? { notes: run.notes.map(({ text, task }) => ({ text: show(text, 500), ...(task ? { task } : {}) })) } : {}),
    log: [],
  };
  // Decided before the log and problem text: only what the approval covers has to be complete.
  const complete = whole;
  if (run.phase === 'plan-review' && run.revision) {
    if (complete) view.revision = run.revision; else view.reviewOnPc = true;
  }
  if (run.branch) view.branch = run.branch;
  if (review && run.phase === 'ready') view.canReview = true;
  if (review && run.phase === 'ready' && run.clash) view.clash = run.clash.map(path => show(path, 300));
  if (run.canRetry) view.canRetry = true;
  if (run.phase === 'ready' && run.check) view.check = run.check.state;
  if (run.undone) view.undone = true;
  if (run.unfinished) view.unfinished = run.unfinished.map(({ kind, task, provider, model, effort, paid, idle }) => ({ kind, ...(task ? { task } : {}), provider: presets[provider].label, model: show(model, 256), ...(effort ? { effort } : {}),
    ...(paid?.micros ? { spentUsd: paid.micros / 1_000_000 } : {}), ...(paid?.unknown ? { unknown: true as const } : {}), ...(idle ? { idle: true as const } : {}) }));
  // Phone apps that only read an amount would show the total as if it were complete, so say it in words too.
  const problem = [paidAgain(run), run.problem && withoutPaths(run.problem), leadCostOpen(run) && 'Part of the cost is unknown. The Fleet lead tab on the PC shows for which model.'].filter(Boolean).join(' ');
  if (problem) view.problem = show(problem, 300);
  view.log = run.log.slice(-phoneLogLimit).map(({ detail, leaves, ...entry }) => {
    const text = [detail && withoutPaths(detail).replace(/\.$/, leaves ? '' : '.'), leaves && 'This task no longer stays on the PC.'].filter(Boolean).join('. ');
    return { ...entry, ...(text ? { detail: show(text, 200) } : {}) };
  });
  return view;
}

export const reviewOff = 'Turn on approving from the phone in Pagoda on the PC first.';

/** Act on exactly the run, and for a decision exactly the plan, that the phone showed. */
export async function actOnLead(lead: LeadBridge, folder: string, input: { run: string; action: LeadPhoneAction; revision?: string; note?: string; picks?: true; task?: number; model?: number | null; raise?: LeadRaise;
  review?: string; file?: string; line?: number; output?: true }, allowed: () => boolean = () => false) {
  const { run } = lead.status();
  if (!run || run.id !== input.run) throw new ProtocolError('not-found', 'This run is no longer on the PC.');
  try {
    if (input.action === 'stop') {
      if (!leadActive(run.phase)) throw new ProtocolError('denied', 'This run has already ended.');
      return await lead.stop();
    }
    if (input.action === 'apply' || input.action === 'send-back' || input.action === 'update') {
      if (!allowed()) throw new ProtocolError('denied', reviewOff);
      if (input.action === 'update') {
        if (!lead.update) throw new ProtocolError('unsupported', 'Update Pagoda on the PC to redo these files.');
        return await lead.update();
      }
      if (input.action === 'send-back') return await (input.file === undefined ? lead.sendBack(input.task!, input.note!, input.output === true) : lead.comment(input.file, input.line, input.note!));
      if (!await lead.apply(input.review!, allowed)) throw new ProtocolError('denied', reviewOff);
      return;
    }
    if (input.action === 'steer' || input.action === 'retry') {
      if (!lead.steer || !lead.retry) throw new ProtocolError('unsupported', 'Update Pagoda on the PC to guide this run.');
      return await (input.action === 'steer' ? lead.steer(input.note!, input.task) : lead.retry(input.note));
    }
    if (input.action === 'continue') return await lead.resume();
    if (input.action === 'raise') return await lead.raiseCap(input.task!, input.raise!);
    const view = leadPhoneView(run, folder, input.picks || input.action === 'assign');
    if (input.action === 'assign' && run.phase !== 'plan-review') return await lead.assign(undefined, input.task!, input.model!);
    if (view.reviewOnPc) throw new ProtocolError('denied', 'Review this plan on the PC to see it in full.');
    if (!view.revision || view.revision !== input.revision) throw new ProtocolError('denied', 'The plan changed. Review the new plan first.');
    if (input.action === 'assign') return await lead.assign(view.revision, input.task!, input.model!);
    return await (input.action === 'approve' ? lead.approve(view.revision) : lead.decline(view.revision, input.note));
  } catch (error) {
    throw leadRefusal(error, 'Check this run on the PC.');
  }
}

/** The lead's own refusals are plain sentences. File and Git errors carry codes or paths, so they stay on the PC. */
export function leadRefusal(error: unknown, fallback: string) {
  return error instanceof ProtocolError ? error
    : new ProtocolError('denied', error instanceof Error && !('code' in error) ? phoneText(withoutPaths(error.message)).slice(0, 200) : fallback);
}
