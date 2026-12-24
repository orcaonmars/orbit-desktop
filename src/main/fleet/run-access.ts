import { join } from 'node:path';
import type { AccessBilling, AccessCommands, AccessModel, FleetAccess, FleetAccessRequest } from '../../fleet-access';
import type { LeadModel, LeadRunView } from '../../fleet-lead';
import { spendCapFromUsd, type FleetKey, type FleetTask } from '../../fleet-types';
import { isKeylessProvider, presets, type ProviderKind } from '../../shared';
import { knownElsewhere } from '../ollama-cloud';
import { replyPrice } from './reply-limit';
import { sandboxTemp } from '../sandbox';
import { editsWithoutAsking, fleetToolNames } from './steps';
import { copiesFolder } from './worktree';

export interface AccessContext {
  userData: string;
  platform: string;
  keys: FleetKey[];
  /** Web pages are on in Settings: for the private browser, and for reading one page. */
  browser: boolean;
  reader: boolean;
  /** Full autonomy is on for the next lead run. */
  full: boolean;
  run?: LeadRunView;
}

type Worker = Pick<FleetTask, 'workspace' | 'server' | 'group' | 'autonomy'>;
const writes = (task: Worker, browsing = false) => fleetToolNames(task, browsing).includes('write_file');
/** The worker that the plan or the lead creates for one part. Fleet refuses any other settings for it. */
const member = (lead: boolean, scope = '', readOnly = false): Worker => ({ workspace: scope || '.', autonomy: lead ? 'auto' : 'review',
  group: { id: '', number: 1, total: 1, scope, source: '', commit: '', ...(lead ? { lead: true as const } : {}), ...(readOnly ? { readOnly: true as const } : {}) } });

function billing(provider: ProviderKind, model: string, passedOn: string[] = []): AccessBilling {
  if (provider === 'codex' || provider === 'custom') return provider;
  if (provider === 'ollama') {
    const away = passedOn.includes(model) || knownElsewhere(model);
    return away === undefined ? 'unknown' : away ? 'ollama-cloud' : 'local';
  }
  return provider === 'lmstudio' ? 'local' : 'key';
}

function modelsFor(provider: ProviderKind | 'any', name: string, keys: FleetKey[], passedOn?: string[]): AccessModel[] {
  const model = name.trim();
  if (isKeylessProvider(provider)) return [{ provider, model, billing: billing(provider, model, passedOn) }];
  const usable = keys.filter(key => key.enabled && (provider === 'any' || key.provider === provider));
  if (!usable.length) return [{ ...(provider === 'any' ? {} : { provider }), model, billing: 'no-key' }];
  const places = new Map<string, AccessModel>();
  for (const key of usable) {
    const server = key.provider === 'custom' ? key.baseUrl : undefined;
    const place = places.get(key.provider + ' ' + server);
    if (place) place.keys!++;
    else places.set(key.provider + ' ' + server, { provider: key.provider, model, billing: billing(key.provider, model), keys: 1, ...(server ? { server } : {}) });
  }
  return [...places.values()];
}

type Priced = AccessModel & { own?: Parameters<typeof replyPrice>[2] };
const costs = ({ billing }: AccessModel) => billing !== 'local' && billing !== 'no-key';
/** Whether the most a reply can cost is known before it is sent. */
const known = ({ provider, model, billing, own }: Priced) => billing === 'key' ? replyPrice(provider!, model, own) : undefined;
const limited = (item: Priced) => { const price = known(item); return Boolean(price && !price.open); };
const thinks = (item: Priced) => Boolean(known(item)?.open);
/** Whether a reply's cost will be known, by the rules of turnCostMicros. OpenRouter reports it with each reply. */
const priced = (item: Priced) => item.provider === 'openrouter' || Boolean(known(item));

function capFor(amount: () => number | undefined, models: Priced[], worker?: () => number | undefined): FleetAccess['cap'] {
  const paid = models.filter(costs), names = (list: AccessModel[]) => [...new Set(list.map(item => (item.provider ? presets[item.provider].label + ' · ' : '') + item.model))];
  const hidden = names(paid.filter(thinks)), about = { held: paid.some(limited), open: names(paid.filter(item => !limited(item) && !thinks(item))), ...(hidden.length ? { thinking: hidden } : {}), unpriced: names(paid.filter(item => !priced(item))) };
  try {
    const micros = amount(), workerMicros = worker?.();
    return micros === undefined ? undefined : { micros, ...(workerMicros ? { workerMicros } : {}), ...about };
  } catch { return { micros: 'unknown', ...about }; }
}

/** The lead's own model first, then every model its workers may use. */
function leadModels(lead: LeadModel, list: LeadModel[], keys: FleetKey[], run?: LeadRunView) {
  const all: Priced[] = [];
  const rows = (use: LeadModel) => {
    const found = modelsFor(use.provider, use.model, keys, run?.passedOn);
    // The run saved each worker model's price when it started.
    const own = run?.models.find(item => item.provider === use.provider && item.model === use.model) ?? use;
    all.push(...found.map(item => ({ ...item, own })));
    return found;
  };
  const same = (item: LeadModel) => item.provider === lead.provider && item.model.trim() === lead.model.trim();
  const workers = (own: (item: LeadModel) => boolean) => run ? { workers: run.tasks.filter(task => own(run.models[task.model])).map(task => task.number) } : {};
  const alone = !list.length || list.some(same);
  const others = list.filter((item, index) => !same(item) && list.findIndex(other => other.provider === item.provider && other.model.trim() === item.model.trim()) === index);
  return { all, models: [...rows(lead).map(item => ({ ...item, role: alone ? 'both' as const : 'lead' as const, ...(alone ? workers(same) : {}) })),
    ...others.flatMap(use => rows(use).map(item => ({ ...item, role: 'workers' as const, ...workers(other => other.provider === use.provider && other.model.trim() === use.model.trim()) })))] };
}

/**
 * What a run could reach if it started now. Every value comes from the rule that enforces it, or from a value that
 * test/fleet-run-access.test.ts compares with what a real worker, command or request does.
 */
export function fleetAccess(request: FleetAccessRequest, { userData, platform, keys, browser, reader, full, run }: AccessContext): FleetAccess {
  // Commands start through Windows PowerShell. Nothing else can run them.
  const commands: AccessCommands = platform === 'win32' ? { temp: sandboxTemp(userData) } : 'unavailable';
  if (request.kind === 'task') {
    const { server } = request, where = server && String(server.host) + ':' + String(server.path);
    const task: Worker = { workspace: request.workspace, ...(server ? { server: { host: '', path: '', id: '' } } : {}), autonomy: request.autonomy === 'auto' ? 'auto' : 'review' };
    const browsing = browser && Boolean(request.browse) && request.readPage === undefined;
    const tools = fleetToolNames(task, browsing), copy = Boolean(task.workspace && request.separate);
    const models = modelsFor(request.provider, request.model, keys);
    const cap = capFor(() => spendCapFromUsd(request.spendCapUsd), models);
    return {
      place: !writes(task, browsing) ? 'none' : where ? 'server' : copy ? 'copy' : 'folder',
      ...(writes(task, browsing) ? { path: where ?? (copy ? copiesFolder(userData) : task.workspace), edits: editsWithoutAsking(task) ? 'sensitive' as const : 'ask' as const } : {}),
      commands: !tools.includes('run_command') ? 'none' : where ? 'server' : commands, checks: 'none',
      web: request.readPage !== undefined ? reader ? 'page' : 'off' : tools.includes('browse_page') ? request.browse === 'allow' ? 'open' : 'ask' : 'off',
      ...(cap ? { cap } : {}), models,
    };
  }
  if (request.kind === 'agent') {
    const models: AccessModel[] = [{ model: request.name, billing: 'agent' }], cap = capFor(() => spendCapFromUsd(request.spendCapUsd), models);
    return { agent: request.name, ...(request.key === true ? { agentKey: true as const } : {}), place: 'copy', path: copiesFolder(userData), edits: editsWithoutAsking({ autonomy: request.autonomy === 'auto' ? 'auto' : 'review' }) ? 'sensitive' : 'ask',
      commands: 'none', checks: 'none', web: 'off', ...(cap ? { cap } : {}), models };
  }
  if (request.kind === 'plan') return {
    place: 'worker-copy', path: userData, workers: request.tasks.map(({ name, scope }, index) => ({ number: index + 1, name, scope, writes: writes(member(false, scope)) })),
    edits: editsWithoutAsking(member(false)) ? 'sensitive' : 'ask',
    commands: fleetToolNames(member(false), false).includes('run_command') ? commands : 'none', checks: 'none', web: 'off', models: modelsFor('lmstudio', request.model, keys),
  };
  if (request.kind === 'run' && run?.id !== request.id) throw new Error('This run changed. Check it again.');
  const saved = request.kind === 'run' ? run : undefined;
  const { models, all } = request.kind === 'run' ? leadModels(run!, run!.models, keys, run) : leadModels(request, request.models ?? [], keys);
  const cap = request.kind === 'run' ? capFor(() => run!.capMicros, all, () => run!.workerCapMicros)
    : capFor(() => spendCapFromUsd(request.capUsd), all, () => spendCapFromUsd(request.workerCapUsd));
  return {
    place: 'worker-copy', path: saved ? join(userData, 'fleet-lead-' + saved.id) : userData,
    ...(saved ? { workers: saved.tasks.map(({ number, name, scope, role }) => ({ number, name, scope, writes: writes(member(true, scope, role === 'scout')) })) } : {}),
    // The lead approves the edits that wait when nobody else has to.
    edits: !editsWithoutAsking(member(true)) ? 'ask' : (saved ? saved.full : full) ? 'auto' : 'sensitive',
    commands: fleetToolNames(member(true), false).includes('run_command') ? commands : 'none', checks: commands, web: 'off', ...(cap ? { cap } : {}), models,
  };
}
