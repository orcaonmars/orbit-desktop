import { createHash } from 'node:crypto';
import { agentLimits, onlyOnPc, type AgentModel, type SettingChange, type SettingRisk, type SettingsProposal, type SettingValue } from '../../settings-agent';
import { phoneText } from './privacy';

/** A waiting settings change as a phone shows it. A value that the phone may not see is left out, and then only the PC can approve. */
export interface SettingsPhoneView {
  /** Names the proposal and everything shown with it, so an answer never counts for a model that changed in the meantime. */
  id: string;
  risk: SettingRisk;
  why?: string;
  changes: { setting: SettingChange['setting']; before?: SettingValue; after?: SettingValue }[];
  models: (Pick<AgentModel, 'id'> & Partial<Pick<AgentModel, 'name' | 'model' | 'here' | 'paid'>>)[];
}

/** What the phone bridge needs from the settings agent. It has no way to ask for a change or to edit one. */
export interface SettingsBridge {
  proposal(): SettingsPhoneView | undefined;
  /** `allowed` is asked again right before anything changes. */
  answer(id: string, approve: boolean, confirmRisk: boolean, allowed: () => boolean): Promise<void>;
}

/** The answer was refused and nothing changed. */
export class SettingsRefusal extends Error {}

const clean = (value: SettingValue) => (Array.isArray(value) ? value : [value]).every(item => typeof item !== 'string' || phoneText(item) === item);

/** `approvable` is false when the phone can't show all of it, and for what only the PC may allow. */
export function settingsPhoneView(proposal: SettingsProposal, risk: SettingRisk, saved: readonly AgentModel[]): { view: SettingsPhoneView; approvable: boolean } {
  let whole = true;
  const keep = <T,>(shown: boolean, fields: T): T | undefined => { if (!shown) whole = false; return shown ? fields : undefined; };
  // Without this row, a phone would say that the PC asks before it uses a new order. Nothing about it changes, so both values are the same.
  const listed: SettingChange[] = proposal.alone && !proposal.changes.some(({ setting }) => setting === 'relayAuto') ? [...proposal.changes, { setting: 'relayAuto', before: true, after: true }] : proposal.changes;
  // A phone takes a fixed number of rows. The last one then comes without values, which tells it that only the PC can say yes.
  const cut = listed.length > agentLimits.phoneRows;
  const changes = listed.slice(0, agentLimits.phoneRows).map(({ setting, before, after }, index) => cut && index === agentLimits.phoneRows - 1 ? { setting, ...keep(false, {}) } : ({ setting, ...keep(clean(before), { before }), ...keep(clean(after), { after }) }));
  const named = new Set(proposal.changes.filter(({ setting }) => ['defaultModel', 'modelOrder', 'relay'].includes(setting)).flatMap(({ before, after }) => [before, after].flat()));
  const models = saved.filter(({ id }) => named.has(id)).map(({ id, name, model, here, paid }) => ({ id, ...keep(clean([name, model]), { name, model, here, paid }) }));
  const shown = { risk, ...(proposal.why ? { why: proposal.why } : {}), changes, models };
  const id = createHash('sha256').update(JSON.stringify([proposal.id, shown])).digest('hex');
  return { view: { id, ...shown }, approvable: whole && !proposal.changes.some(onlyOnPc) };
}
