import { join } from 'node:path';
import settings from '../src/main/git-settings.json';
import { expect, it, vi } from 'vitest';
import interruptionFixture from '../scripts/fleet-lead-native-fixture.cjs';
import { allocateLeadProofRuns } from '../scripts/fleet-lead-native-proof-build.mjs';

it('isolates sibling proof profiles and reuses them only for three explicit recoveries', async () => {
  let minted = 0;
  const plans = await allocateLeadProofRuns(async () => 'continuity-test-' + (++minted));
  expect(minted).toBe(8);
  expect(plans).toEqual([
    { stage: 'fleet-lead-normal-denied', profile: 'continuity-test-1', seed: true },
    { stage: 'fleet-lead-invalid-stage', profile: 'continuity-test-2', seed: false, deniedExit: 73 },
    { stage: 'fleet-lead-pass', profile: 'continuity-test-3', seed: true },
    { stage: 'fleet-lead-held', profile: 'continuity-test-4', seed: true },
    { stage: 'fleet-lead-crash', profile: 'continuity-test-5', seed: true },
    { stage: 'fleet-lead-reopen', profile: 'continuity-test-5', seed: false },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-6', seed: true },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-6', seed: false, reopenResolution: true },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-7', seed: true, interruptResolution: true },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-7', seed: false, reopenInterruptedResolution: true },
    { stage: 'fleet-lead-candidate', profile: 'continuity-test-8', seed: true, reloadFinalReview: true },
  ]);
  await expect(allocateLeadProofRuns(async () => 'shared-by-mistake')).rejects.toThrow();
});

it('withholds only the exact successful create-only resolution receipt', () => {
  const folder = join('continuity-test-disposable', 'fleet-lead-proof-project');
  const id = '00000000-0000-0000-0000-000000000001';
  const commit = 'a'.repeat(40);
  const args = ['-C', folder, '--git-dir=' + join(folder, '.git'), '--work-tree=' + folder,
    '-c', 'core.sparseCheckout=false', '-c', 'core.longpaths=true', '--no-pager', '--no-replace-objects',
    ...settings.flatMap(value => ['-c', value]),
    'update-ref', '--no-deref', 'refs/orbit/resolutions/' + id, commit, ''];
  const callback = vi.fn();
  const onPublished = vi.fn();
  const failed = new Error('fixture Git failure');
  let error = null;
  const git = vi.fn((_file, _args, _options, done) => done(error, '', ''));
  const wrap = () => interruptionFixture.holdResolutionReceipt(git, folder, id, onPublished);
  const guarded = wrap();
  const foreign = (index, item) => args.map((value, i) => i === args.length + index ? item : value);
  guarded('git', args.map((value, i) => i === 3 ? folder + '-other' : value), {}, callback);
  guarded('git', args.map(value => value === 'core.fsmonitor=false' ? 'core.fsmonitor=true' : value), {}, callback);
  guarded('git', foreign(-3, 'refs/orbit/candidates/' + id), {}, callback);
  guarded('git', foreign(-3, 'refs/orbit/resolutions/00000000-0000-0000-0000-000000000002'), {}, callback);
  guarded('git', foreign(-2, 'not-an-object-id'), {}, callback);
  guarded('git', foreign(-1, commit), {}, callback);
  expect(callback).toHaveBeenCalledTimes(6);
  expect(onPublished).not.toHaveBeenCalled();
  error = failed;
  wrap()('git', args, {}, callback);
  expect(callback).toHaveBeenLastCalledWith(failed, '', '');
  expect(onPublished).not.toHaveBeenCalled();
  error = null;
  guarded('git', args, {}, callback);
  expect(git).toHaveBeenLastCalledWith('git', args, {}, expect.any(Function));
  expect(onPublished).toHaveBeenCalledExactlyOnceWith(commit);
  expect(callback).toHaveBeenCalledTimes(7);
  expect(() => guarded('git', args, {}, callback)).toThrow('Unexpected repeat resolution publication');
});
