import { randomUUID } from 'node:crypto';
import { sameLeadPlanDraft, validateLeadPlanDraft, type LeadPlanDraft } from './lead-plan-validation';
import { stageLeadPlanningBudget, type PausedLeadPlanning } from './lead-planning-stage';

type Original = Parameters<typeof stageLeadPlanningBudget>[0];
type SettledPlanning = Extract<PausedLeadPlanning['accounting'], { state: 'settled' }>;
type Observation = Readonly<{
  /** The host advances this when its planning context changes, even if text is restored later. */
  revision: number;
  terms: PausedLeadPlanning['terms'];
  ledger: Original['ledger'];
  draft: unknown;
  outline: Parameters<typeof validateLeadPlanDraft>[1];
  now: number;
}>;

type Presentation = Readonly<{
  displayId: string;
  draft: LeadPlanDraft;
  accounting: SettledPlanning;
  validUntil: number;
}>;

type Checked = Original & Readonly<{ draft: LeadPlanDraft; accounting: SettledPlanning }>;
type Watermark = {
  job: string;
  epoch: string;
  revision: number;
  now: number;
  binding?: Checked;
  invalidated: boolean;
};

/**
 * One main-owned slot per job/epoch. A display ID is never an approval.
 * Draft text is not scrubbed for secrets or paths; this is not a share or wire format.
 */
export function createLeadDraftReviewSlot() {
  let view: Presentation | undefined;
  let watermark: Watermark | undefined;

  function clear(): undefined { view = undefined; return undefined; }

  function advance(live: Observation) {
    const { job, epoch } = live.terms;
    const { revision, now } = live;
    if (!job || !epoch || !Number.isSafeInteger(revision) || revision < 1 ||
        !Number.isSafeInteger(now) || now < 0) return;
    if (!watermark) watermark = { job, epoch, revision, now, invalidated: false };
    if (watermark.job !== job || watermark.epoch !== epoch) return;

    // Only well-formed observations owned by this slot advance either floor.
    // Each floor advances independently even when the other value is stale.
    const stale = now < watermark.now || revision < watermark.revision;
    watermark.now = Math.max(watermark.now, now);
    if (revision > watermark.revision) {
      watermark.revision = revision;
      watermark.binding = undefined;
      watermark.invalidated = false;
    }
    return stale ? undefined : watermark;
  }

  function check(original: Original, live: Observation): Checked | undefined {
    if (original.ledger !== live.ledger) return;
    const paused = stageLeadPlanningBudget(original, live.terms, live.now);
    if (paused?.accounting.state !== 'settled') return;
    const draft = validateLeadPlanDraft(live.draft, live.outline);
    if (draft) return { draft, accounting: paused.accounting, terms: paused.terms, ledger: original.ledger };
  }

  function matches(previous: Checked, next: Checked, now: number) {
    return previous.ledger === next.ledger &&
      stageLeadPlanningBudget(previous, next.terms, now)?.accounting.state === 'settled' &&
      sameLeadPlanDraft(previous.draft, next.draft) &&
      previous.accounting.reservedMicros === next.accounting.reservedMicros &&
      previous.accounting.actualMicros === next.accounting.actualMicros &&
      previous.accounting.remainingJobMicros === next.accounting.remainingJobMicros;
  }

  /** Replacing a draft always invalidates the previous display, including when the replacement is held. */
  function present(original: Original, live: Observation): Presentation | undefined {
    clear();
    const originalOwnsFrame = original.terms.job === live.terms.job && original.terms.epoch === live.terms.epoch;
    // Before ownership is established a mismatched pair may not bind the slot.
    // Afterward an owned live frame still advances the floors even with the wrong original.
    if (!watermark && !originalOwnsFrame) return;
    const state = advance(live);
    if (!state || !originalOwnsFrame || state.invalidated) return;
    const checked = check(original, live);
    if (!checked || (state.binding && !matches(state.binding, checked, live.now))) {
      if (state.binding) state.invalidated = true;
      return;
    }
    state.binding = checked;
    view = Object.freeze({ displayId: randomUUID(), draft: checked.draft, accounting: checked.accounting,
      validUntil: checked.terms.deadline });
    return view;
  }

  /** A matched ID sees only the same exact live binding; material drift invalidates that revision. */
  function current(displayId: unknown, live: Observation): Presentation | undefined {
    const existing = view, previous = watermark?.binding, revision = watermark?.revision;
    if (!existing || !previous || displayId !== existing.displayId) return;
    const state = advance(live);
    if (!state || state.invalidated || state.revision !== revision) return clear();
    const checked = check(previous, live);
    if (!checked || !matches(previous, checked, live.now)) {
      state.invalidated = true;
      return clear();
    }
    return existing;
  }

  return Object.freeze({ present, current, clear });
}
