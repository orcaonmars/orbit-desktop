import { leadActive, type LeadDecision, type LeadPhase, type LeadRunView, type LeadStatus, type LeadTaskState } from '../../fleet-lead';
import { isLocalProvider, presets } from '../../shared';
import { phoneText } from './privacy';
import { ProtocolError } from './protocol';

export type LeadPhoneAction = 'approve' | 'decline' | 'stop' | 'continue';

/** What a phone may ask of the lead. There is no start, no apply and no Full autonomy switch here, by design. */
export interface LeadBridge {
  status(): LeadStatus;
  approve(revision: string): Promise<void>;
  decline(revision: string, note?: string): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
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
  parallel: number;
  turns: number;
  minutes: number;
  full: boolean;
  tasks: { number: number; name: string; scope: string; after: number[]; state: LeadTaskState; attempt: number }[];
  /** Present only while this exact plan can be approved from the phone. */
  revision?: string;
  /** The plan waits for review, but part of it was hidden or shortened here, so only the PC can approve it. */
  reviewOnPc?: true;
  branch?: string;
  problem?: string;
  log: { seq: number; at: number; by: LeadDecision['by']; kind: LeadDecision['kind']; task?: number; detail?: string }[];
}

const phoneLogLimit = 40;

/** Explanations can quote a Git or file error. A place on the PC's disk is not the phone's business. */
function withoutPaths(value: string) {
  return /(?:^|[\s'"(])(?:[a-z]:[\\/]|\\\\|\/(?!\s|$))/i.test(value) ? 'See the PC for details.' : value;
}

export function leadPhoneView(run: LeadRunView, folder: string): LeadPhoneView {
  let whole = true;
  const show = (value: string, limit: number) => {
    const text = phoneText(value).replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').slice(0, limit);
    if (text !== value) whole = false;
    return text;
  };
  const view: LeadPhoneView = {
    run: run.id, phase: run.phase, goal: show(run.goal, 1000), folder, commit: run.commit.slice(0, 12), provider: presets[run.provider].label, model: show(run.model, 256),
    ...(isLocalProvider(run.provider) ? {} : { capUsd: run.capMicros / 1_000_000, spentUsd: run.spentMicros / 1_000_000 }),
    parallel: run.parallel, turns: run.turns, minutes: run.minutes, full: run.full,
    tasks: run.tasks.map(task => ({ number: task.number, name: show(task.name, 200), scope: show(task.scope, 300), after: [...task.after], state: task.state, attempt: task.attempt })),
    log: [],
  };
  // Decided before the log and problem text: only what the approval covers has to be complete.
  const complete = whole;
  if (run.phase === 'plan-review' && run.revision) {
    if (complete) view.revision = run.revision; else view.reviewOnPc = true;
  }
  if (run.branch) view.branch = run.branch;
  if (run.problem) view.problem = show(withoutPaths(run.problem), 300);
  view.log = run.log.slice(-phoneLogLimit).map(({ detail, ...entry }) => ({ ...entry, ...(detail ? { detail: show(withoutPaths(detail), 200) } : {}) }));
  return view;
}

/** Act on exactly the run, and for a decision exactly the plan, that the phone showed. */
export async function actOnLead(lead: LeadBridge, folder: string, input: { run: string; action: LeadPhoneAction; revision?: string; note?: string }) {
  const { run } = lead.status();
  if (!run || run.id !== input.run) throw new ProtocolError('not-found', 'This run is no longer on the PC.');
  try {
    if (input.action === 'stop') {
      if (!leadActive(run.phase)) throw new ProtocolError('denied', 'This run has already ended.');
      return await lead.stop();
    }
    if (input.action === 'continue') return await lead.resume();
    const view = leadPhoneView(run, folder);
    if (view.reviewOnPc) throw new ProtocolError('denied', 'Review this plan on the PC to see it in full.');
    if (!view.revision || view.revision !== input.revision) throw new ProtocolError('denied', 'The plan changed. Review the new plan first.');
    return await (input.action === 'approve' ? lead.approve(view.revision) : lead.decline(view.revision, input.note));
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    // The lead's own refusals are plain sentences. File and Git errors carry codes or paths, so they stay on the PC.
    throw new ProtocolError('denied', error instanceof Error && !('code' in error) ? phoneText(withoutPaths(error.message)).slice(0, 200) : 'Check this run on the PC.');
  }
}
