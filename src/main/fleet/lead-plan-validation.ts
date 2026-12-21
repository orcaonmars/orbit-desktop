import { draftPlanProblem, planLimits, type FleetPlanDraft, type PlanPart } from '../../fleet-plan';

type OutlineTerms = Readonly<Omit<FleetPlanDraft, 'tasks'>>;
export type LeadPlanDraft = OutlineTerms & {
  readonly tasks: readonly (Readonly<Omit<PlanPart, 'after'>> & { readonly after: readonly number[] })[];
};
type DraftContext = Readonly<{
  terms: OutlineTerms;
  slots: number;
  /** Exact relative scopes supplied by the host's project inventory, not by the draft. */
  scopes: ReadonlySet<string>;
}>;

const ownData = (object: object, key: PropertyKey) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
};

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => ownData(value, key));
}

function list(value: unknown, limit: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > limit || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) if (!ownData(value, index)) return false;
  return true;
}

function sameTerms(a: OutlineTerms, b: OutlineTerms) {
  return a.goal === b.goal && a.parallel === b.parallel && a.turns === b.turns && a.minutes === b.minutes;
}

/** Validate decoded draft data against host-owned terms. Success is an outline, not an approval or a project pin. */
export function validateLeadPlanDraft(input: unknown, context: DraftContext): LeadPlanDraft | undefined {
  if (!record(input, ['goal', 'parallel', 'turns', 'minutes', 'tasks']) || !list(input.tasks, planLimits.tasks)) return;
  for (const [index, part] of input.tasks.entries()) {
    if (!record(part, ['name', 'scope', 'after']) || typeof part.scope !== 'string' ||
        !context.scopes.has(part.scope) || !list(part.after, index)) return;
  }
  const draft = input as FleetPlanDraft;
  if (!sameTerms(draft, context.terms) || draftPlanProblem(draft, context.slots)) return;
  const { goal, parallel, turns, minutes, tasks } = draft;
  return Object.freeze({ goal, parallel, turns, minutes, tasks: Object.freeze(tasks.map(({ name, scope, after }) =>
    Object.freeze({ name, scope, after: Object.freeze([...after]) }))) });
}

/** Compare validated outlines exactly. Even dependency order is part of the displayed draft. */
export function sameLeadPlanDraft(a: LeadPlanDraft, b: LeadPlanDraft): boolean {
  return sameTerms(a, b) && a.tasks.length === b.tasks.length && a.tasks.every(({ name, scope, after }, index) => {
    const other = b.tasks[index];
    return name === other.name && scope === other.scope && after.length === other.after.length &&
      after.every((dependency, at) => dependency === other.after[at]);
  });
}
