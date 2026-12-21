import { dialog, type BrowserWindow } from 'electron';
import type { FleetPlan } from '../../fleet-plan';
import { pinProject, projectGit, type GoalPin } from './goal-review';
import { validateLeadPlanDraft, type LeadPlanDraft } from './lead-plan-validation';

type Terms = Parameters<typeof validateLeadPlanDraft>[1]['terms'];
type EditorContext = Readonly<{ revision: number; terms: Terms }>;
type Picked = Readonly<{ pin: Readonly<GoalPin>; scopes: ReadonlySet<string> }>;
type ManualDraft = Readonly<{ kind: 'no-planner-called'; draft: LeadPlanDraft; source: Readonly<GoalPin> }>;

// pinProject needs a plan but only uses folder and scopes. The empty form merely
// pins the repository chosen by the native picker before the owner submits rows.
const rootPlan = (folder: string): FleetPlan => ({ folder, tasks: [], goal: '', parallel: 1, turns: 1, minutes: 6 });

/**
 * Main-only source for a deliberate local drafting session. The host supplies
 * its own window and application origin, never a renderer-selected path.
 * A future entry point must authenticate the exact caller and own the editor
 * context in main. It advances revision on every material owner edit; these
 * getters are trusted host observations, not arguments accepted from IPC.
 * The result is main-only and contains the private pin. No planner, manual
 * GoalReview receipt, price claim, or worker authority.
 */
export function openLeadManualDraftSource(owner: BrowserWindow, origin: string,
  capacity: () => number, currentEditor: () => EditorContext | undefined) {
  if (owner.isDestroyed()) return;
  const contents = owner.webContents;
  if (contents.isDestroyed() || contents.isLoadingMainFrame()) return;
  const frame = contents.mainFrame, url = frame.url;
  if (!url.startsWith(origin + '/')) return;

  let live = true, focusEpoch = Symbol(), pickEpoch = Symbol(), reviewEpoch = Symbol();
  let selected: Picked | undefined;
  let editor: EditorContext | undefined, changedWithoutRevision = false;
  let review: Readonly<{ value: ManualDraft; plan: FleetPlan; picked: Picked; editor: EditorContext }> | undefined;
  const active = () => live && !owner.isDestroyed() && !contents.isDestroyed() && !contents.isLoadingMainFrame() &&
    contents.mainFrame === frame && frame.url === url && owner.isFocused();

  function ownerContext(): EditorContext | undefined {
    const frame = currentEditor();
    if (!frame || !Number.isSafeInteger(frame.revision) || frame.revision < 1) return;
    const { revision, terms: { goal, parallel, turns, minutes } } = frame;
    if (typeof goal !== 'string' || ![parallel, turns, minutes].every(Number.isSafeInteger) ||
        (editor && revision < editor.revision)) return;
    if (!editor || revision > editor.revision) {
      editor = Object.freeze({ revision, terms: Object.freeze({ goal, parallel, turns, minutes }) });
      changedWithoutRevision = false;
    } else {
      const terms = editor.terms;
      if (terms.goal !== goal || terms.parallel !== parallel || terms.turns !== turns || terms.minutes !== minutes) {
        changedWithoutRevision = true;
      }
    }
    return changedWithoutRevision ? undefined : editor;
  }

  function hasCapacity(parallel: number) {
    const slots = capacity();
    return Number.isSafeInteger(slots) && slots >= parallel;
  }

  function forgetReview() { review = undefined; reviewEpoch = Symbol(); }
  function blur() { focusEpoch = Symbol(); forgetReview(); }
  function navigate(event: { isMainFrame: boolean }) { if (event.isMainFrame) dispose(); }
  function dispose() {
    if (!live) return;
    live = false;
    selected = undefined;
    editor = undefined;
    pickEpoch = Symbol();
    forgetReview();
    owner.removeListener('blur', blur);
    owner.removeListener('closed', dispose);
    contents.removeListener('did-start-navigation', navigate);
    contents.removeListener('render-process-gone', dispose);
    contents.removeListener('destroyed', dispose);
  }
  owner.on('blur', blur);
  owner.once('closed', dispose);
  contents.on('did-start-navigation', navigate);
  contents.once('render-process-gone', dispose);
  contents.once('destroyed', dispose);

  async function pick(): Promise<boolean> {
    const lease = pickEpoch = Symbol();
    selected = undefined; // Even canceling a replacement cannot revive the old selection.
    forgetReview();
    if (!active()) return false;
    const current = () => active() && pickEpoch === lease;
    try {
      // Native modals may briefly blur their owner. Recheck the captured document
      // and current focus after completion, then use a new focus epoch for Git.
      const result = await dialog.showOpenDialog(owner, { properties: ['openDirectory'] });
      if (!current() || result.canceled || result.filePaths.length !== 1) return false;
      const focus = focusEpoch;
      const same = () => current() && focusEpoch === focus;
      const project = rootPlan(result.filePaths[0]);
      const pin = await pinProject(project);
      if (!same()) return false;
      const committed = await projectGit(pin.folder)(['ls-tree', '-d', '-r', '--name-only', '-z', pin.commit]);
      if (!same()) return false;
      await pinProject(project, pin);
      if (!same()) return false;
      selected = Object.freeze({ pin: Object.freeze(pin), scopes: new Set(committed.split('\0').filter(Boolean)) });
      return true;
    } catch { return false; }
  }

  async function stage(input: unknown): Promise<ManualDraft | undefined> {
    forgetReview();
    const picked = selected, epoch = reviewEpoch, focus = focusEpoch;
    if (!active() || !picked) return;
    const current = () => active() && selected === picked && reviewEpoch === epoch && focusEpoch === focus;
    try {
      const owner = ownerContext();
      if (!owner) return;
      const draft = validateLeadPlanDraft(input, { terms: owner.terms, scopes: picked.scopes, slots: capacity() });
      if (!draft || !current()) return;
      const plan: FleetPlan = { ...draft, folder: picked.pin.folder,
        tasks: draft.tasks.map(({ name, scope, after }) => ({ name, scope, after: [...after] })) };
      await pinProject(plan, picked.pin);
      const available = hasCapacity(draft.parallel);
      if (ownerContext() !== owner || !available || !current()) return;
      const value = Object.freeze({ kind: 'no-planner-called' as const, draft, source: picked.pin });
      review = Object.freeze({ value, plan, picked, editor: owner });
      return value;
    } catch { return; }
  }

  /** Reference equality keeps serialized copies and old selections from acting as a live observation. */
  async function read(candidate: unknown): Promise<ManualDraft | undefined> {
    const seen = review, focus = focusEpoch;
    if (!active() || !seen || candidate !== seen.value || selected !== seen.picked) return;
    const current = () => active() && review === seen && selected === seen.picked && focusEpoch === focus;
    try {
      if (ownerContext() === seen.editor && current()) {
        await pinProject(seen.plan, seen.picked.pin);
        const available = hasCapacity(seen.value.draft.parallel);
        if (ownerContext() === seen.editor && available && current()) return seen.value;
      }
    } catch { /* The selected repository or a scope changed. */ }
    if (review === seen) forgetReview();
  }

  return Object.freeze({ pick, stage, read, dispose });
}
