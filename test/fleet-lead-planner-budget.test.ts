import { describe, expect, it } from 'vitest';
import { PrePlanBudgetFixture } from './fixtures/fleet-lead-planner-budget';

const stableClock = () => ({ wall: 1000, elapsed: 10 });
const emptyEvidence = { fakeCalls: 0, observedReservation: undefined, reservation: undefined, settlement: undefined };

describe('Fleet pre-plan budget with a sealed fake planner', () => {
  it('holds an exhausted job cap before any planner effect or new reservation', async () => {
    const fixture = await PrePlanBudgetFixture.create(stableClock);
    try {
      const exactZero = fixture.authorizePlanning(0, 0, 100);
      expect(await fixture.draft(exactZero)).toEqual({ state: 'held', reason: 'job-cap' });
      expect(await fixture.evidence()).toEqual(emptyEvidence);
      expect(await fixture.draft(exactZero)).toEqual({ state: 'held', reason: 'approval' });
      expect(await fixture.evidence()).toEqual(emptyEvidence);
    } finally { await fixture.close(); }
  });

  it('invokes once only after durable reservation readback, then returns an inert draft', async () => {
    const fixture = await PrePlanBudgetFixture.create(stableClock);
    try {
      const grant = fixture.authorizePlanning(5, 3, 100);
      expect(await fixture.draft({ ...grant })).toEqual({ state: 'held', reason: 'approval' });
      expect(await fixture.draft(grant)).toEqual({ state: 'draft', tasks: [
        { name: 'Review guide', scope: 'guide', after: [] }, { name: 'Check examples', scope: 'examples', after: [] },
      ] });
      const evidence = await fixture.evidence();
      expect(evidence.fakeCalls).toBe(1);
      expect(evidence.reservation).toBeDefined();
      expect(evidence.observedReservation).toBe(evidence.reservation);
      const reserved = JSON.parse(evidence.reservation!);
      expect(reserved).toEqual({ job: grant.job, epoch: grant.epoch, attemptId: expect.any(String),
        requestBinding: grant.requestBinding, jobCapMicros: 5, planningCapMicros: 3, quotedMicros: 3, state: 'reserved' });
      expect(JSON.parse(evidence.settlement!)).toEqual({ ...reserved, state: 'settled', actualMicros: 2 });
      expect(await fixture.draft(grant)).toEqual({ state: 'held', reason: 'approval' });
      expect(await fixture.evidence()).toEqual(evidence);
    } finally { await fixture.close(); }
  });

  it('does not use the job headroom to evade the narrower planning cap', async () => {
    const fixture = await PrePlanBudgetFixture.create(stableClock);
    try {
      expect(await fixture.draft(fixture.authorizePlanning(10, 2, 100))).toEqual({ state: 'held', reason: 'planning-cap' });
      expect(await fixture.evidence()).toEqual(emptyEvidence);
    } finally { await fixture.close(); }
  });

  it('never invokes if exclusive reservation cannot be committed', async () => {
    const fixture = await PrePlanBudgetFixture.create(stableClock);
    try {
      await fixture.occupyReservation();
      expect(await fixture.draft(fixture.authorizePlanning(5, 3, 100))).toEqual({ state: 'held', reason: 'storage' });
      expect(await fixture.evidence()).toEqual({ ...emptyEvidence, reservation: 'prior fixture reservation' });
    } finally { await fixture.close(); }
  });

  it('keeps the durable reservation but refuses the effect when elapsed approval expires at entry', async () => {
    let samples = 0;
    const fixture = await PrePlanBudgetFixture.create(() => ({ wall: 1000, elapsed: ++samples < 4 ? 10 : 110 }));
    try {
      expect(await fixture.draft(fixture.authorizePlanning(5, 3, 100))).toEqual({ state: 'held', reason: 'approval' });
      const evidence = await fixture.evidence();
      expect(evidence.fakeCalls).toBe(0);
      expect(evidence.observedReservation).toBeUndefined();
      expect(evidence.settlement).toBeUndefined();
      expect(JSON.parse(evidence.reservation!)).toMatchObject({ quotedMicros: 3, state: 'reserved' });
    } finally { await fixture.close(); }
  });
});
