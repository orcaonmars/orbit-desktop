import { expect, it } from 'vitest';
import { allocateLeadProofRuns } from '../scripts/fleet-lead-native-proof-build.mjs';

it('routes all sibling proof scenarios to distinct disposable profiles and shares only crash/reopen state', async () => {
  let minted = 0;
  const plans = await allocateLeadProofRuns(async () => 'continuity-test-' + (++minted));
  expect(minted).toBe(6);
  expect(plans).toEqual([
    { stage: 'fleet-lead-normal-denied', profile: 'continuity-test-1', seed: true },
    { stage: 'fleet-lead-invalid-stage', profile: 'continuity-test-2', seed: false, deniedExit: 73 },
    { stage: 'fleet-lead-pass', profile: 'continuity-test-3', seed: true },
    { stage: 'fleet-lead-held', profile: 'continuity-test-4', seed: true },
    { stage: 'fleet-lead-crash', profile: 'continuity-test-5', seed: true },
    { stage: 'fleet-lead-reopen', profile: 'continuity-test-5', seed: false },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-6', seed: true },
  ]);
  await expect(allocateLeadProofRuns(async () => 'shared-by-mistake')).rejects.toThrow();
});
