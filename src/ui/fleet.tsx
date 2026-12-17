import { externalKey, permissions, type Permission } from '../preferences';
import { useEffect, useRef, useState } from 'react';
import type { ProviderKind } from '../shared';
import { isLocalProvider, presets } from '../shared';
export { formatBudget } from '../fleet-types';
import { dayNames, formatBudget, describeRepeat, fleetLimits, type FleetHealth, type FleetKey, type FleetSchedule, type FleetSnapshot, type FleetTask, type ScheduleRepeat } from '../fleet-types';
import { Icon } from './visuals';
import { moveFocus } from './keyboard';
import { fleetWatch } from '../continuity-status';
import type { McpStatus } from '../main/mcp/registry';
import { FleetPlanEditor } from './fleet-plan';
import { FleetSummary } from './fleet-summary';
import { ErrorNote } from './error-note';

const poolProviders = ['openai', 'anthropic', 'google', 'openrouter', 'custom'] as const;

const healthLabels: Partial<Record<FleetHealth, string>> = {
  stalled: 'Stalled',
  drifting: 'Drifting from the goal',
  looping: 'Repeating itself',
  finished: 'Finished',
};

const keyLabels: Record<FleetKey['state'], string> = {
  ready: 'Ready',
  busy: 'In use',
  cooling: 'Resting',
  disabled: 'Off',
};

/** Tooltips that say what each key state means and what happens next. */
export const keyHints: Partial<Record<FleetKey['state'], string>> = {
  cooling: 'The provider asked Orbit to wait. Orbit uses this key again when the wait ends.',
  disabled: 'Orbit does not use this key. Choose Turn on to use it again.',
};

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function formatWait(ms: number) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 90) return `${seconds} s`;
  return `${Math.ceil(seconds / 60)} min`;
}

/** Remaining time budget for the task row, such as "1 h 20 min left". Empty when the task has no budget. */
/** A calm message when the time budget field holds a value Fleet cannot use. Empty means no limit. */
export function budgetProblem(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const hours = Number(text);
  if (!Number.isFinite(hours) || hours < fleetLimits.minBudgetHours || hours > fleetLimits.maxBudgetHours) {
    return `Enter a time budget from ${fleetLimits.minBudgetHours} to ${fleetLimits.maxBudgetHours} hours, or leave it empty for no limit.`;
  }
  return undefined;
}

/** "Mon 09:00" for a run within the week, with the date for anything further out. */
export function formatRunTime(at: number, now: number): string {
  const date = new Date(at);
  const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (Math.abs(at - now) < 6 * 86_400_000) return date.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + clock;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + clock;
}

const runLabels: Record<FleetSchedule['runs'][number]['result'], string> = { started: 'Started', skipped: 'Skipped', failed: 'Could not start' };

// Stable within each group, so a poll doesn't shuffle peers or change the source snapshot.
function taskPriority(task: FleetTask) {
  if (task.approval || task.question) return 0;
  if (task.status === 'needs-attention') return 1;
  if (task.status === 'running') return 2;
  if (task.status === 'queued' || task.status === 'waiting-key') return 3;
  return task.status === 'paused' ? 4 : 5;
}

function hasTurnLimit(task: FleetTask) {
  return Number.isSafeInteger(task.maxTurns) && task.maxTurns > 0;
}

// A follow-up may run past the limit; the limit is still shown as the owner set it.
function turnCount(task: FleetTask) {
  const used = task.turns.length;
  if (!hasTurnLimit(task)) return `${used} ${used === 1 ? 'turn' : 'turns'} · limit unknown`;
  if (used > task.maxTurns) return `${used} turns · limit ${task.maxTurns}`;
  return `${used} of ${task.maxTurns} ${task.maxTurns === 1 ? 'turn' : 'turns'}`;
}

// This is budget consumption, never an estimate of how close a task is to finishing.
function TurnArc({ task, stale }: { task: FleetTask; stale: boolean }) {
  const limit = hasTurnLimit(task) ? task.maxTurns : undefined;
  const used = limit ? Math.min(task.turns.length, limit) : undefined;
  const fraction = limit && used ? used / limit : 0;
  const icon = task.question ? 'chat' : task.approval ? 'file' : task.status === 'done' ? 'check'
    : task.status === 'running' ? 'bolt' : task.status === 'waiting-key' ? 'key' : task.status === 'stopped' ? 'stop' : 'more';
  return <span className="fleet-turn-arc" role="progressbar" aria-label={'Turn budget used for ' + task.title}
    aria-describedby={`fleet-budget-${task.id}`} aria-valuemin={limit ? 0 : undefined} aria-valuemax={limit} aria-valuenow={used}
    aria-valuetext={(stale ? 'Last update: ' : '') + turnCount(task)}>
    <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.5">
      <circle className="fleet-arc-track" cx="24" cy="24" r="20" strokeDasharray={limit ? undefined : '3 4'}/>
      {fraction > 0 && <>
        <circle className="fleet-arc-value" cx="24" cy="24" r="20" transform="rotate(-90 24 24)" pathLength={100}
          strokeDasharray="100" strokeDashoffset={100 * (1 - fraction)}/>
        <circle className="fleet-arc-tip" cx="24" cy="4" r="3" fill="currentColor" stroke="none"
          transform={`rotate(${360 * fraction} 24 24)`}/>
      </>}
    </svg>
    <Icon name={icon} size={18}/>
  </span>;
}

function excerpt(text: string, limit = 360) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit).trimEnd()}…` : clean;
}

function taskTone(task: FleetTask) {
  if (task.approval || task.question) return 'review';
  if (task.status === 'done') return 'done';
  if (task.status === 'needs-attention' || task.health === 'stalled' || task.health === 'drifting' || task.health === 'looping') return 'warn';
  if (task.status === 'running') return 'live';
  return 'idle';
}

function cardStatus(task: FleetTask, watch: ReturnType<typeof fleetWatch>) {
  if (task.approval) return 'Review requested';
  if (task.question) return 'Question';
  if (task.status === 'queued') return 'Queued';
  if (task.status === 'waiting-key') return 'Waiting for a key';
  if (task.status === 'stopped') return 'Stopped';
  if (task.status === 'running' && watch.label === 'Watching') return 'Running';
  return watch.label;
}

/** What a screen reader hears about a task: its status, or the prompt that waits for an answer. */
export function fleetTaskStatus(task: FleetTask): string {
  if (task.approval) return 'Waiting for your approval';
  if (task.question) return 'Has a question for you';
  return cardStatus(task, fleetWatch(task.status, task.turns.filter(turn => turn.status === 'stalled').length));
}

/** One polite announcement for the tasks whose status changed since the last snapshot. Empty when none changed. */
export function fleetAnnouncement(before: ReadonlyMap<string, string> | undefined, tasks: readonly FleetTask[]): string {
  if (!before) return '';
  return tasks.flatMap(task => {
    const was = before.get(task.id);
    const now = fleetTaskStatus(task);
    return was !== undefined && was !== now ? [`${task.title}: ${now}.`] : [];
  }).join(' ');
}

/** The id of the element that takes focus when a task starts waiting on an answer. */
export function fleetPromptTarget(task: FleetTask): string | undefined {
  if (task.approval) return 'fleet-approval-' + task.id;
  if (task.question) return 'fleet-question-' + task.id;
  return undefined;
}

function promptKey(task: FleetTask) {
  return task.approval ? 'approval:' + task.approval.id : task.question ? 'question:' + task.id + ':' + task.questionRevision : '';
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Keys, concurrency and tasks for the fleet. */
export function Fleet({ close, policy, change, browsePages }: { close: () => void; policy?: Record<string, Permission>; change: (key: string, mode: Permission) => void; browsePages?: boolean }) {
  const [section, setSection] = useState('tasks');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<FleetSnapshot>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<(typeof poolProviders)[number]>('openai');
  const [keysText, setKeysText] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [label, setLabel] = useState('');
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [model, setModel] = useState('');
  const [taskProvider, setTaskProvider] = useState<ProviderKind | 'any'>('any');
  const [maxTurns, setMaxTurns] = useState(40);
  const [budgetHours, setBudgetHours] = useState('');
  const budgetError = budgetProblem(budgetHours);
  const [open, setOpen] = useState<string>();
  const [now, setNow] = useState(Date.now());
  const [folder, setFolder] = useState('');
  const [autonomy, setAutonomy] = useState<'review' | 'auto'>('review');
  const [autoAccepted, setAutoAccepted] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [browse, setBrowse] = useState<'off' | 'ask' | 'allow' | 'read'>('off');
  const [readPage, setReadPage] = useState('');
  const reading = browsePages && browse === 'read' && !folder;
  const needsProvider = taskProvider === 'any' || taskProvider === 'custom';
  const [discarding, setDiscarding] = useState<string>();
  const [repeat, setRepeat] = useState<ScheduleRepeat | 'once'>('once');
  const [time, setTime] = useState('09:00');
  const [day, setDay] = useState(1);
  const [mcp, setMcp] = useState<McpStatus>();
  const [checking, setChecking] = useState<string>();
  const [signingIn, setSigningIn] = useState<string>();
  const [loadError, setLoadError] = useState('');
  /** A calm confirmation, kept apart from errors so success never reads as a problem. */
  const [confirmation, setConfirmation] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [serverError, setServerError] = useState('');
  const [details, setDetails] = useState(false);
  const refreshing = useRef(false);
  const serverRequest = useRef(0);
  const seen = useRef<{ status: Map<string, string>; prompts: Map<string, string> }>();

  async function refreshMcp() {
    const request = ++serverRequest.current;
    try {
      const result = await window.orbit.mcpStatus();
      if (request !== serverRequest.current) return;
      if (result.ok) { setMcp(result.value); setServerError(''); }
      else setServerError(result.error);
    } catch {
      if (request === serverRequest.current) setServerError('Orbit could not load your servers.');
    }
  }

  function apply<T>(result: Result<T>, done?: (value: T) => void) {
    setConfirmation('');
    if (result.ok) { setNotice(''); done?.(result.value); }
    else setNotice(result.error);
  }
  async function refresh() {
    // A slow refresh must not overwrite a newer reply or queue up reads on every tick.
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await window.orbit.fleetSnapshot();
      if (result.ok) { setSnapshot(result.value); setLoadError(''); }
      else setLoadError(result.error);
    } catch {
      setLoadError('Orbit could not refresh Fleet. It will try again.');
    } finally { refreshing.current = false; }
  }
  async function run<T>(work: () => Promise<Result<T>>, done?: (value: T) => void) {
    setBusy(true);
    try { apply(await work(), done); await refresh(); }
    catch { setNotice('Orbit could not confirm the change. Check Fleet before trying again.'); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    void refresh();
    void refreshMcp();
    const poll = setInterval(() => { setNow(Date.now()); void refresh(); }, 1500);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    const before = seen.current;
    seen.current = {
      status: new Map(snapshot.tasks.map(task => [task.id, fleetTaskStatus(task)])),
      prompts: new Map(snapshot.tasks.map(task => [task.id, promptKey(task)])),
    };
    const message = fleetAnnouncement(before?.status, snapshot.tasks);
    if (message) setAnnouncement(message);
    if (!before || section !== 'tasks') return;
    const fresh = snapshot.tasks.find(task => promptKey(task) && before.prompts.get(task.id) !== promptKey(task));
    const target = fresh && fleetPromptTarget(fresh);
    const active = document.activeElement;
    const typing = active instanceof HTMLElement && (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
    if (target && !typing) document.getElementById(target)?.focus();
  }, [snapshot]);

  const runStatus = snapshot?.goalRun;
  const keys = snapshot?.keys ?? [];
  const tasks = [...(snapshot?.tasks ?? [])].sort((a, b) => taskPriority(a) - taskPriority(b));
  const needsYou = tasks.filter(task => taskPriority(task) < 2).length;
  const schedules = snapshot?.schedules ?? [];
  const totals = snapshot?.totals;
  const missing = loadError ? 'Unknown' : '…';
  const providerChoices = [...new Set(keys.map(key => key.provider))];

  return <section className="settings scroll fleet"><div className="page-inner">
    <div className="page-heading">
      <div><h1>Task fleet</h1><p>{section === 'tasks' && tasks.length
        ? 'Questions and approvals come first. Rings show turns used.' : 'See what’s running and what needs your attention.'}</p></div>
      <button className="icon-plain" aria-label="Close fleet" title="Close fleet" onClick={close}><Icon name="close"/></button>
    </div>
    <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
    {notice && <ErrorNote error={notice}/>}
    {confirmation && !notice && <p className="fleet-confirmation" role="status">{confirmation}</p>}
    {loadError && <div className="fleet-recover">
      <ErrorNote error={loadError}/>
      {snapshot && <span>Showing the last update.</span>}
      <button className="secondary" onClick={() => void refresh()}>Try again</button>
    </div>}

    <nav className="fleet-nav" aria-label="Fleet sections" onKeyDown={event => moveFocus(event, 'horizontal')}>
      {Object.entries({ tasks: 'Tasks', schedules: 'Schedules', keys: 'Keys', mcp: 'MCP servers', plan: 'Plan a goal', create: 'New task' }).map(([id, name]) =>
        <button key={id} data-fleet={id} aria-pressed={section === id} onClick={() => setSection(id)}>{name}</button>)}
    </nav>

    {runStatus && <section className="setting-card fleet-plan">
      <p role="status">{runStatus.state === 'running' ? 'Plan · ' + runStatus.completed + ' of ' + runStatus.total + ' complete' :
        runStatus.state === 'complete' ? 'Plan complete. Review the results in Tasks.' :
        runStatus.state === 'interrupted' ? 'A plan was interrupted. Nothing restarted. Check your Git worktrees before starting again.' :
        runStatus.state === 'failed' ? 'The plan stopped. Check task limits, available slots and project folders before trying again.' :
        'Plan stopped. Existing copies have been kept.'}</p>
      {runStatus.goal && <span>{runStatus.goal}</span>}
      {section === 'tasks' && <FleetSummary key={runStatus.id} status={runStatus} tasks={tasks}/>}
      {runStatus.copies && <details>
        <summary>Where are the copies?</summary>
        <p className="fleet-note">Each task has a folder here. Changes stay in the copies, even if the plan stops.</p>
        <code className="fleet-folder-path">{runStatus.copies}</code>
      </details>}
      {runStatus.state === 'running' && runStatus.id && <button className="secondary"
        onClick={() => void run(() => window.orbit.fleetStopGoal(runStatus.id!))}>Stop plan</button>}
    </section>}

    {section === 'keys' && <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="key"/></span><div><h2>Keys</h2>
        <p>Windows encrypts up to {fleetLimits.maxKeys} keys. Orbit switches keys when a provider asks it to wait.</p></div></div>
      {snapshot?.savedKeys?.length ? <ul className="fleet-keys fleet-saved-keys" aria-label="Keys saved in Settings">
        {snapshot.savedKeys.map(saved => <li key={saved.connectionId}>
          <span className="fleet-key-name"><strong>{saved.name}</strong><small>Saved in Settings · {presets[saved.provider].label} · {saved.mask}</small></span>
          <span className="fleet-row-actions"><button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetUseSavedKey(saved.connectionId), () => setConfirmation(`Fleet can now use the key saved for ${saved.name}.`))}>Use in fleet</button></span>
        </li>)}
      </ul> : null}
      <div className="fleet-form">
        <label>Provider
          <select value={provider} onChange={event => setProvider(event.target.value as typeof provider)}>
            {poolProviders.map(item => <option key={item} value={item}>{presets[item].label}</option>)}
          </select>
        </label>
        {provider === 'custom' && <label>API address
          <input value={baseUrl} placeholder="https://example.com/v1" onChange={event => setBaseUrl(event.target.value)}/>
        </label>}
        <label>Name prefix (optional)
          <input value={label} maxLength={40} placeholder={presets[provider].label} onChange={event => setLabel(event.target.value)}/>
        </label>
        <label className="fleet-wide">Keys, one per line
          <textarea rows={4} value={keysText} spellCheck={false} placeholder="Paste keys here. Blank lines are ignored." onChange={event => setKeysText(event.target.value)}/>
        </label>
        <div className="fleet-actions">
          <button className="primary" disabled={busy || !keysText.trim()} onClick={() => void run(() => window.orbit.fleetAddKeys({ provider, text: keysText, baseUrl, label }), result => {
            setKeysText('');
            setConfirmation(`Added ${result.added} ${result.added === 1 ? 'key' : 'keys'}.${result.duplicates ? ` ${result.duplicates} already in the pool.` : ''}${result.rejected ? ` ${result.rejected} lines were skipped.` : ''}`);
          })}>Add keys</button>
        </div>
      </div>
      {!snapshot && !loadError && <p className="fleet-note" role="status">Loading keys…</p>}
      {snapshot && !loadError && keys.length === 0 && <p className="fleet-note">{snapshot.savedKeys?.length ? 'No keys yet. Use a key saved in Settings, or paste keys above and choose Add keys.' : 'No keys yet. Paste one or more keys above, then choose Add keys.'}</p>}
      {keys.length > 0 && <ul className="fleet-keys" aria-label="Saved keys">
        {keys.map(key => <li key={key.id}>
          <span className="fleet-key-name"><strong>{key.label}</strong><small>{presets[key.provider].label} · {key.mask}{key.connectionId ? ' · from Settings' : ''}</small></span>
          <span className={'fleet-pill ' + key.state} title={keyHints[key.state]}>{keyLabels[key.state]}{key.state === 'cooling' && key.cooldownUntil ? ` · ${formatWait(key.cooldownUntil - now)}` : ''}</span>
          <span className="fleet-key-usage">{key.requests} requests · {compact.format(key.tokens)} tokens{key.rateLimits ? ` · ${key.rateLimits} limits` : ''}</span>
          {key.disabledReason && <span className="fleet-key-note">{key.disabledReason}</span>}
          <span className="fleet-row-actions">
            <button className="secondary" aria-label={(key.enabled ? 'Turn off ' : 'Turn on ') + key.label} disabled={busy} onClick={() => void run(() => window.orbit.fleetUpdateKey(key.id, { enabled: !key.enabled }))}>{key.enabled ? 'Turn off' : 'Turn on'}</button>
            <button className="secondary" aria-label={'Remove ' + key.label} disabled={busy || key.state === 'busy'} title={key.state === 'busy' ? 'Stop the task using this key first' : 'Remove this key'} onClick={() => void run(() => window.orbit.fleetRemoveKey(key.id))}>Remove</button>
          </span>
        </li>)}
      </ul>}
      <details className="fleet-options">
        <summary>Concurrency <span>{snapshot ? String(snapshot.concurrency) + ' tasks at once' : missing}</span></summary>
        <label className="fleet-concurrency">Tasks at once
          <input type="range" min={fleetLimits.minConcurrency} max={fleetLimits.maxConcurrency} value={snapshot?.concurrency ?? fleetLimits.defaultConcurrency}
            onChange={event => void run(() => window.orbit.fleetConcurrency(Number(event.target.value)))}/>
          <strong>{snapshot?.concurrency ?? fleetLimits.defaultConcurrency}</strong>
        </label>
      </details>
    </section>}

    <FleetPlanEditor started={() => setSection('tasks')} active={section === 'plan'} slots={loadError ? 0 : snapshot?.concurrency ?? 0}/>

    {section === 'create' && <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="plus"/></span><div><h2>New task</h2>
        <p>{taskProvider === 'codex' ? 'Sign in to ChatGPT in Settings. Use default or enter a model ID.'
          : isLocalProvider(taskProvider) ? `Start ${presets[taskProvider].label} on this computer. No API key is needed.` : 'Choose a model and describe the result you want.'} Add a folder to work with files.</p></div></div>
      <div className="fleet-form">
        <label className="fleet-wide">Goal
          <textarea className="fleet-goal" rows={3} aria-required="true" value={goal} maxLength={fleetLimits.maxGoalLength} placeholder="Review the billing service and summarize any retry issues." onChange={event => setGoal(event.target.value)}/>
        </label>
        <label>Provider
          <select value={taskProvider} onChange={event => {
            const next = event.target.value as ProviderKind | 'any';
            if (next === 'codex' && !model.trim()) setModel('default');
            else if (taskProvider === 'codex' && model === 'default') setModel('');
            setTaskProvider(next);
          }}>
            <option value="any">Any provider with a key</option>
            {providerChoices.map(item => <option key={item} value={item}>{presets[item].label}</option>)}
            <option value="codex">{presets.codex.label}</option>
            <optgroup label="Local servers">
              <option value="lmstudio">{presets.lmstudio.label}</option>
              <option value="ollama">{presets.ollama.label}</option>
            </optgroup>
          </select>
        </label>
        <label>Model
          <input value={model} aria-required="true" placeholder="Model name, as your provider lists it" onChange={event => setModel(event.target.value)}/>
        </label>
        <div className="fleet-wide fleet-folder">
          <span className="fleet-folder-label">Folder <span className="hint">optional. Without one, the task only writes text.</span></span>
          <span className="fleet-folder-row">
            <span className="fleet-folder-path" title={folder}>{folder || 'No folder chosen'}</span>
            <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetPickWorkspace(), value => { if (value) { setFolder(value); setAutoAccepted(false); setBrowse('off'); setReadPage(''); } })}>Choose folder</button>
            {folder && <button className="secondary" disabled={busy} onClick={() => { setFolder(''); setAutoAccepted(false); }}>Clear</button>}
          </span>
        </div>
        {folder && <label className="fleet-wide fleet-choice fleet-separate"><input type="checkbox" checked={separate} onChange={event => setSeparate(event.target.checked)}/>
          <span><strong>Work in a separate copy</strong> <small>Fleet works on a new Git branch in its own checkout, so tasks running side by side never edit the same files. The copy starts from the last commit; uncommitted changes in this folder are not included.</small></span></label>}
        {folder && <fieldset className="fleet-wide fleet-autonomy">
          <legend>When Fleet wants to change files or run a command</legend>
          <label className="fleet-choice"><input type="radio" name="autonomy" checked={autonomy === 'review'} onChange={() => setAutonomy('review')}/>
            <span><strong>Ask me first</strong> <small>Recommended. Each change or command waits for your approval.</small></span></label>
          <label className="fleet-choice"><input type="radio" name="autonomy" checked={autonomy === 'auto'} onChange={() => { setAutonomy('auto'); setAutoAccepted(false); }}/>
            <span><strong>Make changes automatically</strong> <small>Fleet can edit files in this folder. Commands always need your approval.</small></span></label>
          {autonomy === 'auto' && <div className="fleet-warning" role="alert">
            <p>Automatic mode can overwrite files in the folder while you are away. A model can be wrong or follow instructions hidden in the files it reads. Keep backups or use version control, and stop the task if it goes wrong.</p>
            <label className="fleet-choice"><input type="checkbox" checked={autoAccepted} onChange={event => setAutoAccepted(event.target.checked)}/>
              <span>{separate ? 'I understand Fleet will change files in its copy of this folder without asking.' : 'I understand Fleet will change files in this folder without asking.'}</span></label>
          </div>}
        </fieldset>}
        {browsePages && (repeat === 'once' || !folder) && <fieldset className="fleet-wide fleet-autonomy">
          <legend>Web pages</legend>
          <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'off'} onChange={() => setBrowse('off')}/>
            <span><strong>Don't open web pages</strong></span></label>
          {!folder && <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'read'} onChange={() => setBrowse('read')}/>
            <span><strong>Read one public page</strong> <small>{repeat === 'once' ? 'Review the address on this PC first.' : 'Each run waits for a new review on this PC.'} No sign-in, links or clicks.</small></span></label>}
          {reading && <label>Page address
            <input type="url" value={readPage} autoComplete="off" spellCheck={false} maxLength={511} aria-required="true"
              placeholder="https://example.com/news" onChange={event => setReadPage(event.target.value)}/>
            <small>{needsProvider ? 'Choose a specific built-in provider for the page text.' : 'Use a direct https address without a query or fragment.'}</small>
          </label>}
          {repeat === 'once' && <><label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'ask'} onChange={() => setBrowse('ask')}/>
            <span><strong>Open pages, ask me first</strong> <small>Each page, click, typed text and menu choice waits for your approval.</small></span></label>
          <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'allow'} onChange={() => setBrowse('allow')}/>
            <span><strong>Open pages without asking</strong> <small>Fleet can read many pages. Confirm each click, entry or menu choice.</small></span></label></>}
        </fieldset>}
        <details className="fleet-wide fleet-options">
          <summary>Title, limits and schedule
            <span>{budgetError ? 'Check the time budget' : [title.trim(), maxTurns + ' turns',
              budgetHours && budgetHours + ' h', repeat === 'once' ? 'Run once' : describeRepeat({ repeat, time, day })].filter(Boolean).join(' · ')}</span>
          </summary>
          <div className="fleet-form">
            <label className="fleet-wide">Title (optional)
              <input value={title} maxLength={fleetLimits.maxTitleLength} onChange={event => setTitle(event.target.value)}/>
            </label>
            <label>Turn limit
              <input type="number" min={1} max={fleetLimits.maxTurns} value={maxTurns} onChange={event => setMaxTurns(Number(event.target.value))}/>
            </label>
            <label>Time budget in hours (optional)
              <input type="number" min={fleetLimits.minBudgetHours} max={fleetLimits.maxBudgetHours} step={0.1} value={budgetHours}
                placeholder="No limit" aria-invalid={budgetError ? true : undefined} aria-describedby={budgetError ? 'fleet-budget-error' : undefined}
                onChange={event => setBudgetHours(event.target.value)}/>
              {budgetError && <ErrorNote id="fleet-budget-error" error={budgetError}/>}
            </label>
            <div className="fleet-wide fleet-repeat">
              <label>Repeat
                <select value={repeat} onChange={event => {
                  setRepeat(event.target.value as ScheduleRepeat | 'once');
                  if (browse !== 'read') setBrowse('off');
                }}>
                  <option value="once">Run once, now</option>
                  <option value="hourly">Every hour</option>
                  <option value="daily">Every day</option>
                  <option value="weekdays">Every weekday</option>
                  <option value="weekly">Every week</option>
                </select>
              </label>
              {repeat === 'weekly' && <label>Day
                <select value={day} onChange={event => setDay(Number(event.target.value))}>
                  {dayNames.map((name, index) => <option key={name} value={index}>{name}</option>)}
                </select>
              </label>}
              {repeat !== 'once' && <label>{repeat === 'hourly' ? 'Minute past the hour' : 'Time'}
                <input type="time" value={time} required onChange={event => setTime(event.target.value)}/>
              </label>}
              {repeat !== 'once' && <p className="hint fleet-wide">Schedules run while Orbit is open. A run missed while it was closed starts when Orbit opens, if it was due in the last 24 hours. A run is skipped while the previous one is unfinished.</p>}
            </div>
          </div>
        </details>
        <div className="fleet-actions">
          <button className="primary" disabled={busy || Boolean(budgetError) || !goal.trim() || !model.trim() || (reading && (!readPage.trim() || needsProvider)) || (repeat !== 'once' && !time) || (folder !== '' && autonomy === 'auto' && !autoAccepted)} onClick={() => {
            const input = {
              title, goal, model, provider: taskProvider, maxTurns,
              ...(budgetHours.trim() && Number(budgetHours) > 0 ? { budgetHours: Number(budgetHours) } : {}),
              ...(folder ? { workspace: folder, autonomy, confirmedWorkspace: autoAccepted ? folder : undefined, ...(separate ? { separate: true } : {}) } : {}),
              ...(reading ? { readPage: readPage.trim() } : {}),
              ...(browsePages && repeat === 'once' && (browse === 'ask' || browse === 'allow') ? { browse } : {}),
            };
            const done = () => { setBrowse('off'); setReadPage(''); setGoal(''); setTitle(''); setBudgetHours(''); setAutoAccepted(false); setSection(repeat === 'once' ? 'tasks' : 'schedules'); setRepeat('once'); };
            if (repeat === 'once') void run(() => window.orbit.fleetCreateTask(input), done);
            else void run(() => window.orbit.fleetCreateSchedule({ ...input, repeat, time, ...(repeat === 'weekly' ? { day } : {}) }), done);
          }}>{repeat === 'once' ? 'Start task' : 'Save schedule'}</button>
        </div>
      </div>
    </section>}

    {section === 'mcp' && <section className="setting-card fleet-mcp">
      <div className="section-label"><span className="section-icon"><Icon name="code"/></span><div><h2>MCP servers</h2>
        <p>Check starts a local server's program, or opens a new session with an HTTP server. Only check servers you trust. Choose which tools can run in Act.</p></div></div>
      {!mcp && !serverError && <p className="fleet-note" role="status">Loading MCP servers…</p>}
      {serverError && <div className="fleet-recover">
        <ErrorNote error={serverError}/>
        {mcp && <span>Showing the last update.</span>}
        <button className="secondary" onClick={() => void refreshMcp()}>Try again</button>
      </div>}
      {mcp?.problems.map(problem => <ErrorNote key={problem} error={problem}/>)}
      {mcp && !serverError && mcp.servers.length === 0 && mcp.problems.length === 0 && <p className="fleet-note">Add a server to mcp.json in the Orbit data folder, then reopen Fleet. A local server needs a command; an HTTP server needs "type": "http" and an https URL, with optional headers.</p>}
      {mcp && mcp.servers.length > 0 && <ul className="fleet-keys">
        {mcp.servers.map(server => <li key={server.name}>
          <span className="fleet-key-name"><strong>{server.name}</strong><small>{server.transport === 'http' ? 'HTTP · ' : 'Local · '}{server.command}</small></span>
          <span className={'fleet-pill ' + (server.error ? 'disabled' : server.tools ? 'ready' : '')}>{server.signIn === 'needed' && !server.tools ? 'Sign-in needed' : server.error ? 'Failed' : server.tools ? `${server.tools.length} tools` : 'Not checked'}</span>
          <span className="fleet-row-actions">
            <button className="secondary" aria-label={(checking === server.name ? 'Checking ' : 'Check ') + server.name} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
              setChecking(server.name);
              void window.orbit.mcpCheck(server.name, server.revision)
                .then(result => { if (!result.ok) setNotice(result.error); })
                .catch(() => setNotice('Orbit lost contact with the server. Check its status and try again.'))
                .finally(() => { setChecking(undefined); void refreshMcp(); });
            }}>{checking === server.name ? 'Checking' : 'Check'}</button>
            {signingIn === server.name
              ? <button className="secondary" aria-label={'Cancel sign-in to ' + server.name} onClick={() => { void window.orbit.mcpCancelSignIn(server.name); }}>Cancel sign-in</button>
              : server.signIn === 'needed'
                ? <button className="primary" aria-label={'Sign in to ' + server.name} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
                  setSigningIn(server.name);
                  void window.orbit.mcpSignIn(server.name, server.revision)
                    .then(result => { if (!result.ok) setNotice(result.error); })
                    .catch(() => setNotice('Orbit lost contact with the server. Check its status and try again.'))
                    .finally(() => { setSigningIn(undefined); void refreshMcp(); });
                }}>Sign in</button>
                : server.signIn === 'signed-in' && <button className="secondary" aria-label={'Sign out of ' + server.name} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
                  void window.orbit.mcpSignOut(server.name)
                    .then(result => { if (!result.ok) setNotice(result.error); })
                    .catch(() => setNotice('Orbit lost contact with the server. Check its status and try again.'))
                    .finally(() => { void refreshMcp(); });
                }}>Sign out</button>}
          </span>
          {signingIn === server.name && <p className="fleet-note fleet-mcp-error" role="status">Finish signing in to {server.name} in your browser. Orbit checks the server when you come back.</p>}
          {server.signIn === 'needed' && !server.tools && signingIn !== server.name
            ? <p className="fleet-note fleet-mcp-error">{server.name} asks you to sign in. Choose Sign in, then approve Orbit in your browser.</p>
            : server.error && <ErrorNote error={server.error} name={server.name} className="error fleet-mcp-error"/>}
          {server.tools?.map(tool => {
            const key = externalKey(server.name, tool, server.config);
            return <label className="fleet-key-usage tool-rule" key={key}>{tool}
              <select aria-label={server.name + ' · ' + tool} value={policy?.[key] ?? 'ask'} disabled={busy}
                onChange={event => {
                  const mode = event.target.value as Permission;
                  void run(() => window.orbit.externalPolicy(key, mode), () => change(key, mode));
                }}>
                {permissions.map(p => <option value={p} key={p}>{p === 'ask' ? 'Ask first' : p === 'allow' ? 'Always allow' : 'Deny'}</option>)}
              </select></label>;
          })}
        </li>)}
      </ul>}
    </section>}

    {section === 'schedules' && <section className="fleet-tasks fleet-schedules" aria-label="Schedules">
      <div className="section-label"><div><h2>Schedules</h2><p>Each run starts an ordinary fleet task with the same goal, model and folder. Schedules run while Orbit is open.</p></div></div>
      {!snapshot && !loadError && <p className="fleet-note" role="status">Loading schedules…</p>}
      {snapshot && !loadError && !schedules.length && <p className="fleet-note">No schedules yet. Choose New task, pick how often it repeats, then choose Save schedule.</p>}
      {schedules.map(schedule => {
        const last = schedule.runs.at(-1);
        return <article key={schedule.id} className={'fleet-task ' + (schedule.enabled ? 'idle' : 'done')}>
          <header>
            <div className="fleet-task-title"><strong>{schedule.title}</strong>
              <small>{describeRepeat(schedule)} · {schedule.enabled ? 'Next run ' + formatRunTime(schedule.nextRun, now) : 'Off'}</small>
              {schedule.task.readPage && <small>Review on this PC each run: {schedule.task.readPage}</small>}
              <small>{schedule.task.model}{schedule.task.budgetHours ? ` · ${schedule.task.budgetHours} h budget per run` : ''}{schedule.task.workspace ? (schedule.task.separate ? ' · Separate copy of ' : ' · ') + schedule.task.workspace : ''}</small>
            </div>
            <span className="fleet-row-actions">
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, 'run'))}>Run now</button>
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, schedule.enabled ? 'disable' : 'enable'))}>{schedule.enabled ? 'Turn off' : 'Turn on'}</button>
              <button className="secondary" disabled={busy} title="Tasks this schedule started stay in Tasks" onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, 'remove'))}>Remove</button>
            </span>
          </header>
          {last ? <p className={'fleet-run ' + last.result}>Last run {formatRunTime(last.at, now)}: {runLabels[last.result]}{last.note ? '. ' + last.note : '.'}</p>
            : <p className="fleet-run">No runs yet.</p>}
          {schedule.runs.length > 1 && <details className="fleet-runs"><summary>Run history ({schedule.runs.length})</summary>
            <ol>{[...schedule.runs].reverse().map(item => <li key={item.at + item.result}>{formatRunTime(item.at, now)} · {runLabels[item.result]}{item.note ? ' · ' + item.note : ''}</li>)}</ol>
          </details>}
        </article>;
      })}
    </section>}

    {section === 'tasks' && <section className="fleet-tasks" aria-label="Tasks">
      <div className="fleet-list-label">
        <h2>{needsYou ? (needsYou === 1 ? '1 task needs you' : `${needsYou} tasks need you`) : 'Tasks'}</h2>
        <button type="button" className="fleet-details" aria-controls="fleet-totals" aria-expanded={details}
          onClick={() => setDetails(!details)}>Details<Icon name="down" size={15}/></button>
      </div>
      <div className="fleet-summary" id="fleet-totals" role="group" aria-label="Fleet totals" aria-busy={!snapshot && !loadError} hidden={!details}>
        <div className="fleet-capacity">
          {snapshot && <CapacityTrack running={snapshot.totals.running} limit={snapshot.concurrency}/>}
          <Stat label="Running" value={snapshot ? String(snapshot.totals.running) + ' of ' + snapshot.concurrency : missing}/>
        </div>
        <Stat label="Queued" value={totals ? String(totals.queued) : missing}/>
        <Stat label="Keys ready" value={totals ? String(totals.ready) + ' of ' + totals.keys : missing}/>
        <Stat label="Requests" value={totals ? compact.format(totals.requests) : missing}/>
        <Stat label="Tokens" value={totals ? compact.format(totals.tokens) : missing}/>
        <Stat label="Rate limits" value={totals ? compact.format(totals.rateLimits) : missing}/>
      </div>
      {snapshot && !tasks.length && !loadError && <div className="fleet-empty">
        <Icon name="fleet" size={26}/>
        <h2>No tasks yet</h2>
        <p>Choose New task to use a local server or a provider with a key.</p>
      </div>}
      {!snapshot && !loadError && <p className="fleet-note" role="status">Loading tasks…</p>}
      {tasks.length > 0 && <div className="fleet-task-list" role="list" aria-label="Task list">
      {tasks.map(task => {
        const watch = fleetWatch(task.status, task.turns.filter(turn => turn.status === 'stalled').length);
        const draft = promptKey(task);
        const revision = task.questionRevision;
        return <article key={task.id} role="listitem"
        className={'fleet-task ' + taskTone(task)} aria-labelledby={`fleet-task-${task.id}-title fleet-task-${task.id}-status`}>
        <header>
          <div className="fleet-task-title"><span role="heading" aria-level={3} id={`fleet-task-${task.id}-title`} tabIndex={-1}><strong>{task.title}</strong></span>
            <span className="visually-hidden" id={`fleet-task-${task.id}-status`}>{fleetTaskStatus(task)}</span>
            <TurnArc task={task} stale={Boolean(loadError)}/>
            <small className={'watch-status ' + watch.tone} data-watch={watch.label} title={task.approval || task.question ? undefined : watch.detail}>
              <b>{cardStatus(task, watch)}</b>
              <span id={`fleet-budget-${task.id}`}>{task.health !== 'finished' && healthLabels[task.health] ? `${healthLabels[task.health]} · ` : ''}{turnCount(task)}{task.budgetMs ? ` · ${formatBudget(task)}` : ''} · {task.model}</span>
            </small>
            {watch.label === 'Restarted' && <small>{watch.detail}</small>}
          </div>
          <span className="fleet-row-actions">
            {(task.status === 'queued' || task.status === 'waiting-key' || task.status === 'running' && !task.healthNote) && <button className="secondary" aria-label={'Pause ' + task.title} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'pause'))}>Pause</button>}
            {(!task.group || task.status === 'paused') && !task.question && !task.approval && task.turns.length < fleetLimits.maxTurns && (task.status === 'paused' || task.status === 'needs-attention' || task.status === 'stopped') && <button className="primary" aria-label={'Resume ' + task.title} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'resume'))}>Resume</button>}
            {task.status !== 'done' && task.status !== 'stopped' && <button className="secondary" aria-label={'Stop ' + task.title} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'stop'))}>Stop</button>}
            <button className="secondary" aria-label={'Remove ' + task.title} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'remove'))}>Remove</button>
          </span>
        </header>
        {task.group && <p className="fleet-folder-note">Plan task {task.group.number} of {task.group.total} · <code>{task.group.scope}</code> · Stop ends this plan.</p>}
        {task.readPage && !task.approval && <p className="fleet-folder-note">Read only: <code>{task.readPage}</code></p>}
        {task.browse && <p className="fleet-folder-note">{task.browse === 'allow' ? 'Opens pages automatically. Page input waits for approval.' : 'Web pages wait for your approval.'}</p>}
        {task.workspace && !task.worktree && <p className="fleet-folder-note"><code title={task.workspace}>{task.workspace}</code> {task.autonomy === 'auto' ? 'Changes apply automatically.' : 'Changes wait for your approval.'}</p>}
        {task.worktree && <div className="fleet-copy">
          <p className="fleet-folder-note">Separate copy of <code title={task.worktree.source}>{task.worktree.source}</code> on branch <code>{task.worktree.branch}</code>. {task.autonomy === 'auto' ? 'Changes apply automatically.' : 'Changes wait for your approval.'}</p>
          {task.status !== 'running' && task.status !== 'queued' && task.status !== 'waiting-key' && <span className="fleet-row-actions">
            {discarding === task.id ? <>
              <span className="fleet-copy-warning" role="alert">Discard the copy and branch {task.worktree.branch}? Its work is deleted.</span>
              <button className="primary destructive" disabled={busy} onClick={() => void run(() => window.orbit.fleetFinishCopy(task.id, 'discard'), () => setDiscarding(undefined))}>Discard</button>
              <button className="secondary" disabled={busy} onClick={() => setDiscarding(undefined)}>Cancel</button>
            </> : <>
              <button className="secondary" disabled={busy} title="Commit what is left to the branch and remove the copy" onClick={() => void run(() => window.orbit.fleetFinishCopy(task.id, 'keep'))}>Keep as branch</button>
              <button className="secondary" disabled={busy} onClick={() => setDiscarding(task.id)}>Discard copy</button>
            </>}
          </span>}
        </div>}
        {task.question && <form key={draft} className="fleet-approval" onSubmit={event => {
          event.preventDefault();
          if (!revision || !answers[draft]?.trim()) return;
          void run(() => window.orbit.fleetAnswer(task.id, answers[draft], revision), () => setAnswers(old => ({ ...old, [draft]: '' })));
        }}>
          <label>{task.question}<textarea id={`fleet-question-${task.id}`} maxLength={4000} value={answers[draft] ?? ''}
            onChange={event => setAnswers({ ...answers, [draft]: event.target.value })}/></label>
          <button className="primary" disabled={busy || !revision || !answers[draft]?.trim()}>Send answer</button>
        </form>}
        {task.approval && <div className="fleet-approval" role="group" id={`fleet-approval-${task.id}`} tabIndex={-1}
          aria-label={'Approval for ' + task.title}>
          <strong>{task.approval.summary}</strong>
          <pre>{task.approval.detail}</pre>
          <span className="fleet-row-actions">
            <button className="primary" disabled={busy} onClick={() => void run(() => window.orbit.fleetDecide(task.id, task.approval!.id, true))}>{task.readPage ? 'Read and share once' : 'Approve'}</button>
            <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetDecide(task.id, task.approval!.id, false))}>{task.readPage ? 'Decline and stop' : 'Decline'}</button>
          </span>
        </div>}
        {task.healthNote && <p className="fleet-note">{task.healthNote}</p>}
        {task.error && <ErrorNote error={task.error}/>}
        {task.checkpoint && <p className="fleet-checkpoint"><strong>Checkpoint</strong> {excerpt(task.checkpoint, 260)}</p>}
        <div className="fleet-task-tools">
          {!task.question && task.status !== 'done' && task.status !== 'stopped' && <details className="fleet-steer">
            <summary>Add guidance</summary>
            <form onSubmit={event => {
              event.preventDefault();
              void run(() => window.orbit.fleetSteer(task.id, answers['steer:' + task.id]), () => setAnswers(old => ({ ...old, ['steer:' + task.id]: '' })));
            }}>
              <textarea aria-label={'Guidance for ' + task.title} maxLength={2000} rows={2} value={answers['steer:' + task.id] ?? ''}
                placeholder="For example: keep the public API as it is."
                onChange={event => setAnswers({ ...answers, ['steer:' + task.id]: event.target.value })}/>
              <span className="fleet-steer-row"><small>The task reads it at its next step and keeps following it.</small>
                <button className="secondary" disabled={busy || !answers['steer:' + task.id]?.trim() || (task.guidance?.length ?? 0) >= 5}>Send guidance</button></span>
            </form>
          </details>}
          {task.guidance?.length ? <div className="fleet-guidance" role="status"><strong>Waiting for the next step</strong>
            <ul>{task.guidance.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
          <button className="fleet-toggle" aria-controls={open === task.id ? `fleet-task-${task.id}-turns` : undefined} aria-expanded={open === task.id} onClick={() => setOpen(open === task.id ? undefined : task.id)}>
            {open === task.id ? 'Hide turns' : `Show turns (${task.turns.length})`}
          </button>
        </div>
        {open === task.id && <ol className="fleet-turns" id={`fleet-task-${task.id}-turns`} aria-label={'Turns for ' + task.title}>
          {task.turns.length === 0 && <li className="fleet-turn-empty">No turns yet.</li>}
          {task.turns.slice(-12).reverse().map(turn => <li key={turn.index}>
            <span className="fleet-turn-meta">Turn {turn.index} · {turn.keyLabel} · {turn.status === 'done' ? 'Finished' : turn.status === 'stalled' ? 'No response, retried' : 'Failed'}</span>
            {turn.text && <p>{excerpt(turn.text)}</p>}
          </li>)}
        </ol>}
        {open === task.id && task.turns.length > 0 && <button type="button" className="fleet-toggle" onClick={() => document.getElementById(nextTask(tasks, task))?.focus()}>Skip to next task</button>}
      </article>; })}
      </div>}
      <span id="fleet-tasks-end" className="visually-hidden" tabIndex={-1}>End of tasks</span>
      {snapshot && keys.length === 0 && snapshot.savedKeys?.length ? <div className="fleet-offer" role="note">
        <p>{snapshot.savedKeys.length === 1 ? `The key you saved for ${snapshot.savedKeys[0].name} in Settings can run tasks here too.` : 'Keys you saved in Settings can run tasks here too.'}</p>
        {snapshot.savedKeys.length === 1
          ? <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetUseSavedKey(snapshot.savedKeys![0].connectionId),
            () => setConfirmation(`Fleet can now use the key saved for ${snapshot.savedKeys![0].name}.`))}>Use this key</button>
          : <button className="secondary" onClick={() => setSection('keys')}>Choose keys</button>}
      </div> : null}
    </section>}
  </div></section>;
}

function nextTask(tasks: readonly FleetTask[], task: FleetTask) {
  const next = tasks[tasks.indexOf(task) + 1];
  return next ? `fleet-task-${next.id}-title` : 'fleet-tasks-end';
}

/** Only the first arc encodes capacity. The text remains authoritative at every scale. */
function CapacityTrack({ running, limit }: { running: number; limit: number }) {
  const percent = limit > 0 ? Math.min(100, Math.max(0, running / limit * 100)) : 0;
  return <svg className="fleet-track" viewBox="0 0 176 96" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M8 88a80 80 0 0 1 160 0" strokeWidth="4" strokeLinecap="round"/>
    <path d="M17 88a71 71 0 0 1 142 0" strokeWidth="4" strokeDasharray="1 5"/>
    {percent > 0 && <>
      <path d="M8 88a80 80 0 0 1 160 0" stroke="var(--accent)" strokeWidth="4"
        pathLength={100} strokeDasharray={percent + ' 100'} strokeLinecap="round"/>
      <circle cx={8} cy={88} r={5} fill="var(--accent)" stroke="var(--inset)" strokeWidth="2"
        transform={'rotate(' + percent * 1.8 + ' 88 88)'}/>
    </>}
  </svg>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="fleet-stat"><span>{label}</span><strong>{value}</strong></div>;
}
