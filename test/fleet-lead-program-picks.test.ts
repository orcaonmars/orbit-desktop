import { describe, expect, it, vi } from 'vitest';
import type { FleetAgentChoice } from '../src/fleet-types';
import { leadLimits } from '../src/fleet-lead';
import { installedLeadPrograms, modelRules, readPicks } from '../src/main/fleet/lead-models';

vi.mock('electron', () => ({ safeStorage: {} }));

const models = [{ provider: 'lmstudio' as const, model: 'test-model' }];
const choice = (id: string, name: string, found = true): FleetAgentChoice => ({ id, name, found, command: 'private/command --private' });
const programs = installedLeadPrograms([choice('fixture', 'Installed fixture'), choice('missing', 'Not installed', false)]);
const plan = (task: Record<string, unknown>) => JSON.stringify({ tasks: [task] });

describe('worker assignments proposed by the lead', () => {
  it('lists only installed, unambiguous programs without giving the planner launch details', () => {
    expect(programs).toEqual([{ id: 'fixture', name: 'Installed fixture' }]);
    expect(installedLeadPrograms([choice('twice', 'One'), choice('twice', 'Two'), choice('../no', 'Unsafe'), choice('spoof', 'Bad\u202ename')])).toEqual([]);
    const rules = modelRules(models, 'balanced', undefined, [], programs).join('\n');
    expect(rules).toContain('"id":"fixture"');
    expect(rules).toContain('person must agree separately');
    expect(rules).not.toMatch(/private|Not installed/);
    expect(modelRules(models, 'balanced').join('\n')).not.toContain('Installed program IDs');
  });

  it('selects a trusted catalog entry with the reason, not instructions from the reply', () => {
    const picks = readPicks(plan({ role: 'test', agent: 'fixture', why: 'Use the fixture\nfor this task', name: 'alternate name', command: 'not-used', agentBill: true }), models, programs);
    expect(picks).toEqual([{ role: 'test', model: 0, agent: programs[0], why: 'Use the fixture for this task' }]);
  });

  it.each([
    { agent: 'unknown', why: 'Needed' }, { agent: 'missing', why: 'Needed' }, { agent: {}, why: 'Needed' },
    { agent: 'fixture' }, { agent: 'fixture', why: '   ' }, { agent: 'fixture', why: 'a'.repeat(leadLimits.why + 1) },
    { agent: 'fixture', why: 'Needed', model: 1 }, { agent: 'fixture', why: 'Needed', race: [] },
    { agent: 'fixture', role: 'scout', why: 'Needed' },
  ])('refuses invalid program picks instead of using the only model: %j', task => {
    expect(() => readPicks(plan(task), models, programs)).toThrow();
  });

  it('never guesses a program from a name or activates one when no catalog was offered', () => {
    for (const agent of ['Fixture', 'Installed fixture']) expect(() => readPicks(plan({ agent, why: 'Needed' }), models, programs)).toThrow();
    expect(() => readPicks(plan({ agent: 'fixture', why: 'Needed' }), models)).toThrow();
    expect(readPicks(plan({ role: 'scout' }), models, programs)).toEqual([{ role: 'scout', model: 0 }]);
    expect(readPicks(plan({ role: 'build', model: 2, why: 'Better fit' }), [...models, ...models], programs)).toEqual([{ role: 'build', model: 1, why: 'Better fit' }]);
  });
});
