import * as en from './locales/en';
import { CloudNote } from './cloud-note';
import { interpolate, message as uiText, translatedSetupIssue } from './locale';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isLocalProvider, keyPages, keyedConnections, presets, recommendedOllamaSize, requiresProviderKey, type Connection, type LocalProviderKind, type ProviderKind, type Reply, type SetupFailure } from '../shared';
import { isCloudModel } from '../cloud-model';
import { normalizeBaseUrl, versionedBaseUrl } from '../base-url';
import { OllamaSetup } from './ollama-setup';
import { CodexSignIn } from './codex-sign-in';
import { Icon, Mark } from './visuals';

export const setupChoices = [
  { id: 'local', title: en.setup_copy_6, hint: en.setup_copy_7, icon: 'star', providers: ['ollama'] },
  { id: 'key', title: en.setup_copy_4, hint: en.setup_copy_5, icon: 'key',
    providers: keyedConnections },
  // Ollama is here too, for someone who runs it and looks for their own model.
  { id: 'pc', title: en.setup_pc, hint: en.setup_pc_hint, icon: 'desktop', providers: ['lmstudio', 'ollama'] },
  { id: 'plan', title: en.setup_copy_2, hint: en.setup_copy_3, icon: 'chat', providers: ['codex'] },
] as const;
type Choice = (typeof setupChoices)[number];

/** `model` is set when a model was tested. Its server had answered by then, so a long wait means that it is still loading. */
export function setupError(problem: string | Omit<SetupFailure, 'ok'>, kind: ProviderKind, model?: string): { message: string; field?: SetupField } {
  const failure = typeof problem === 'string' ? { error: problem } : problem;
  const message = failure.error;
  if (/rate limited|hit a limit|429/.test(message)) return { message: uiText(en.setup_copy_8) };
  if (/rejected the API key|turned down the API key|denied access/.test(message)) {
    // Local providers have no API key field here.
    if (isLocalProvider(kind)) return { message: uiText(en.setup_local_access_refused, presets[kind].label), field: 'model' };
    return { message: uiText(en.setup_copy_9), field: 'key' };
  }
  if (/rejected the request \(404\)/.test(message)) {
    return { message: uiText(en.setup_copy_10), field: 'url' };
  }
  if (isLocalProvider(kind) && model && /too long/i.test(message)) {
    return { message: uiText(en.setup_still_loading, presets[kind].label, model), field: 'model' };
  }
  if (isLocalProvider(kind) && /not listening|nothing is listening|too long|could not reach/i.test(message)) {
    return { message: uiText(en.setup_copy_11, presets[kind].label) };
  }
  return { message: translatedSetupIssue(failure, presets[kind].label), field: errorField(message) };
}

/** The provider answered, but not with a model list. The key and address may still be fine. */
function listMissing(message: string): boolean {
  return /rejected the request \((?:404|405|501)\)|model list/i.test(message);
}

/** The model picked for the person. One that runs on Ollama's servers is only ever their own choice. */
export function firstModel(kind: ProviderKind, models: string[]): string {
  return models.find(model => !isCloudModel(kind, model)) ?? '';
}

export type SetupField = 'url' | 'model' | 'key';

/** The first field that prevents a connection test, in the order the fields appear, with the message to show. */
export function setupProblem(connection: Connection, key: string, models: string[], render: typeof uiText = (text, ...args) => interpolate(text, args)): { field: SetupField; message: string } | undefined {
  const local = isLocalProvider(connection.kind);
  if (connection.kind === 'custom' && !connection.url.trim()) return { field: 'url', message: render(en.setup_copy_12) };
  if (local && !models.includes(connection.model)) {
    return { field: 'model', message: models.length ? render(en.setup_copy_13) : render(en.setup_copy_14, presets[connection.kind].label) };
  }
  if (!local && requiresProviderKey(connection.kind) && !connection.keyMask && !key.trim()) return { field: 'key', message: render(en.setup_copy_16) };
  if (!local && !connection.model.trim()) return { field: 'model', message: models.length ? render(en.setup_copy_13) : render(en.setup_copy_15) };
  return undefined;
}

export type FoundServer = { kind: LocalProviderKind; count: number };

/** Local model servers that answer on this PC and have a model that runs here. Asked once, when setup opens. */
export async function findLocalServers(probe: (kind: LocalProviderKind) => Promise<Reply<string[]>>): Promise<FoundServer[]> {
  const found = await Promise.all((['ollama', 'lmstudio'] as const).map(async kind => {
    const reply = await probe(kind).catch(() => undefined);
    return { kind, count: reply?.ok ? reply.value.filter(model => !isCloudModel(kind, model)).length : 0 };
  }));
  return found.filter(server => server.count > 0);
}

/** A made-up answer, so a person can see what Pagoda does before choosing a model. It asks none and says so. */
function Example() {
  return <details className="onboard-example">
    <summary>{uiText(en.setup_example_see)}</summary>
    <div>
      <p className="muted">{uiText(en.setup_example_label)}</p>
      <p className="onboard-question">{uiText(en.setup_example_question)}</p>
      <p><strong>{uiText(en.setup_example_total)}</strong></p>
      <ul><li>{uiText(en.setup_example_1)}</li><li>{uiText(en.setup_example_2)}</li><li>{uiText(en.setup_example_3)}</li></ul>
      <p className="muted">{uiText(en.setup_example_check)}</p>
    </div>
  </details>;
}

function errorField(message: string): SetupField | undefined {
  if (/API key|rejected access/i.test(message)) return 'key';
  if (/base URL|endpoint/i.test(message)) return 'url';
  return undefined;
}

export function Onboarding({ connections, onFinish, onSkip }: {
  connections: Connection[]; onFinish: (connection: Connection, next?: 'phone') => void; onSkip: () => void;
}) {
  const [choice, setChoice] = useState<Choice>();
  const [connection, setConnection] = useState<Connection>();
  const [signedIn, setSignedIn] = useState(false);
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  /** A model test is running. It can take a while, so the person can still leave. */
  const [testing, setTesting] = useState(false);
  const attempt = useRef(0);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [invalid, setInvalid] = useState<SetupField>();
  const [found, setFound] = useState<FoundServer[]>([]);
  // The provider gave no list, so the model is typed.
  const [typed, setTyped] = useState(false);
  // The field to focus once it is drawn and enabled. A new object each time, so the same field can be asked for twice.
  const [target, setTarget] = useState<{ field: SetupField }>();
  const title = useRef<HTMLHeadingElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);
  const modelSelect = useRef<HTMLSelectElement>(null);
  const keyField = useRef<HTMLInputElement>(null);
  useEffect(() => { title.current?.focus(); }, [choice]);
  useEffect(() => {
    const input = target?.field === 'url' ? urlField.current : target?.field === 'key' ? keyField.current
      : target ? modelSelect.current ?? modelInput.current : undefined;
    input?.focus();
  }, [target]);
  useEffect(() => {
    let open = true;
    void findLocalServers(kind => window.orbit.probeLocal(kind)).then(servers => { if (open) setFound(servers); });
    return () => { open = false; };
  }, []);

  useEffect(() => () => { attempt.current++; }, []);

  function clearResult() {
    setError('');
    setInvalid(undefined);
    setReply('');
  }

  function loadedModels(list: string[], preferred?: string) {
    clearResult();
    setModels(list);
    if (list.length) setConnection(current => current && ({
      // A hosted list is in no useful order and may cost money, so nothing is picked from it.
      ...current, model: preferred ?? (list.includes(current.model) ? current.model : isLocalProvider(current.kind) ? firstModel(current.kind, list) : ''),
    }));
  }

  function problemAt(message: string, field?: SetupField) {
    setError(message);
    setInvalid(field);
    if (field) setTarget({ field });
  }

  /** The connection with its address tidied up, in the field too. */
  function tidied(picked: Connection): Connection {
    const url = picked.kind === 'custom' ? normalizeBaseUrl(picked.url) : picked.url;
    if (url === picked.url) return picked;
    const next = { ...picked, url };
    setConnection(next);
    return next;
  }

  async function detect(from: Connection) {
    const picked = tidied(from), hosted = !isLocalProvider(picked.kind);
    clearResult();
    setModels([]);
    setTyped(false);
    if (picked.kind === 'custom' && !picked.url) { problemAt(uiText(en.setup_copy_12), 'url'); return; }
    // Without its key a hosted provider isn't contacted at all, not even for its model list.
    if (requiresProviderKey(picked.kind) && !picked.keyMask && !key.trim()) { problemAt(uiText(en.setup_copy_16), 'key'); return; }
    setBusy(uiText(en.setup_copy_17));
    try {
      const result = isLocalProvider(picked.kind)
        ? await window.orbit.probeLocal(picked.kind) : await window.orbit.models(picked, key);
      if (!result.ok) {
        if (hosted && listMissing(result.error) && !(picked.kind === 'custom' && versionedBaseUrl(picked.url))) {
          setTyped(true);
          problemAt(uiText(en.setup_no_model_list), 'model');
          return;
        }
        const problem = setupError(result, picked.kind);
        problemAt(problem.message, problem.field);
      } else if (!result.value.length) {
        setTyped(hosted);
        problemAt(picked.kind === 'lmstudio' ? uiText(en.setup_copy_18) : uiText(en.setup_copy_19), hosted ? 'model' : undefined);
      } else {
        loadedModels(result.value);
        if (hosted) setTarget({ field: 'model' });
      }
    } catch { setError(uiText(en.setup_copy_20)); }
    finally { setBusy(''); }
  }

  function choose(route: Choice, kind: ProviderKind = route.providers[0]) {
    const picked = connections.find(item => item.kind === kind) ??
      { id: '', kind, name: presets[kind].label, url: presets[kind].url, model: kind === 'codex' ? 'default' : '' };
    setChoice(route);
    setConnection(picked);
    setSignedIn(false);
    setKey('');
    setModels([]);
    setTyped(false);
    clearResult();
    if (kind === 'lmstudio') void detect(picked);
  }

  const kind = connection?.kind;
  const local = isLocalProvider(kind);
  const loaded = models.includes(connection?.model ?? '');
  const waiting = Boolean(busy);
  // Said on the choice itself, so nothing moves under the pointer when the answer comes in.
  const offers = found.map(({ kind, count }) => ({ route: kind === 'ollama' ? 'local' : 'pc',
    text: count === 1 ? uiText(en.setup_found_one, presets[kind].label) : uiText(en.setup_found, presets[kind].label, count) }));
  // A key or an address comes first: the model is asked for once the provider has answered.
  const unchecked = Boolean(connection) && !local && kind !== 'codex' && !connection?.model && !models.length && !typed;
  const versioned = kind === 'custom' && connection?.url ? versionedBaseUrl(connection.url) : undefined;
  const unavailable = waiting || (kind === 'codex' && !signedIn) || (local && !loaded);

  async function test(event?: FormEvent) {
    event?.preventDefault();
    if (!connection || unavailable) return;
    if (unchecked) { await detect(connection); return; }
    const picked = tidied(connection);
    const problem = setupProblem(picked, key, models, uiText);
    if (problem) { problemAt(problem.message, problem.field); return; }
    await ask(picked);
  }

  /** True once the model has answered. */
  async function ask(picked: Connection): Promise<boolean> {
    const own = ++attempt.current, current = () => own === attempt.current;
    clearResult();
    setBusy(uiText(en.setup_copy_21));
    setTesting(true);
    const slow = isLocalProvider(picked.kind)
      ? setTimeout(() => { if (current()) setBusy(uiText(en.setup_loading_model, picked.model)); }, 5000) : undefined;
    try {
      const result = await window.orbit.testConnection(picked, key);
      if (!current()) return false;
      if (result.ok) { setReply(result.value); return true; }
      const problem = setupError(result, picked.kind, picked.model);
      problemAt(problem.message, problem.field);
    } catch { if (current()) setError(uiText(en.setup_copy_22)); }
    finally {
      clearTimeout(slow);
      if (current()) { setBusy(''); setTesting(false); }
    }
    return false;
  }

  /** The person asked for this model, so the rest needs no more clicks: one test, then the chat. */
  async function begin(model: string) {
    if (!connection) return;
    const picked = { ...connection, model };
    if (await ask(picked)) await keep(picked);
  }

  function leaveTest() {
    attempt.current++;
    setTesting(false);
    setBusy('');
  }

  async function save(next?: 'phone') {
    if (connection && reply && !unavailable) await keep(connection, next);
  }

  async function keep(picked: Connection, next?: 'phone') {
    setError('');
    setBusy(uiText(en.setup_copy_23));
    try {
      const result = await window.orbit.saveConnection(picked, key);
      if (result.ok) { setKey(''); onFinish(result.value, next); }
      else setError(translatedSetupIssue(result, presets[picked.kind].label));
    } catch { setError(uiText(en.setup_copy_24)); }
    finally { setBusy(''); }
  }

  async function skip() {
    if (waiting && !testing) return;
    leaveTest();
    setError('');
    setBusy(uiText(en.opening_orbit));
    try {
      const result = await window.orbit.dismissSetup();
      if (result.ok) { setKey(''); onSkip(); }
      else setError(translatedSetupIssue(result));
    } catch { setError(uiText(en.setup_copy_26)); }
    finally { setBusy(''); }
  }

  const problemProps = (field: SetupField) => invalid === field && error
    ? { 'aria-invalid': true as const, 'aria-describedby': 'onboard-error' } : {};
  const modelField = connection && <label className="wide">{uiText(en.model)}<select value={loaded ? connection.model : ''} disabled={waiting || !models.length}
    ref={modelSelect} {...problemProps('model')} aria-describedby={!models.length ? 'onboard-models-reason' : undefined}
    onChange={event => { setConnection({ ...connection, model: event.target.value }); clearResult(); }}>
    <option value="" disabled>{waiting ? uiText(en.looking_for_models) : models.length ? uiText(en.choose_a_model) : uiText(en.no_model_selected)}</option>
    {models.map(model => <option key={model} value={model}>{model}</option>)}
  </select></label>;
  return <main className="onboarding scroll" aria-labelledby="onboard-heading">
    <div className="onboard-content">
      <header className="onboard-heading">
        <Mark size={48}/>
        <div><p className="onboard-step">{uiText(en.welcome_to_orbit)} <span aria-hidden="true">·</span> {uiText(en.step_of, choice ? 2 : 1, 2)}</p>
          <h1 id="onboard-heading" tabIndex={-1} ref={title}>{choice ? uiText(choice.title) : uiText(en.how_do_you_want_to_connect)}</h1>
          <p>{reply ? uiText(en.you_re_connected_start_chatting_to_edit_the_example)
            : choice ? uiText(en.send_a_short_greeting_to_test_your_connection_your)
              : uiText(en.setup_local_free)}</p>
        </div>
      </header>
      <div className="onboard-actions">
        {!choice && <div className="provider-choices" role="group" aria-labelledby="onboard-heading">{setupChoices.map(route => <button type="button" key={route.id}
          className="provider-choice" data-route={route.id} disabled={waiting} onClick={() => choose(route)}>
          <span className="section-icon"><Icon name={route.icon}/></span>
          <span><strong>{uiText(route.title)}</strong><small>{offers.find(offer => offer.route === route.id)?.text ?? uiText(route.hint, recommendedOllamaSize)}</small></span>
          <Icon name="right" size={18}/>
        </button>)}</div>}
        {choice && connection && <form className="onboard-panel" noValidate onSubmit={event => void test(event)}>
          <div className="form-grid onboard-fields">
            {choice.providers.length > 1 && <label className="wide">{uiText(en.provider)}<select data-provider value={kind} disabled={waiting}
              onChange={event => choose(choice, event.target.value as ProviderKind)}>
              {choice.providers.map(provider => <option key={provider} value={provider}>{presets[provider].label}</option>)}
            </select></label>}
            {kind === 'custom' && <label className="wide">{uiText(en.base_url)}<input type="url" required maxLength={2048}
              placeholder={uiText(en.http_localhost_8000_v1)} value={connection.url} disabled={waiting} ref={urlField} {...problemProps('url')}
              onBlur={() => tidied(connection)}
              onChange={event => { setConnection({ ...connection, url: event.target.value }); setModels([]); setTyped(false); clearResult(); }}/></label>}
            {versioned && <p className="wide muted">{uiText(en.setup_add_version)} <button type="button" className="key-page" disabled={waiting}
              onClick={() => { setConnection({ ...connection, url: versioned }); setModels([]); setTyped(false); clearResult(); }}>{uiText(en.fleet_lead_raise_use, versioned)}</button></p>}
            {kind === 'codex' && <CodexSignIn disabled={waiting} onReady={ready => { setSignedIn(ready); clearResult(); }}/>}
            {kind === 'ollama' && <OllamaSetup disabled={waiting} onModels={(list, preferred) => {
              loadedModels(list, preferred);
              if (preferred) void begin(preferred);
            }}>{modelField}</OllamaSetup>}
            {local ? kind !== 'ollama' && modelField : kind !== 'codex' && <>
              <label className="wide">{uiText(kind === 'custom' ? en.api_key_optional : en.api_key)}<input type="password" autoComplete="off"
                required={requiresProviderKey(connection.kind) && !connection.keyMask} maxLength={4096} value={key}
                placeholder={connection.keyMask ? uiText(en.saved_key) : uiText(en.enter_your_api_key)} disabled={waiting} ref={keyField} {...problemProps('key')}
                onChange={event => { setKey(event.target.value); setModels([]); setTyped(false); clearResult(); }}/></label>
              {kind && keyPages[kind] && !connection.keyMask && <button type="button" className="key-page" disabled={waiting}
                onClick={() => void window.orbit.openKeyPage(kind)}>{uiText(en.get_an_api_key, presets[kind].label)}</button>}
              {models.length > 0 ? modelField : !unchecked && <label className="wide">{uiText(en.model_id)}<input required value={connection.model} maxLength={256}
                disabled={waiting} placeholder={uiText(en.enter_a_model_id)} ref={modelInput} {...problemProps('model')}
                onChange={event => { setTyped(true); setConnection({ ...connection, model: event.target.value }); clearResult(); }}/></label>}
            </>}
          </div>
          <CloudNote kind={kind} model={connection.model}/>
          {local && !models.length && <p id="onboard-models-reason" className="visually-hidden">{uiText(en.select_an_installed_model_after_the_server_responds)}</p>}
          {reply && <div className="onboard-reply" role="status"><strong><Icon name="check" size={16}/>{uiText(en.connected)}</strong><p>{reply}</p></div>}
          <div className="form-actions onboard-controls">
            {!reply && kind !== 'codex' && kind !== 'ollama' && !unchecked && (local || !models.length) && <button className="secondary" type="button" disabled={waiting}
              onClick={() => void detect(connection)}>{local ? uiText(en.refresh_models) : uiText(en.load_models)}</button>}
            <button className={reply ? 'secondary' : 'primary'} type="submit" data-test disabled={unavailable}>
              {reply ? uiText(en.test_again) : unchecked ? uiText(kind === 'custom' ? en.setup_find_models : en.setup_check_key) : uiText(en.test_connection)}</button>
            {reply && <button type="button" className="secondary" data-pair disabled={unavailable} onClick={() => void save('phone')}>{uiText(en.pair_your_phone)}</button>}
            {reply && <button type="button" className="primary" data-start disabled={unavailable} onClick={() => void save()}>{uiText(en.start_chatting)}</button>}
          </div>
        </form>}
        {busy && <p className="onboard-status" role="status">{busy}</p>}
        {error && <p id="onboard-error" className="onboard-status error" role="alert">{error}</p>}
        {!choice && <p className="visually-hidden" role="status">{offers.map(offer => offer.text).join(' ')}</p>}
        {!choice && <Example/>}
        {!choice && <p className="muted onboard-note">{uiText(en.answers_can_be_wrong_double_check_anything_important)} <button type="button" className="key-page"
          onClick={() => void window.orbit.openPrivacy()}>{uiText(en.privacy)}</button></p>}
        <footer className="onboard-footer">
          {choice && <button type="button" className="secondary" disabled={waiting && !testing} onClick={() => {
            leaveTest();
            setChoice(undefined); setConnection(undefined); setKey(''); setModels([]); setTyped(false); clearResult();
          }}>{uiText(en.back)}</button>}
          <button type="button" className="setup-later" disabled={waiting && !testing} onClick={() => void skip()}>{uiText(en.skip_setup)}</button>
        </footer>
      </div>
    </div>
  </main>;
}
