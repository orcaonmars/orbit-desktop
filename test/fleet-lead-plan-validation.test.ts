import { describe, expect, it } from 'vitest';
import type { FleetPlanDraft } from '../src/fleet-plan';
import { sameLeadPlanDraft, validateLeadPlanDraft } from '../src/main/fleet/lead-plan-validation';

const terms = { goal: 'Update the CSV export', parallel: 2, turns: 8, minutes: 15 };
const context = { terms, slots: 2, scopes: new Set(['src/export', 'src/export/format', 'test/export', 'docs/export']) };
const draft = (): FleetPlanDraft => ({
  ...terms,
  tasks: [
    { name: 'Update quoting', scope: 'src/export', after: [] },
    { name: 'Cover newline handling', scope: 'test/export', after: [] },
    { name: 'Document an example', scope: 'docs/export', after: [1, 2] },
  ],
});

describe('Fleet lead draft validation', () => {
  it('keeps an exact independent and deeply immutable outline', () => {
    const proposal = draft();
    const saved = validateLeadPlanDraft(proposal, context)!;
    expect(saved).toEqual(proposal);
    expect(Object.isFrozen(saved)).toBe(true);
    expect(Object.isFrozen(saved.tasks)).toBe(true);
    expect(saved.tasks.every(task => Object.isFrozen(task) && Object.isFrozen(task.after))).toBe(true);
    proposal.tasks[0].name += ' now';
    proposal.tasks[2].after.reverse();
    proposal.tasks.reverse();
    expect(saved).toEqual(draft());
  });

  it('refuses any changed goal or cap, even when the change is otherwise valid', () => {
    for (const change of [{ goal: terms.goal + ' ' }, { parallel: 1 }, { turns: 9 }, { minutes: 16 }]) {
      const proposal = { ...draft(), ...change };
      expect(validateLeadPlanDraft(proposal, context)).toBeUndefined();
      expect(validateLeadPlanDraft(proposal, { ...context, terms: { ...terms, ...change } })).toBeDefined();
    }
  });

  it('uses exact inventory names and the shared overlap, dependency and capacity checks', () => {
    for (const scope of ['SRC/export', 'src/export/', 'other', 'src/export/format']) {
      const proposal = draft();
      proposal.tasks[1].scope = scope;
      expect(validateLeadPlanDraft(proposal, context)).toBeUndefined();
    }
    for (const after of [[1, 1], [3], Array<number>(2)]) {
      const proposal = draft();
      proposal.tasks[2].after = after;
      expect(validateLeadPlanDraft(proposal, context)).toBeUndefined();
    }
    expect(validateLeadPlanDraft(draft(), { ...context, slots: 1 })).toBeUndefined();
  });

  it('rejects extra fields, non-data records and out-of-schema proposals', () => {
    const proposal = draft();
    const inherited = Object.assign(Object.create({ folder: '/project' }), proposal);
    const getter = { ...proposal, get goal() { throw new Error('not draft data'); } };
    const extraTask = { ...proposal, tasks: [{ ...proposal.tasks[0], command: 'not draft data' }, ...proposal.tasks.slice(1)] };
    for (const value of [null, inherited, getter, extraTask, { ...proposal, folder: '/project' }, { ...proposal, model: 'extra' }]) {
      expect(validateLeadPlanDraft(value, context)).toBeUndefined();
    }
  });

  it('compares all allowed fields in exact row order regardless of object key order', () => {
    const original = validateLeadPlanDraft(draft(), context)!;
    const { goal, parallel, turns, minutes, tasks } = draft();
    const equivalent = validateLeadPlanDraft({ tasks: tasks.map(({ scope, after, name }) => ({ after, name, scope })),
      turns, minutes, goal, parallel }, context)!;
    expect(sameLeadPlanDraft(original, equivalent)).toBe(true);

    for (const edit of [
      (p: FleetPlanDraft) => { p.goal += ' now'; },
      (p: FleetPlanDraft) => { p.parallel--; },
      (p: FleetPlanDraft) => { p.turns++; },
      (p: FleetPlanDraft) => { p.minutes++; },
      (p: FleetPlanDraft) => { p.tasks[0].name += ' now'; },
      (p: FleetPlanDraft) => { p.tasks[0].scope = 'src/export/format'; },
      (p: FleetPlanDraft) => { p.tasks[2].after.reverse(); },
      (p: FleetPlanDraft) => { [p.tasks[0], p.tasks[1]] = [p.tasks[1], p.tasks[0]]; },
      (p: FleetPlanDraft) => { p.tasks.pop(); },
    ]) {
      const changed = draft();
      edit(changed);
      const current = validateLeadPlanDraft(changed, { ...context, terms: changed });
      expect(current).toBeDefined();
      expect(sameLeadPlanDraft(original, current!)).toBe(false);
    }
  });
});
