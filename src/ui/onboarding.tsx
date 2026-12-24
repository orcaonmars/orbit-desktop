import * as en from './locales/en';
import { CloudNote } from './cloud-note';
import { interpolate, message as uiText } from './locale';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isLocalProvider, keyPages, keyedConnections, presets, requiresProviderKey, type Connection, type ProviderKind } from '../shared';
import { isCloudModel } from '../cloud-model';
import { OllamaSetup } from './ollama-setup';
import { CodexSignIn } from './codex-sign-in';
import { Icon } from './visuals';

export const setupChoices = [
  { id: 'local', title: en.setup_copy_6, hint: en.setup_copy_7, icon: 'desktop',
    providers: ['ollama', 'lmstudio'] },
  { id: 'key', title: en.setup_copy_4, hint: en.setup_copy_5, icon: 'key',
    providers: keyedConnections },
  { id: 'plan', title: en.setup_copy_2, hint: en.setup_copy_3, icon: 'chat', providers: ['codex'] },
] as const;
type Choice = (typeof setupChoices)[number];

export function setupError(message: string, kind: ProviderKind): { message: string; field?: SetupField } {
  if (/rate limited|hit a limit|429/.test(message)) return { message: uiText(en.setup_copy_8) };
  if (/rejected the API key|turned down the API key|denied access/.test(message)) {
    // Local providers have no API key field here.
    if (isLocalProvider(kind)) return { message: uiText(en.setup_local_access_refused, presets[kind].label), field: 'model' };
    return { message: uiText(en.setup_copy_9), field: 'key' };
  }
  if (/rejected the request \(404\)/.test(message)) {
    return { message: uiText(en.setup_copy_10), field: 'url' };
  }
  if (isLocalProvider(kind) && /not listening|nothing is listening|too long|could not reach/i.test(message)) {
    return { message: uiText(en.setup_copy_11, presets[kind].label) };
  }
  return { message, field: errorField(message) };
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
  if (!local && !connection.model.trim()) return { field: 'model', message: render(en.setup_copy_15) };
  if (!local && requiresProviderKey(connection.kind) && !connection.keyMask && !key.trim()) return { field: 'key', message: render(en.setup_copy_16) };
  return undefined;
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
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [invalid, setInvalid] = useState<SetupField>();
  const title = useRef<HTMLHeadingElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);
  const modelSelect = useRef<HTMLSelectElement>(null);
  const keyField = useRef<HTMLInputElement>(null);
  useEffect(() => { title.current?.focus(); }, [choice]);

  function clearResult() {
    setError('');
    setInvalid(undefined);
    setReply('');
  }

  function loadedModels(list: string[], preferred?: string) {
    clearResult();
    setModels(list);
    if (list.length) setConnection(current => current && ({
      ...current, model: preferred ?? (list.includes(current.model) ? current.model : firstModel(current.kind, list)),
    }));
  }

  function problemAt(message: string, field?: SetupField) {
    setError(message);
    setInvalid(field);
    const input = field === 'url' ? urlField.current : field === 'key' ? keyField.current
      : field === 'model' ? modelSelect.current ?? modelInput.current : undefined;
    requestAnimationFrame(() => input?.focus());
  }

  async function detect(picked: Connection) {
    clearResult();
    setModels([]);
    // Without its key a hosted provider isn't contacted at all, not even for its model list.
    if (requiresProviderKey(picked.kind) && !picked.keyMask && !key.trim()) { problemAt(uiText(en.setup_copy_16), 'key'); return; }
    setBusy(uiText(en.setup_copy_17));
    try {
      const result = isLocalProvider(picked.kind)
        ? await window.orbit.probeLocal(picked.kind) : await window.orbit.models(picked, key);
      if (!result.ok) {
        const problem = setupError(result.error, picked.kind);
        problemAt(problem.message, problem.field);
      } else if (!result.value.length) {
        setError(picked.kind === 'lmstudio' ? uiText(en.setup_copy_18)
          : uiText(en.setup_copy_19));
      } else loadedModels(result.value);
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
    clearResult();
    if (kind === 'lmstudio') void detect(picked);
  }

  const kind = connection?.kind;
  const local = isLocalProvider(kind);
  const loaded = models.includes(connection?.model ?? '');
  const waiting = Boolean(busy);
  const unavailable = waiting || (kind === 'codex' && !signedIn) || (local && !loaded);

  async function test(event?: FormEvent) {
    event?.preventDefault();
    if (!connection || unavailable) return;
    const problem = setupProblem(connection, key, models, uiText);
    if (problem) { problemAt(problem.message, problem.field); return; }
    clearResult();
    setBusy(uiText(en.setup_copy_21));
    try {
      const result = await window.orbit.testConnection(connection, key);
      if (!result.ok) {
        const problem = setupError(result.error, connection.kind);
        problemAt(problem.message, problem.field);
      } else setReply(result.value);
    } catch { setError(uiText(en.setup_copy_22)); }
    finally { setBusy(''); }
  }

  async function save(next?: 'phone') {
    if (!connection || !reply || unavailable) return;
    setError('');
    setBusy(uiText(en.setup_copy_23));
    try {
      const result = await window.orbit.saveConnection(connection, key);
      if (result.ok) { setKey(''); onFinish(result.value, next); }
      else setError(result.error);
    } catch { setError(uiText(en.setup_copy_24)); }
    finally { setBusy(''); }
  }

  async function skip() {
    if (waiting) return;
    setError('');
    setBusy(uiText(en.opening_orbit));
    try {
      const result = await window.orbit.dismissSetup();
      if (result.ok) { setKey(''); onSkip(); }
      else setError(result.error);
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
        <svg className="onboard-track" aria-hidden="true" viewBox="0 0 220 94" fill="none" stroke="currentColor">
          <path d="M6 84a104 76 0 0 1 208 0M24 84a86 62 0 0 1 172 0"/>
          <path d="M41 84a69 48 0 0 1 138 0" strokeDasharray="1 5" strokeWidth="2"/>
          <path d="M0 84h220M24 79v10m172-10v10"/>
          <g stroke="var(--line)" strokeWidth="1.5">
            <path d="M78 84a32 32 0 0 1 64 0z"/>
            <path d="M87 76h46m-40-7h34m-28-7h22"/>
            <circle className="onboard-point" data-step={choice ? 2 : 1} cx="36.46" cy="30.26" r="5"
              stroke={reply ? 'var(--accent)' : 'var(--field-line)'} fill={reply ? 'var(--accent)' : 'var(--bg)'}/>
          </g>
        </svg>
        <div><p className="onboard-step">{uiText(en.welcome_to_orbit)}<span aria-hidden="true">·</span>{uiText(en.step)}{choice ? 2 : 1}{uiText(en.of_2)}</p>
          <h1 id="onboard-heading" tabIndex={-1} ref={title}>{choice ? uiText(choice.title) : uiText(en.how_do_you_want_to_connect)}</h1>
          <p>{reply ? uiText(en.you_re_connected_start_chatting_to_edit_the_example)
            : choice ? uiText(en.send_a_short_greeting_to_test_your_connection_your)
              : uiText(en.you_can_switch_any_time_in_settings)}</p>
        </div>
      </header>
      <div className="onboard-actions">
        {!choice && <div className="provider-choices" role="group" aria-labelledby="onboard-heading">{setupChoices.map(route => <button type="button" key={route.id}
          className="provider-choice" data-route={route.id} disabled={waiting} onClick={() => choose(route)}>
          <span className="section-icon"><Icon name={route.icon}/></span>
          <span><strong>{uiText(route.title)}</strong><small>{uiText(route.hint)}</small></span>
          <Icon name="right" size={18}/>
        </button>)}</div>}
        {choice && connection && <form className="onboard-panel" noValidate onSubmit={event => void test(event)}>
          <div className="form-grid onboard-fields">
            {choice.id !== 'plan' && <label className="wide">{uiText(en.provider)}<select data-provider value={kind} disabled={waiting}
              onChange={event => choose(choice, event.target.value as ProviderKind)}>
              {choice.providers.map(provider => <option key={provider} value={provider}>{presets[provider].label}</option>)}
            </select></label>}
            {kind === 'custom' && <label className="wide">{uiText(en.base_url)}<input type="url" required maxLength={2048}
              placeholder={uiText(en.http_localhost_8000_v1)} value={connection.url} disabled={waiting} ref={urlField} {...problemProps('url')}
              onChange={event => { setConnection({ ...connection, url: event.target.value }); setModels([]); clearResult(); }}/></label>}
            {kind === 'codex' && <CodexSignIn disabled={waiting} onReady={ready => { setSignedIn(ready); clearResult(); }}/>}
            {kind === 'ollama' && <OllamaSetup disabled={waiting} onModels={loadedModels}>{modelField}</OllamaSetup>}
            {local ? kind !== 'ollama' && modelField : kind !== 'codex' && <>
              <label>{uiText(en.model_id)}<input required value={connection.model} list="onboard-models" maxLength={256}
                disabled={waiting} placeholder={uiText(en.enter_a_model_id)} ref={modelInput} {...problemProps('model')}
                onChange={event => { setConnection({ ...connection, model: event.target.value }); clearResult(); }}/>
                <datalist id="onboard-models">{models.map(model => <option key={model} value={model}/>)}</datalist>
              </label>
              <label>{uiText(en.api_key)}{kind === 'custom' && uiText(en.optional)}<input type="password" autoComplete="off"
                required={requiresProviderKey(connection.kind) && !connection.keyMask} maxLength={4096} value={key}
                placeholder={connection.keyMask ? uiText(en.saved_key) : uiText(en.enter_your_api_key)} disabled={waiting} ref={keyField} {...problemProps('key')}
                onChange={event => { setKey(event.target.value); setModels([]); clearResult(); }}/></label>
              {kind && keyPages[kind] && !connection.keyMask && <button type="button" className="key-page" disabled={waiting}
                onClick={() => void window.orbit.openKeyPage(kind)}>{uiText(en.get_an_api_key, presets[kind].label)}</button>}
            </>}
          </div>
          <CloudNote kind={kind} model={connection.model}/>
          {local && !models.length && <p id="onboard-models-reason" className="visually-hidden">{uiText(en.select_an_installed_model_after_the_server_responds)}</p>}
          {reply && <div className="onboard-reply" role="status"><strong><Icon name="check" size={16}/>{uiText(en.connected)}</strong><p>{reply}</p></div>}
          <div className="form-actions onboard-controls">
            {!reply && kind !== 'codex' && kind !== 'ollama' && <button className="secondary" type="button" disabled={waiting}
              onClick={() => void detect(connection)}>{local ? uiText(en.refresh_models) : uiText(en.load_models)}</button>}
            <button className={reply ? 'secondary' : 'primary'} type="submit" data-test disabled={unavailable}>
              {reply ? uiText(en.test_again) : uiText(en.test_connection_5bcf31)}</button>
            {reply && <button type="button" className="secondary" data-pair disabled={unavailable} onClick={() => void save('phone')}>{uiText(en.pair_your_phone)}</button>}
            {reply && <button type="button" className="primary" data-start disabled={unavailable} onClick={() => void save()}>{uiText(en.start_chatting)}</button>}
          </div>
        </form>}
        {busy && <p className="onboard-status" role="status">{busy}</p>}
        {error && <p id="onboard-error" className="onboard-status error" role="alert">{error}</p>}
        {!choice && <p className="muted font-note">{uiText(en.answers_can_be_wrong_double_check_anything_important)}</p>}
        <footer className="onboard-footer">
          {choice && <button type="button" className="secondary" disabled={waiting} onClick={() => {
            setChoice(undefined); setConnection(undefined); setKey(''); setModels([]); clearResult();
          }}>{uiText(en.back)}</button>}
          <button type="button" className="setup-later" disabled={waiting} onClick={() => void skip()}>{uiText(en.skip_setup)}</button>
        </footer>
      </div>
    </div>
  </main>;
}
