import { createHash } from 'node:crypto';
import { leadActive, type LeadClosing, type LeadPhase, type LeadPicks, type LeadStartInput, type LeadStatus } from '../../fleet-lead';
import { fleetLimits } from '../../fleet-types';
import { isLocalProvider, presets } from '../../shared';
import { leadReader } from '../fleet/lead-models';
import type { FleetFolderGrant } from '../fleet/service';
import { phoneText } from './privacy';
import { ProtocolError } from './protocol';
import type { BridgeFolder } from './server';

/** The longest goal a phone can also review in full once the plan is ready. */
export const phoneGoalLimit = 1000;

/** The parts of the lead that a new goal from a phone needs. */
export interface LeadStarter {
  status(): LeadStatus;
  /** What clearing the last run would delete. Nothing is deleted by asking. */
  closing(): Promise<LeadClosing>;
  /** `cleared` is the finished run that the owner agreed to clear. The plan always waits for an approval, also in Full autonomy. */
  startShared(input: LeadStartInput, grant: FleetFolderGrant, cleared?: string, picture?: Buffer): Promise<unknown>;
  /** A goal can come with a screenshot. */
  readonly looks?: boolean;
}

export interface LeadPhoneModel { provider: string; model: string; effort?: string;
  /** Set up to run on the PC, so no provider is paid for it. */
  local?: true }

/** One shared project. The one the lead worked in last comes first. */
export interface LeadPhoneProject {
  folder: string;
  name: string;
  /** The models the owner last chose for this project, or with `defaults` for any project. Absent until a first goal was started on the PC. */
  use?: { lead: LeadPhoneModel; workers: LeadPhoneModel[]; preset: LeadPicks['preset']; localFirst?: true; paid: boolean; defaults?: true };
  /** The one model that would get a screenshot. Absent when none of these can read one. */
  look?: LeadPhoneModel;
  /** Names exactly these models. Present with `use`. */
  choice?: string;
}

/** The finished run that a new goal takes the place of. */
export interface LeadPhoneClear {
  /** Names exactly what this list shows. Absent when only the PC can clear the run. */
  clear?: string;
  phase?: LeadPhase;
  /** This branch stays. */
  branch?: string;
  /** Copies with changes that never joined the result, and would be deleted. `files` is absent when nobody could read them. */
  copies?: { task: number; name: string; files?: string[]; count?: number }[];
}

export interface LeadPhoneOffer {
  projects: LeadPhoneProject[];
  /** A run is under way, so nothing can start now. */
  busy?: true;
  last?: LeadPhoneClear;
  capUsd: { min: number; max: number };
  goalLength: number;
}

const token = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
const words = (value: string, limit: number) => phoneText(value).replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').slice(0, limit);
const samePath = (a: string, b: string) => a.normalize().toLowerCase() === b.normalize().toLowerCase();

/** The saved choice for a folder, under the exact name the PC's picker used. Newest choices are last. */
function saved(picks: LeadStatus['picks'], folder: string) {
  const list = Object.entries(picks ?? {});
  const at = list.map(([path]) => samePath(path, folder)).lastIndexOf(true);
  return at < 0 ? undefined : { at, path: list[at][0], picks: list[at][1] };
}

/** A project without a choice of its own starts with the models the owner chose last. Their project is never named. */
function choiceFor(picks: LeadStatus['picks'], folder: string) {
  const own = saved(picks, folder);
  if (own) return { path: own.path, picks: own.picks, own: true };
  const newest = Object.values(picks ?? {}).at(-1);
  return newest && { path: folder, picks: newest, own: false };
}

const model = ({ provider, model: name, effort }: LeadPicks['models'][number]): LeadPhoneModel => ({ provider: presets[provider].label, model: words(name, 256),
  ...(effort ? { effort } : {}), ...(isLocalProvider(provider) ? { local: true as const } : {}) });

async function lastRun(lead: LeadStarter, shared: (path: string) => boolean): Promise<LeadPhoneClear | undefined> {
  const { run, set } = lead.status();
  if (!run) return;
  // The phone never learns about a project that isn't shared, or about the other projects of a larger goal.
  if (set || !shared(run.folder)) return {};
  const { copies, branch } = await lead.closing();
  return {
    clear: token([run.id, run.phase, branch ?? '', copies]), phase: run.phase, ...(branch ? { branch: words(branch, 200) } : {}),
    copies: copies.map(({ task, name, files, more }) => ({ task, name: words(name, 200), ...(files ? { files: files.map(file => words(file, 300)), count: files.length + (more ?? 0) } : {}) })),
  };
}

/** What a phone can start now. Paths stay on the PC. */
export async function leadOffer(lead: LeadStarter, folders: BridgeFolder[]): Promise<LeadPhoneOffer> {
  const { run, picks } = lead.status(), busy = Boolean(run && leadActive(run.phase));
  const projects = folders.map(folder => ({ folder, saved: saved(picks, folder.path) })).sort((a, b) => (b.saved?.at ?? -1) - (a.saved?.at ?? -1));
  const last = busy ? undefined : await lastRun(lead, path => folders.some(folder => folder.path === path));
  return {
    projects: projects.map(({ folder }) => {
      const found = choiceFor(picks, folder.path);
      if (!found) return { folder: folder.id, name: folder.name };
      const { picks: chosen } = found, workers = chosen.models.length ? chosen.models : [chosen];
      const reader = lead.looks ? leadReader([chosen, ...workers]) : undefined;
      return { folder: folder.id, name: folder.name, choice: token(chosen), ...(reader ? { look: model(reader) } : {}),
        use: { lead: model(chosen), workers: workers.map(model), preset: chosen.preset, ...(chosen.localFirst ? { localFirst: true as const } : {}), paid: [chosen, ...workers].some(item => !isLocalProvider(item.provider)), ...(found.own ? {} : { defaults: true as const }) } };
    }),
    ...(busy ? { busy: true as const } : {}), ...(last ? { last } : {}),
    capUsd: { min: fleetLimits.minSpendCapUsd, max: fleetLimits.maxSpendCapUsd }, goalLength: phoneGoalLimit,
  };
}

/** Dictated or typed on several lines, it is still one goal. */
export function phoneGoal(value: string) {
  const goal = value.replace(/\s+/gu, ' ').trim();
  if (!goal || goal.length > phoneGoalLimit) throw new ProtocolError('bad-request', 'Write a goal of up to ' + phoneGoalLimit + ' characters.');
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(goal)) throw new ProtocolError('bad-request', 'This goal has characters that can’t be shown. Type it again.');
  // The goal goes to a model provider, and the phone could not show it with the plan.
  if (phoneText(goal) !== goal) throw new ProtocolError('denied', 'This goal looks like it holds a key or password. Take it out first.');
  return goal;
}

/** Start exactly what the phone showed: this project, these models, this cap, and nothing deleted that wasn't listed. */
export async function startLeadFromPhone(lead: LeadStarter, input: { goal: string; choice: string; capUsd: number; clear?: string; picture?: Buffer }, grant: FleetFolderGrant, shared: (path: string) => boolean) {
  const goal = phoneGoal(input.goal);
  const { run, picks } = lead.status();
  if (run && leadActive(run.phase)) throw new ProtocolError('busy', 'Finish or stop the current run first.');
  const found = choiceFor(picks, grant.path);
  if (!found) throw new ProtocolError('denied', 'Start a goal on the PC first, to choose its models.');
  if (token(found.picks) !== input.choice) throw new ProtocolError('denied', 'The models for this project changed. Look at them again.');
  if (input.picture && !(lead.looks && leadReader([found.picks, ...found.picks.models]))) throw new ProtocolError('denied', 'None of this project’s models can read a screenshot. Send the goal without it, or choose other models on the PC.');
  const last = await lastRun(lead, shared);
  if (last && !last.clear) throw new ProtocolError('denied', 'Clear the last run on the PC first.');
  if (last?.clear !== input.clear) throw new ProtocolError('denied', 'The last run changed. Look at it again.');
  const { models, ...use } = found.picks;
  await lead.startShared({ ...use, ...(models.length ? { models } : {}), goal, folder: found.path, capUsd: input.capUsd }, grant, run?.id, input.picture);
}
