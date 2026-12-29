import { nativeText } from '../native-text';
import { askOwner, type Owner, type Show } from './lead-apply-dialog';

/** Built in the main process from the live run and installed command. Never sent to a renderer or saved. */
export interface LeadProgramOperation {
  runId: string; revision: string; base: string; task: number; attempt: number;
  name: string; scope: string; taskSpec: string;
  program: { id: string; name: string; executable: string; args: readonly string[]; key?: boolean };
}

export type ConfirmLeadProgramSpend = (operation: LeadProgramOperation) => Promise<boolean>;
type Current = () => LeadProgramOperation | undefined | Promise<LeadProgramOperation | undefined>;
const pending = new WeakMap<ConfirmLeadProgramSpend, Promise<unknown>>();

/** Bind consent to the exact installed command as well as the plan, brief, base and attempt.
 * Arguments can contain secrets; compare them in memory but never display or log them. */
function identity(op: LeadProgramOperation) {
  return JSON.stringify([op.runId, op.revision, op.base, op.task, op.attempt, op.name, op.scope, op.taskSpec,
    op.program.id, op.program.name, op.program.executable, op.program.args, op.program.key === true]);
}

/** Serializes concurrent prompts on this window. There is no reusable grant: each call needs its own answer. */
export async function requestLeadProgramConsent(readCurrent: Current, ask?: ConfirmLeadProgramSpend): Promise<boolean> {
  if (!ask) return false;
  try {
    const initial = await readCurrent();
    if (!initial) return false;
    const stamp = identity(initial);
    const before = pending.get(ask) ?? Promise.resolve();
    const result = before.then(async () => {
      const current = await readCurrent();
      if (!current || identity(current) !== stamp || await ask(current) !== true) return false;
      const latest = await readCurrent();
      return !!latest && identity(latest) === stamp;
    }).catch(() => false);
    pending.set(ask, result);
    try { return await result; }
    finally { if (pending.get(ask) === result) pending.delete(ask); }
  } catch { return false; }
}

/** User-supplied names get one line; the exact unmodified strings stay in the operation binding. */
const label = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 200);

/** Only an explicit choice on the PC pays for one start, including during unattended lead runs. */
export function leadProgramSpendDialog<T extends Owner>(getWindow: () => T | undefined, show: Show<T>): ConfirmLeadProgramSpend {
  return op => askOwner(getWindow, show, nativeText('Program spending'),
    nativeText('Start {0} outside the spending cap?', label(op.program.name)),
    nativeText('Task {0}: {1}', String(op.task), label(op.name)) + '\n' + nativeText('Folder: {0}', label(op.scope)) + '\n\n'
      + nativeText(op.program.key ? 'This program uses your provider key. Orbit can’t measure or cap its spending.'
        : 'This program uses its own account. Orbit can’t measure or cap its spending.'),
    nativeText('Allow this start'));
}
