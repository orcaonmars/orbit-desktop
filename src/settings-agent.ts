import { isCloudModel } from './cloud-model';
import { maxRelayTargets, relayAllows, relayCache, relayDailyUsd, relayRoute, relayTarget, type RelayCarry, type RelayRoute } from './relay';
import { appList } from './app-list';
import { fleetLimits } from './fleet-types';
import { cleanPattern, patternLimits } from './never-run';
import { codeSizes, fontsFor, sanitizeFontName, type FontPrefs } from './preferences';
import { hideSecrets, shareText } from './private-text';
import { quickKeys, snipKeys } from './quick-ask';
import { accentNames, defaultAccent, defaultContinuity, noticeSounds, presets, readingFontNames, stallChoices, themeNames, zoomLevels, type AppData, type Connection } from './shared';

/**
 * What the settings agent may change, and how much each change matters. A model can only name something in this file.
 * Keys, the agent's own switch and level, folder trust, the built-in blocked commands and pairing a phone are left out on purpose:
 * what isn't here can't be proposed, whatever the model answers.
 */
export const settingRisks = ['low', 'medium', 'high'] as const;
export type SettingRisk = typeof settingRisks[number];
/** The highest risk that may be applied without a question. There is no level for high. */
export const autoLevels = ['off', 'low', 'medium'] as const;
export type AutoLevel = typeof autoLevels[number];

/** On or off, one of a few choices, a text, a number, a saved model's id, or several ids or names. null is off. */
export type SettingValue = boolean | number | string | string[] | null;
/** Settings that Pagoda doesn't keep with the others. The main process reads and writes them. */
export const liveSettings = ['fullAutonomy', 'tasksAtOnce', 'language', 'checkUpdates', 'quickAskKey', 'quickAsk', 'snipKey', 'snipToAsk', 'driveTray', 'driveShortcut',
  'phonePort', 'phoneAccess', 'phoneTailnet', 'phoneFleet', 'phoneResults', 'phoneSettings', 'phoneChats'] as const;
export type LiveSetting = typeof liveSettings[number];
export type LiveValues = Partial<Record<LiveSetting, SettingValue>>;

interface Rule {
  /** For the model only. */
  about: string;
  kind: 'toggle' | 'choice' | 'text' | 'model' | 'models' | 'amount' | 'number' | 'names' | 'assistant';
  choices?: readonly (string | number)[];
  /** The smallest and largest whole number. */
  range?: readonly [number, number];
  /** The longest text. */
  longest?: number;
  /** The text or list as Pagoda saves it. Undefined when it can't be used. */
  tidy?(value: string | string[]): string | string[] | undefined;
  read(data: AppData): SettingValue;
  write(data: AppData, value: never): void;
  /** `all` is everything that changes together with this. */
  risk: SettingRisk | ((before: SettingValue, after: SettingValue, data: AppData, all: readonly SettingChange[]) => SettingRisk);
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Ollama can pass a model on to its own servers, so the address alone is not enough. */
export function onThisPc({ kind, model, url }: Pick<Connection, 'kind' | 'model' | 'url'>) {
  if (kind === 'codex' || isCloudModel(kind, model)) return false;
  try { return loopback.has(new URL(url).hostname); } catch { return false; }
}
/** Pagoda can't see a provider's free tier, so a hosted model counts as paid unless its own name says that it is free. */
export function mayCost(connection: Pick<Connection, 'kind' | 'model' | 'url'>) {
  return !onThisPc(connection) && !(connection.kind === 'openrouter' && connection.url === presets.openrouter.url && connection.model.endsWith(':free'));
}

const find = (data: AppData, id: unknown) => data.connections.find(item => item.id === id);
const list = (value: SettingValue) => Array.isArray(value) ? value : [];
/** Turning it on lets something happen that didn't before. Turning it off only takes that away. */
const guarded = (_before: SettingValue, after: SettingValue): SettingRisk => after === true ? 'high' : 'medium';

/** The new model costs money, or sends the chat off this PC, when the one before it didn't. */
function modelRisk(before: SettingValue, after: SettingValue, data: AppData): SettingRisk {
  const from = find(data, before), to = find(data, after);
  if (!to) return 'high';
  return mayCost(to) && !(from && mayCost(from)) || !onThisPc(to) && !(from && !onThisPc(from)) ? 'high' : 'medium';
}

/** Parts of one saved relay. They are checked, saved and put back together, because each only counts along with the others. */
export const relaySettings = ['relay', 'relayAuto', 'relayDailyUsd', 'relayPcOnly', 'relayCarry', 'relayCache'] as const;
export type RelaySetting = typeof relaySettings[number];
export const isRelaySetting = (id: string): id is RelaySetting => (relaySettings as readonly string[]).includes(id);
const relayValues = (route?: RelayRoute) => ({
  relay: route?.order.map(item => item.id) ?? null, relayAuto: Boolean(route?.auto), relayDailyUsd: route?.auto?.dailyUsd ?? null,
  relayPcOnly: Boolean(route?.auto?.pcOnly), relayCarry: route?.carry ?? 'balanced', relayCache: Boolean(route?.cache),
}) satisfies Record<RelaySetting, SettingValue>;

/** Whether the relay switches without a question once these changes are made. */
export function switchesAlone(changes: readonly SettingChange[], data: AppData) {
  const change = changes.find(item => item.setting === 'relayAuto');
  return change ? change.after === true : Boolean(data.relay?.auto);
}

function relayRisk(before: SettingValue, after: SettingValue, data: AppData, all: readonly SettingChange[]): SettingRisk {
  const order = list(after), first = find(data, order[0]), old = list(before), alone = switchesAlone(all, data);
  return order.slice(1).some(id => {
    // A model that was already a fallback here has been agreed to. Being the first choice before isn't the same.
    if (old.slice(1).includes(id) && old[0] === order[0]) return false;
    const next = find(data, id);
    // Nobody looks at what goes to it, so any model outside this PC counts.
    return !next || mayCost(next) || !onThisPc(next) && (alone || Boolean(first && onThisPc(first)));
  }) ? 'high' : 'medium';
}

const unrelated = 'These models can’t follow each other. Choose 2 to 5 saved models at different services, without web search.';
const sameService = 'Two keys at one service can only follow each other when Pagoda switches by itself. Ask for automatic switching too.';
const wrongValue = 'That isn’t a value this setting can have.';

/**
 * The relay after the owner's wishes. What isn't asked for stays as it is, so a new order keeps automatic switching and its daily amount.
 * Turning the relay or automatic switching off drops what depends on it. The card then shows that too.
 */
export function relayAfter(data: AppData, asked: Partial<Record<RelaySetting, SettingValue>>): RelayRoute | undefined {
  const now = relayValues(data.relay), off = relayValues();
  const ids = asked.relay === undefined ? now.relay : asked.relay as string[] | null;
  if (!ids) {
    if (asked.relay === null || relaySettings.every(id => asked[id] === undefined || sameValue(asked[id], off[id]))) return undefined;
    throw new Error('Say which models to switch between first.');
  }
  const auto = asked.relayAuto === undefined ? now.relayAuto : asked.relayAuto === true, daily = asked.relayDailyUsd;
  if (!auto && asked.relayAuto === undefined && (typeof daily === 'number' || asked.relayPcOnly === true)) throw new Error('This only counts when Pagoda switches by itself. Ask for automatic switching too.');
  // A daily amount is for models that cost money, and none of those run on this PC.
  const pcOnly = asked.relayPcOnly === undefined ? typeof daily !== 'number' && now.relayPcOnly : asked.relayPcOnly === true;
  const dailyUsd = asked.relayPcOnly === true ? undefined : daily === undefined ? now.relayDailyUsd ?? undefined : daily as number ?? undefined;
  const own = auto ? { ...(pcOnly ? { pcOnly: true as const } : {}), ...(dailyUsd === undefined ? {} : { dailyUsd }) } : undefined;
  const order = ids.map(id => { const saved = find(data, id); return saved && relayTarget(saved); }), next = order.slice(1);
  if (own && order.every(Boolean) && !next.some(target => relayAllows(own, target!))) throw new Error('Pagoda would have no model to switch to. Add one on this PC, or say how much paid models may cost a day.');
  const cached = next.some(target => relayCache(target));
  if (asked.relayCache === true && !cached) throw new Error(wrongValue);
  const route = relayRoute({ enabled: true, carry: asked.relayCarry ?? now.relayCarry, order,
    ...(cached && (asked.relayCache ?? now.relayCache) ? { cache: true } : {}), ...(own ? { auto: own } : {}) }, data.connections);
  if (!route) {
    // Two keys at one service are two choices only when nobody is asked in between.
    if (!own && relayRoute({ enabled: true, carry: 'balanced', order, auto: { dailyUsd: relayDailyUsd.max } }, data.connections)) throw new Error(sameService);
    throw new Error(unrelated);
  }
  return route;
}
/** One part of the saved relay. The main process writes them all at once. */
const relayPart = (id: RelaySetting, rule: Omit<Rule, 'read' | 'write'>): Rule => ({ ...rule, read: data => relayValues(data.relay)[id], write: () => undefined });
const carries = ['light', 'balanced', 'full'] as const satisfies readonly RelayCarry[];
/** More of each chat goes to the next service. */
export const carriesMore = (before: SettingValue, after: SettingValue) => carries.indexOf(after as RelayCarry) > carries.indexOf(before as RelayCarry);
/** More freedom or more money asks. Without automatic switching there is nothing to allow. */
const widens = (test: (before: SettingValue, after: SettingValue) => boolean): Rule['risk'] => (before, after, data, all) => switchesAlone(all, data) && test(before, after) ? 'high' : 'medium';

const toggle = (key: 'reduceMotion' | 'showThinking' | 'spellcheck' | 'vimKeys' | 'sidebarCollapsed' | 'useMemory' | 'browsePages' | 'approveReads' | 'driveTasks', about: string, risk: Rule['risk']): Rule =>
  ({ about, kind: 'toggle', read: data => Boolean(data[key]), write: (data, value: boolean) => { data[key] = value; }, risk });
const choice = <T extends string | number>(about: string, choices: readonly T[], read: (data: AppData) => T, write: (data: AppData, value: T) => void, risk: SettingRisk = 'low'): Rule =>
  ({ about, kind: 'choice', choices, read, write: write as Rule['write'], risk });

const sidebarDefault = 272;
const continuity = (data: AppData) => data.continuity ?? defaultContinuity;
const personal = (data: AppData) => data.personal ?? { name: '', about: '', reply: '' };
/** Whether Drive could be used in an app that the first list left out. An empty list is the widest one. */
const moreApps = (before: SettingValue, after: SettingValue) => list(before).length > 0 && (!list(after).length || without(list(after), list(before)).length > 0);
const without = <T,>(all: readonly T[], some: readonly T[]) => all.filter(item => !some.includes(item));
/** Kept outside the saved settings, so the main process has the real value. */
const outside = (rule: Omit<Rule, 'read' | 'write'>): Rule => ({ ...rule, read: () => null, write: () => undefined });
const font = (key: 'ui' | 'code', about: string): Rule => ({ about: about + ' Any installed font by its name. Empty means the default.', kind: 'text', longest: 64, tidy: value => value === '' ? '' : sanitizeFontName(value),
  read: data => data.fonts?.[key] ?? '', write: (data, value: string) => { data.fonts = fontsFor({ ...data.fonts, [key]: value }); }, risk: 'low' });
const about = (key: 'name' | 'about', words: string, longest: number): Rule => ({ about: words, kind: 'text', longest, read: data => personal(data)[key], write: (data, value: string) => { data.personal = { ...personal(data), [key]: value }; }, risk: 'medium' });
/** Pagoda drops what isn't an app's name. Here that would save something else than the card shows, so it is refused. */
const apps = (value: string | string[]) => { const list = appList(value); return list.length === value.length ? list : undefined; };
const driveList = (key: 'only' | 'never', about: string, risk: Rule['risk']): Rule => ({ about: about + ' Give the whole list, with what should stay.', kind: 'names', tidy: apps,
  read: data => appList(data.driveApps?.[key]), write: (data, value: string[]) => { data.driveApps = { only: appList(data.driveApps?.only), never: appList(data.driveApps?.never), [key]: value }; }, risk });

const rules = {
  theme: choice('Color theme. dark is called Night, light is called Paper.', Object.keys(themeNames) as (keyof typeof themeNames)[], data => data.theme, (data, value) => { data.theme = value; }),
  accent: choice('Accent color.', Object.keys(accentNames) as (keyof typeof accentNames)[], data => data.accent ?? defaultAccent, (data, value) => { data.accent = value; }),
  readingFont: choice('Typeface of replies.', Object.keys(readingFontNames) as (keyof typeof readingFontNames)[], data => data.readingFont ?? 'sans', (data, value) => { data.readingFont = value; }),
  zoom: choice('Size of all text. 1 is 100%.', zoomLevels, data => data.zoom ?? 1, (data, value) => { data.zoom = value; }),
  noticeSound: choice('When notifications make a sound. background means only while Pagoda is not in front.', noticeSounds, data => data.noticeSound ?? 'never', (data, value) => { data.noticeSound = value; }),
  reduceMotion: toggle('reduceMotion', 'Fewer animations.', 'low'),
  showThinking: toggle('showThinking', 'Show what a model thought before its reply.', 'low'),
  followUps: { about: 'Suggest two follow-up questions under a reply.', kind: 'toggle', read: data => !data.hideFollowUps, write: (data, value: boolean) => { data.hideFollowUps = !value; }, risk: 'low' },
  spellcheck: toggle('spellcheck', 'Underline misspelled words.', 'low'),
  vimKeys: toggle('vimKeys', 'Vim keys in the message box.', 'low'),
  sidebarCollapsed: toggle('sidebarCollapsed', 'Hide the sidebar.', 'low'),
  language: outside({ about: 'Language of Pagoda itself. system follows Windows.', kind: 'choice', choices: ['system', 'en', 'zh-CN'], risk: 'low' }),
  interfaceFont: font('ui', 'Font of buttons, menus and text.'),
  codeFont: font('code', 'Font of code.'),
  codeSize: choice('Size of code in pixels. 0 is the default.', [0, ...codeSizes], data => data.fonts?.codeSize ?? 0, (data, value) => { data.fonts = fontsFor({ ...data.fonts, codeSize: value } satisfies FontPrefs); }),
  sidebarWidth: { about: 'Width of the sidebar in pixels.', kind: 'number', range: [220, 420], read: data => data.sidebarWidth ?? sidebarDefault, write: (data, value: number) => { data.sidebarWidth = value; }, risk: 'low' },
  quickAskKey: outside({ about: 'Shortcut that opens Quick ask.', kind: 'choice', choices: quickKeys, risk: 'low' }),
  quickAsk: outside({ about: 'Quick ask: a small window for one question, opened with a shortcut from any app.', kind: 'toggle', risk: 'low' }),
  snipKey: outside({ about: 'Shortcut of Snip to ask.', kind: 'choice', choices: snipKeys, risk: 'low' }),
  snipToAsk: outside({ about: 'Snip to ask: drag over part of a window and ask about it in Quick ask. Only works while quickAsk is on.', kind: 'toggle', risk: 'medium' }),
  ownName: about('name', 'What models should call the owner, up to 80 characters. Empty means no name.', 80),
  aboutOwner: about('about', 'What every model should know about the owner, up to 1500 characters. Keep what is there unless asked to replace it.', 1500),
  assistant: { about: 'The saved assistant that new chats use. null is none.', kind: 'assistant', read: data => data.activePersona ?? null, write: (data, value: string | null) => { data.activePersona = value ?? undefined; }, risk: 'medium' },
  replyStyle: { about: 'How every model should reply, as an instruction in the owner’s words, up to 1500 characters. Keep what is there unless asked to replace it. Empty means no instruction.',
    kind: 'text', read: data => data.personal?.reply ?? '', write: (data, value: string) => { data.personal = { ...personal(data), reply: value }; }, risk: 'low' },
  modelOrder: { about: 'Order of the saved models in the model menu. Give every model once. This never switches models by itself.', kind: 'models', read: data => data.connections.map(item => item.id),
    write: (data, value: string[]) => { data.connections = value.map(id => find(data, id)!); }, risk: 'low' },
  useMemory: toggle('useMemory', 'Send what Pagoda was asked to remember along with chats.', 'medium'),
  defaultModel: { about: 'The saved model that new chats and tasks use.', kind: 'model', read: data => data.activeConnection ?? null, write: (data, value: string) => { data.activeConnection = value; }, risk: modelRisk },
  relay: relayPart('relay', { about: 'What to use when a model’s service is out of credits, over its limit or down: 2 to 5 saved models in order, the first choice first. null turns it off. This is the setting for “when X runs out, use Y” and “try X first, then Y, then Z”. Every saved model has its own key, so “then my second key” means the saved model with that key.', kind: 'models', risk: relayRisk }),
  relayAuto: relayPart('relayAuto', { about: 'Switch to the next model of relay without asking. false asks before each switch. Needs relay. Set it only when the request says to switch automatically, by itself or without asking.', kind: 'toggle', risk: guarded }),
  relayDailyUsd: relayPart('relayDailyUsd', { about: 'The most that replies after an automatic switch may cost per day. null means no models that can cost money. Needs relayAuto. Never make up an amount.', kind: 'amount',
    risk: widens((before, after) => typeof after === 'number' && !(typeof before === 'number' && before >= after)) }),
  relayPcOnly: relayPart('relayPcOnly', { about: 'Automatic switching only uses models on this PC. Needs relayAuto.', kind: 'toggle', risk: widens((before, after) => before === true && after === false) }),
  relayCarry: relayPart('relayCarry', { about: 'How much of a chat goes to the next model of relay. light is a summary and the last 4 turns, balanced a summary and the last 10, full is everything.', kind: 'choice', choices: carries, risk: widens(carriesMore) }),
  relayCache: relayPart('relayCache', { about: 'Ask Anthropic models in relay to cache the text they get. Can cost extra.', kind: 'toggle', risk: guarded }),
  autoContinue: { about: 'Let Pagoda start a reply again that went silent, and go on when a task stopped early. Can use more of a paid model.', kind: 'toggle', read: data => continuity(data).autoContinue,
    write: (data, value: boolean) => { data.continuity = { ...continuity(data), autoContinue: value }; }, risk: guarded },
  stallSeconds: choice('Seconds without a sign of life before a silent reply is started again.', stallChoices, data => continuity(data).stallSeconds, (data, value) => { data.continuity = { ...continuity(data), stallSeconds: value }; }, 'medium'),
  resendHosted: { about: 'Also send a silent reply again when its model is hosted. It can be billed twice.', kind: 'toggle', read: data => Boolean(data.continuity?.resendHosted),
    write: (data, value: boolean) => { data.continuity = { ...continuity(data), resendHosted: value }; }, risk: guarded },
  approveReads: toggle('approveReads', 'Tasks read files in their own folder without asking.', guarded),
  browsePages: toggle('browsePages', 'Tasks may open public web pages.', guarded),
  driveTasks: toggle('driveTasks', 'Tasks may ask to control apps on this PC with Drive.', guarded),
  driveOnly: driveList('only', 'Drive may only be used in these apps, by name or program file. An empty list means any app that is not refused.', (before, after) =>
    moreApps(before, after) ? 'high' : 'medium'),
  driveNever: driveList('never', 'Drive is never used in these apps, by name or program file.', (before, after) => without(list(before), list(after)).length ? 'high' : 'medium'),
  driveTray: outside({ about: 'Show Drive in the Windows tray.', kind: 'toggle', risk: 'low' }),
  driveShortcut: outside({ about: 'Open Drive settings with Ctrl + Alt + Shift + D.', kind: 'toggle', risk: 'low' }),
  blockedCommands: { about: 'The owner’s own list of commands that tasks may never run. * stands for any text. Give the whole list, with what should stay. The built-in list isn’t shown and can’t be changed here.', kind: 'names',
    tidy: value => { try { const tidied = [...new Set((value as string[]).map(cleanPattern))]; return tidied.length <= patternLimits.count ? tidied : undefined; } catch { return undefined; } },
    read: data => data.neverRun?.patterns ?? [], write: (data, value: string[]) => { data.neverRun = { off: data.neverRun?.off ?? [], patterns: value }; },
    risk: (before, after) => without(list(before), list(after)).length ? 'high' : 'medium' },
  tasksAtOnce: outside({ about: 'How many Fleet tasks run at the same time.', kind: 'number', range: [fleetLimits.minConcurrency, fleetLimits.maxConcurrency],
    risk: (before, after) => Number(after) > Number(before) ? 'high' : 'medium' }),
  checkUpdates: outside({ about: 'Ask GitHub for new versions of Pagoda.', kind: 'toggle', risk: guarded }),
  phonePort: outside({ about: 'Port on which this PC waits for paired phones. A phone that is already paired has to pair again.', kind: 'number', range: [1024, 65_535], risk: 'high' }),
  phoneAccess: outside({ about: 'Let paired phones connect to this PC.', kind: 'toggle', risk: guarded }),
  phoneTailnet: outside({ about: 'Also accept phones on the owner’s Tailscale network.', kind: 'toggle', risk: guarded }),
  phoneFleet: outside({ about: 'Paired phones may control tasks and start Fleet goals.', kind: 'toggle', risk: guarded }),
  phoneResults: outside({ about: 'Paired phones may approve finished Fleet results.', kind: 'toggle', risk: guarded }),
  phoneSettings: outside({ about: 'Paired phones may answer the changes that this settings agent proposes.', kind: 'toggle', risk: guarded }),
  phoneChats: outside({ about: 'Keep chosen chats the same on this PC and paired phones.', kind: 'toggle', risk: guarded }),
  fullAutonomy: { about: 'Fleet’s lead approves plans and edits by itself (Full autonomy).', kind: 'toggle', read: () => null, write: () => undefined, risk: guarded },
} satisfies Record<string, Rule>;

export type SettingId = keyof typeof rules;
export const settingIds = Object.keys(rules) as SettingId[];
const ruleOf = (id: SettingId): Rule => rules[id];
export const settingKind = (id: SettingId) => ruleOf(id).kind;
export const settingChoices = (id: SettingId) => ruleOf(id).choices ?? [];
export const settingRange = (id: SettingId) => ruleOf(id).range ?? [0, 0];
export const settingLongest = (id: SettingId) => ruleOf(id).longest ?? agentLimits.reply;
export const isSettingId = (value: unknown): value is SettingId => typeof value === 'string' && Object.hasOwn(rules, value);
const isLive = (id: SettingId): id is LiveSetting & SettingId => (liveSettings as readonly string[]).includes(id);

export interface SettingChange { setting: SettingId; before: SettingValue; after: SettingValue }
export interface SettingsProposal {
  id: string;
  changes: SettingChange[];
  /** The highest of all its changes. Pagoda works it out; a model never says how risky something is. */
  risk: SettingRisk;
  /** The model's own words, shortened. */
  why?: string;
  /** The relay order changes or more of a chat goes along, and Pagoda switches without asking. */
  alone?: true;
  expires: number;
}
export interface SettingsLogEntry { id: string; at: number; by: 'owner' | 'auto' | 'phone'; changes: SettingChange[]; undone?: number }
/** Kept with the other settings. Off until the owner turns it on. */
export interface SettingsAgentState { on: boolean; auto: AutoLevel; log: SettingsLogEntry[] }

export const agentLimits = { ask: 1000, reply: 1500, why: 160, changes: 20, rows: 30, phoneRows: 11, names: 100, log: 100, proposalMs: 10 * 60_000 } as const;

/** A saved model as the card shows it. Never a key, the end of a key or an address. */
export interface AgentModel { id: string; name: string; provider: string; model: string; here: boolean; paid: boolean }
/** Two keys for one model often have the same name. They are numbered in saved order, so that an order of keys can be told apart. */
function ownNameOf(item: Connection, all: readonly Connection[]) {
  const same = all.filter(other => other.kind === item.kind && other.name === item.name && other.model === item.model);
  return same.length > 1 ? item.name + ' (' + (same.indexOf(item) + 1) + ')' : item.name;
}
export const agentModels = (data: AppData): AgentModel[] => data.connections.map((item, _index, all) => ({ id: item.id, name: ownNameOf(item, all), provider: presets[item.kind].label, model: item.model, here: onThisPc(item), paid: mayCost(item) }));

/** Where to look by hand when the agent can't help. */
export const settingPlaces = ['general', 'models', 'keys', 'approvals', 'appearance', 'personal', 'memory', 'drive', 'about'] as const;
export type SettingPlace = typeof settingPlaces[number];
export type AgentOutcome = { kind: 'proposed' } | { kind: 'applied' | 'undone'; entry: string } | { kind: 'declined' } | { kind: 'same' } | { kind: 'stuck'; settings: SettingId[] } | { kind: 'none'; place?: SettingPlace };
export interface SettingsAgentStatus {
  on: boolean; auto: AutoLevel; busy?: true;
  /** The model that reads the request. Absent when none is saved. */
  asks?: AgentModel;
  models: AgentModel[];
  proposal?: SettingsProposal;
  log: SettingsLogEntry[];
  outcome?: AgentOutcome;
}

export const sameValue = (a: SettingValue, b: SettingValue) => JSON.stringify(a) === JSON.stringify(b);
export const readSetting = (id: SettingId, data: AppData, live: LiveValues): SettingValue => isLive(id) ? live[id] ?? null : ruleOf(id).read(data);
export const isLiveSetting = isLive;
export function writeSetting(id: SettingId, value: SettingValue, data: AppData) { ruleOf(id).write(data, value as never); }

const saved = ['theme', 'accent', 'readingFont', 'zoom', 'noticeSound', 'reduceMotion', 'showThinking', 'hideFollowUps', 'spellcheck', 'vimKeys', 'sidebarCollapsed', 'personal', 'connections', 'useMemory',
  'activeConnection', 'relay', 'continuity', 'approveReads', 'browsePages', 'driveTasks', 'fonts', 'sidebarWidth', 'activePersona', 'quickAsk', 'driveLauncher', 'driveApps', 'neverRun', 'checkUpdates'] as const satisfies readonly (keyof AppData)[];
/** Everything a change can touch, for the window to show. */
export const settingData = (data: AppData): Partial<AppData> => Object.fromEntries(saved.map(key => [key, data[key]]));

/** The value as Pagoda would save it, or a plain reason why it can't. */
export function checkSetting(id: SettingId, value: unknown, data: AppData): SettingValue {
  const { kind, choices, range, tidy } = ruleOf(id);
  if (kind === 'toggle' && typeof value === 'boolean') return value;
  if (kind === 'choice' && choices!.includes(value as string)) return value as string | number;
  if (kind === 'text' && typeof value === 'string' && value.trim().length <= settingLongest(id) && !/[^\P{Cc}\n\t]|\p{Bidi_Control}/u.test(value)) {
    const text = tidy ? tidy(value.trim()) : value.trim();
    if (text !== undefined) return text;
  }
  if (kind === 'number' && Number.isInteger(value) && (value as number) >= range![0] && (value as number) <= range![1]) return value as number;
  if (kind === 'names' && Array.isArray(value) && value.length <= agentLimits.names && value.every(item => typeof item === 'string' && !/[\p{Cc}\p{Cf}]/u.test(item))) {
    const names = tidy!(value);
    if (names !== undefined) return names;
  }
  if (kind === 'assistant' && (value === null || data.personas.some(item => item.name === value))) return value as string | null;
  if (kind === 'model' && find(data, value)) return value as string;
  if (kind === 'amount' && value === null) return null;
  // Whole cents, so the card shows exactly what is saved.
  if (kind === 'amount' && typeof value === 'number' && value >= relayDailyUsd.min && value <= relayDailyUsd.max) return Math.round(value * 100) / 100;
  if (kind === 'models' && value === null && id === 'relay') return null;
  if (kind === 'models' && Array.isArray(value) && value.every(item => find(data, item)) && new Set(value).size === value.length) {
    if (id === 'modelOrder' && value.length === data.connections.length) return value as string[];
    if (id === 'relay') {
      if (value.length >= 2 && value.length <= maxRelayTargets) return value as string[];
      throw new Error(unrelated);
    }
  }
  throw new Error(wrongValue);
}

/** Every row the card has to show for these values, with what depends on them. Settings that stay the same are left out. */
export function planChanges(wanted: readonly Pick<SettingChange, 'setting' | 'after'>[], data: AppData, live: LiveValues): SettingChange[] {
  const changes = wanted.filter(({ setting }) => !isRelaySetting(setting)).map(({ setting, after }) => ({ setting, before: readSetting(setting, data, live), after }));
  const asked = wanted.filter(({ setting }) => isRelaySetting(setting));
  if (asked.length) {
    const now = relayValues(data.relay), next = relayValues(relayAfter(data, relayAsked(asked)));
    changes.push(...relaySettings.map(setting => ({ setting, before: now[setting], after: next[setting] })));
  }
  return changes.filter(({ before, after }) => !sameValue(before, after));
}
export const relayAsked = (changes: readonly Pick<SettingChange, 'setting' | 'after'>[]): Partial<Record<RelaySetting, SettingValue>> =>
  Object.fromEntries(changes.filter(({ setting }) => isRelaySetting(setting)).map(({ setting, after }) => [setting, after]));

export function settingRisk({ setting, before, after }: SettingChange, data: AppData, all: readonly SettingChange[] = []): SettingRisk {
  const { risk } = ruleOf(setting);
  return typeof risk === 'function' ? risk(before, after, data, all) : risk;
}
/** One dangerous change makes the whole proposal dangerous, so nothing can ride along with a harmless one. */
export const highestRisk = (risks: readonly SettingRisk[]) => settingRisks[Math.max(...risks.map(risk => settingRisks.indexOf(risk)))];
export const autoAllows = (level: AutoLevel, risk: SettingRisk) => risk !== 'high' && level !== 'off' && settingRisks.indexOf(risk) <= settingRisks.indexOf(level);

/** What was saved, or the safe start. A damaged level never becomes a wider one. */
export function savedSettingsAgent(value: unknown): SettingsAgentState {
  const saved = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Partial<SettingsAgentState>;
  const plain = (item: unknown): item is SettingValue => item === null || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)
    || typeof item === 'string' && item.length <= agentLimits.reply || Array.isArray(item) && item.length <= 200 && item.every(part => typeof part === 'string' && part.length <= 200);
  const entry = (item: Partial<SettingsLogEntry> | null): item is SettingsLogEntry => Boolean(item) && typeof item!.id === 'string' && item!.id.length <= 64 && Number.isFinite(item!.at) && (item!.by === 'owner' || item!.by === 'auto' || item!.by === 'phone')
    && (item!.undone === undefined || Number.isFinite(item!.undone)) && Array.isArray(item!.changes) && item!.changes.length > 0 && item!.changes.length <= agentLimits.rows
    && item!.changes.every(change => change && isSettingId(change.setting) && plain(change.before) && plain(change.after));
  return { on: saved.on === true, auto: autoLevels.includes(saved.auto as AutoLevel) ? saved.auto as AutoLevel : 'off',
    log: (Array.isArray(saved.log) ? saved.log : []).filter(entry).slice(0, agentLimits.log).map(({ id, at, by, changes, undone }) => ({ id, at, by, changes: changes.map(({ setting, before, after }) => ({ setting, before, after })), ...(undone ? { undone } : {}) })) };
}

/** Something masked, which the model saw in place of the real text. */
export const maskedPart = /\[(?:hidden|path|email|pairing code)\]/i;

/** What only the PC may say yes to: more power for the phone itself, or less of what keeps tasks and Drive in check. */
export const onlyOnPc = ({ setting, before, after }: SettingChange) => setting === 'fullAutonomy' && after === true || setting.startsWith('phone')
  || (setting === 'blockedCommands' || setting === 'driveNever') && without(list(before), list(after)).length > 0
  || setting === 'driveOnly' && moreApps(before, after);

/** The list a model chooses from, with short names for models so that no id or address goes along. */
export function describeSettings(data: AppData, live: LiveValues) {
  const refs = new Map(data.connections.map((item, index) => [item.id, 'm' + (index + 1)] as const));
  const short = (value: SettingValue): SettingValue => Array.isArray(value) ? value.map(id => refs.get(id) ?? '?') : value;
  // An own text can hold a key, an address or a folder. That part never goes to a model.
  const mask = (value: string) => hideSecrets(shareText(value), true);
  const safe = (value: SettingValue): SettingValue => typeof value === 'string' ? mask(value) : Array.isArray(value) ? value.map(mask) : value;
  const clean = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 80);
  return {
    models: agentModels(data).map(item => ({ ref: refs.get(item.id)!, name: clean(item.name), service: item.provider, model: clean(item.model), onThisPc: item.here, canCostMoney: item.paid })),
    settings: settingIds.filter(id => !isLive(id) || live[id] !== undefined).map(id => {
      const { about, kind, choices, range } = ruleOf(id), now = readSetting(id, data, live);
      return { setting: id, about, value: kind === 'toggle' ? 'true or false' : kind === 'choice' ? choices! : kind === 'text' ? 'text' : kind === 'amount' ? 'US dollars from ' + relayDailyUsd.min + ' to ' + relayDailyUsd.max + ', or null' : kind === 'model' ? 'one ref'
          : kind === 'number' ? 'whole number from ' + range![0] + ' to ' + range![1] : kind === 'names' ? 'list of texts' : kind === 'assistant' ? [null, ...data.personas.slice(0, 50).map(item => mask(item.name))] : 'list of refs',
        now: kind === 'model' ? refs.get(String(now)) ?? null : kind === 'models' ? short(now) : safe(now) };
    }),
    /** Back from a short name to the saved model. Anything else stays as it is and is refused by the check. */
    resolve(id: SettingId, value: unknown): unknown {
      const back = (ref: unknown) => [...refs].find(([, name]) => name === ref)?.[0] ?? ref;
      const { kind } = ruleOf(id);
      if (kind === 'model') return back(value);
      if (kind !== 'models' || !Array.isArray(value)) return value;
      const ids = value.map(back);
      // Naming only the first few is enough for an order.
      return id === 'modelOrder' ? [...ids, ...data.connections.map(item => item.id).filter(item => !ids.includes(item))] : ids;
    },
  };
}
