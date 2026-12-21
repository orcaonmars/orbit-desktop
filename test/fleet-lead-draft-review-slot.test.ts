import { describe, expect, it } from 'vitest';
import type { FleetPlanDraft } from '../src/fleet-plan';
import { newLeadBudget, reserveLeadOverhead, settleLeadOverheadCost } from '../src/main/fleet/lead-budget';
import { createLeadDraftReviewSlot } from '../src/main/fleet/lead-draft-review-slot';

const outlineTerms = { goal: 'Update exported receipts', parallel: 2, turns: 8, minutes: 15 };
const draft = (): FleetPlanDraft => ({
  ...outlineTerms, tasks: [
    { name: 'Update quoting', scope: 'src/export', after: [] },
    { name: 'Test line breaks', scope: 'test/export', after: [1] },
  ],
});
const booking = () => reserveLeadOverhead(newLeadBudget(7, new Map()), 'plan-1', 3).budget;
const settled = (actual = 2) => settleLeadOverheadCost(booking(), 'plan-1', actual).budget;

function context(ledger = settled()) {
  const terms = { job: 'job-1', epoch: 'epoch-1', attemptId: 'plan-1', startedAt: 10, deadline: 100,
    jobCapMicros: 7, planningCapMicros: 3,
    source: { folder: '/private/project', workspaceId: 'private-workspace', commit: 'a'.repeat(40) } };
  return {
    original: { terms, ledger },
    live: { revision: 1, terms: { ...terms, source: { ...terms.source } }, ledger, now: 15, draft: draft(),
      outline: { terms: outlineTerms, slots: 2, scopes: new Set(['src/export', 'test/export']) } },
  };
}

describe('Fleet lead draft presentation slot', () => {
  it('presents only the inert exact outline and the original settled planner accounting', () => {
    const slot = createLeadDraftReviewSlot(), { original, live } = context();
    const shown = slot.present(original, live)!;
    expect(shown).toEqual({ displayId: expect.any(String), draft: draft(), validUntil: 100,
      accounting: { state: 'settled', reservedMicros: 3, actualMicros: 2, remainingJobMicros: 5 } });
    expect(Object.isFrozen(shown)).toBe(true);
    expect(Object.isFrozen(shown.draft.tasks[1].after)).toBe(true);
    expect(Object.isFrozen(shown.accounting)).toBe(true);
    expect(Object.keys(slot).sort()).toEqual(['clear', 'current', 'present']);
    expect(slot.current(shown.displayId, { ...live, now: 20 })).toBe(shown);
  });

  it('does not present pending, unknown, incident, unowned scopes or invalid draft data', () => {
    for (const ledger of [booking(), settleLeadOverheadCost(booking(), 'plan-1', null).budget,
      settleLeadOverheadCost(booking(), 'plan-1', 4).budget]) {
      const { original, live } = context(ledger);
      expect(createLeadDraftReviewSlot().present(original, live)).toBeUndefined();
    }
    const { original, live } = context();
    const slot = createLeadDraftReviewSlot();
    const replacementLedger = settled();
    expect(slot.present(original, { ...live, ledger: replacementLedger })).toBeUndefined();
    expect(slot.present(original, { ...live, draft: { ...draft(), folder: '/elsewhere' } })).toBeUndefined();
    expect(slot.present(original, { ...live, outline: { ...live.outline, scopes: new Set(['src/export']) } })).toBeUndefined();
    expect(slot.present(original, live)).toBeDefined();
  });

  it('invalidates the ID permanently on draft, presenter revision, planning terms or live ledger drift', () => {
    const altered = draft();
    altered.tasks[1].name = 'Check a different case';
    const { original, live } = context();
    for (const change of [{ draft: altered }, { revision: 2 }, { ledger: settled() },
      { terms: { ...live.terms, source: { ...live.terms.source, commit: 'b'.repeat(40) } } },
      { terms: { ...live.terms, planningCapMicros: 4 } },
      { outline: { ...live.outline, scopes: new Set(['src/export']) } }]) {
      const slot = createLeadDraftReviewSlot(), shown = slot.present(original, live)!;
      expect(slot.current(shown.displayId, { ...live, ...change })).toBeUndefined();
      expect(slot.current(shown.displayId, live)).toBeUndefined();
      expect(shown.draft).toEqual(draft());
    }
  });

  it('rejects stale accounting even if its host reference was not replaced', () => {
    const { original, live } = context();
    const slot = createLeadDraftReviewSlot(), shown = slot.present(original, live)!;
    Object.assign(live.ledger, { overhead: settled(1).overhead });
    expect(slot.current(shown.displayId, live)).toBeUndefined();
    expect(shown.accounting.actualMicros).toBe(2);
  });

  it('does not transfer display IDs, and clears on replacement or explicit clear', () => {
    const { original, live } = context(), slot = createLeadDraftReviewSlot();
    const previous = slot.present(original, live)!;
    const updated = slot.present(original, live)!;
    expect(updated.displayId).not.toBe(previous.displayId);
    expect(slot.current(previous.displayId, live)).toBeUndefined();
    expect(createLeadDraftReviewSlot().current(updated.displayId, live)).toBeUndefined();
    expect(slot.current(updated.displayId, { ...live, now: 25 })).toBe(updated);
    slot.clear();
    expect(slot.current(updated.displayId, { ...live, now: 25 })).toBeUndefined();
    expect(slot.present(original, { ...live, now: 24 })).toBeUndefined();
    const replacement = slot.present(original, { ...live, now: 25 })!;
    expect(slot.present(original, { ...live, now: 26, draft: undefined })).toBeUndefined();
    expect(slot.current(replacement.displayId, { ...live, now: 26 })).toBeUndefined();
  });

  it('cannot resurrect an expired display or accept an old clock after a denied presentation', () => {
    const { original, live } = context();
    for (const observeDeadline of ['current', 'present']) {
      const slot = createLeadDraftReviewSlot(), shown = slot.present(original, live)!;
      const expired = { ...live, now: 100 };
      expect(observeDeadline === 'current' ? slot.current(shown.displayId, expired) :
        slot.present(original, expired)).toBeUndefined();
      slot.clear();
      expect(slot.present(original, live)).toBeUndefined();
      expect(slot.present(original, { ...live, revision: 2, now: 99 })).toBeUndefined();
      expect(slot.present(original, expired)).toBeUndefined();
    }
  });

  it('refuses lower revisions and requires a new revision after equal-revision draft, terms or ledger drift', () => {
    const { original, live } = context();
    const altered = draft();
    altered.tasks[1].name = 'Different task';
    const ledger = settled();
    const terms = { ...live.terms, planningCapMicros: 4 };
    for (const [changedOriginal, change] of [
      [original, { draft: altered }],
      [{ ...original, ledger }, { ledger }],
      [{ ...original, terms }, { terms }],
    ] as const) {
      const slot = createLeadDraftReviewSlot();
      const first = slot.present(original, live)!;
      expect(slot.current(first.displayId, { ...live, revision: 2, now: 16 })).toBeUndefined();
      expect(slot.present(original, { ...live, now: 17 })).toBeUndefined();
      const second = slot.present(original, { ...live, revision: 2, now: 17 })!;
      expect(second.displayId).toBeDefined();
      slot.clear();
      expect(slot.present(changedOriginal, { ...live, ...change, revision: 2, now: 18 })).toBeUndefined();
      expect(slot.present(original, { ...live, revision: 2, now: 19 })).toBeUndefined();
      expect(slot.present(changedOriginal, { ...live, ...change, revision: 3, now: 20 })).toBeDefined();
    }
  });

  it('observes deadline and host revision on an owned live frame even with the wrong original', () => {
    const { original, live } = context();
    const wrong = { ...original, terms: { ...original.terms, epoch: 'wrong-original-epoch' } };
    const expires = createLeadDraftReviewSlot(), revised = createLeadDraftReviewSlot();
    expect(expires.present(original, live)).toBeDefined();
    expect(expires.present(wrong, { ...live, now: 100 })).toBeUndefined();
    expect(expires.present(original, live)).toBeUndefined();

    expect(revised.present(original, live)).toBeDefined();
    expect(revised.present(wrong, { ...live, revision: 2, now: 16 })).toBeUndefined();
    expect(revised.present(original, { ...live, now: 17 })).toBeUndefined();
    expect(revised.present(original, { ...live, revision: 2, now: 17 })).toBeDefined();
  });

  it('advances the clock and revision floors independently for well-formed owned observations', () => {
    const { original, live } = context(), slot = createLeadDraftReviewSlot();
    expect(slot.present(original, { ...live, now: 20 })).toBeDefined();
    // New revision still raises its floor even though the clock rolled back.
    expect(slot.present(original, { ...live, revision: 2, now: 19 })).toBeUndefined();
    expect(slot.present(original, { ...live, now: 21 })).toBeUndefined();
    expect(slot.present(original, { ...live, revision: 2, now: 21 })).toBeDefined();
    // A lower revision cannot be presented, but its newer clock raises the floor.
    expect(slot.present(original, { ...live, now: 25 })).toBeUndefined();
    expect(slot.present(original, { ...live, revision: 2, now: 24 })).toBeUndefined();
    expect(slot.present(original, { ...live, revision: 2, now: 25 })).toBeDefined();
  });

  it('lets neither an initial mismatch nor malformed or foreign observations bind or advance the slot', () => {
    const { original, live } = context(), slot = createLeadDraftReviewSlot();
    const other = { ...live.terms, epoch: 'epoch-2' };
    expect(slot.present(original, { ...live, terms: other, revision: 99, now: 99 })).toBeUndefined();
    expect(slot.present(original, live)).toBeDefined();
    const foreign = [
      { ...live.terms, job: 'job-2' },
      other,
    ];
    for (const terms of foreign) {
      expect(slot.present({ ...original, terms }, { ...live, terms, revision: 99, now: 99 })).toBeUndefined();
    }
    expect(slot.present(original, { ...live, revision: 99, now: NaN })).toBeUndefined();
    expect(slot.present(original, { ...live, revision: 0, now: 99 })).toBeUndefined();
    expect(slot.present(original, live)).toBeDefined();
  });
});
