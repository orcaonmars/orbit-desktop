import { useEffect, useRef, useState, type FormEvent } from 'react';
import { presets, type Connection, type LocalProviderKind, type ProviderKind } from '../shared';
import { Icon, Mark, type IconName } from './visuals';

const choices: { kind: ProviderKind; hint: string; icon: IconName }[] = [
  { kind: 'lmstudio', hint: 'Use models loaded in LM Studio on this PC.', icon: 'bolt' },
  { kind: 'ollama', hint: 'Use models you’ve pulled into Ollama.', icon: 'code' },
  { kind: 'google', hint: 'Connect with your own Google AI Studio key.', icon: 'bulb' },
  { kind: 'custom', hint: 'Use an OpenAI-compatible server by URL.', icon: 'gear' },
];

function isLocal(kind: ProviderKind): kind is LocalProviderKind {
  return kind === 'lmstudio' || kind === 'ollama';
}

function setupError(message: string, kind: ProviderKind) {
  if (/rate limited|429/.test(message)) return 'The provider is rate limited or out of quota. Check your quota or try again later.';
  if (/rejected the API key|denied access/.test(message)) return 'The provider rejected access. Check your API key and whether it can use this model.';
  if (/rejected the request \(404\)/.test(message)) return 'The model or endpoint was not found. Check the base URL and the model ID.';
  if (isLocal(kind) && /not listening|nothing is listening|too long|could not reach/i.test(message)) {
    return 'Could not reach ' + presets[kind].label + '. Start its local server and try again.';
  }
  return message;
}

export function Onboarding({ connections, onFinish, onSkip }: {
  connections: Connection[]; onFinish: (connection: Connection) => void; onSkip: () => void;
}) {
  const [step, setStep] = useState(1);
  const [connection, setConnection] = useState<Connection>();
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, [step]);

  async function detect(picked: Connection) {
    const kind = picked.kind;
    setModels([]);
    setError('');
    setBusy('Checking for models…');
    const result = isLocal(kind) ? await window.orbit.probeLocal(kind) : await window.orbit.models(picked, key);
    setBusy('');
    if (!result.ok) { setError(setupError(result.error, kind)); return; }
    setModels(result.value);
    if (!result.value.length) {
      setError(isLocal(kind)
        ? 'No models found. ' + (kind === 'ollama' ? 'Pull a model in Ollama' : 'Load a model in LM Studio') + ', then try again.'
        : 'This server returned no models. Enter a model ID yourself or check the server.');
      return;
    }
    setConnection({ ...picked, model: result.value.includes(picked.model) ? picked.model : result.value[0] });
  }

  function choose(kind: ProviderKind) {
    const picked = connections.find(item => item.kind === kind) ??
      { id: '', kind, name: presets[kind].label, url: presets[kind].url, model: '' };
    setConnection(picked);
    setKey('');
    setModels([]);
    setReply('');
    setError('');
    setStep(2);
    if (isLocal(kind)) void detect(picked);
  }

  function advance(event: FormEvent) {
    event.preventDefault();
    if (!connection || !loaded || busy) return;
    setError('');
    setReply('');
    setStep(3);
  }

  async function test() {
    if (!connection) return;
    setError('');
    setReply('');
    setBusy('Waiting for the model…');
    const result = await window.orbit.testConnection(connection, key);
    setBusy('');
    if (!result.ok) { setError(setupError(result.error, connection.kind)); return; }
    setReply(result.value);
  }

  async function save() {
    if (!connection || !reply) return;
    setError('');
    setBusy('Saving the connection…');
    const result = await window.orbit.saveConnection(connection, key);
    setBusy('');
    if (result.ok) { setKey(''); onFinish(result.value); }
    else setError(result.error);
  }

  async function skip() {
    setBusy('Returning to Orbit…');
    setError('');
    const result = await window.orbit.dismissSetup();
    setBusy('');
    if (result.ok) { setKey(''); onSkip(); }
    else setError(result.error);
  }

  const kind = connection?.kind;
  const local = kind !== undefined && isLocal(kind);
  const loaded = local ? models.includes(connection?.model ?? '') : Boolean(connection?.model.trim());
  const name = connection ? presets[connection.kind].label : '';
  return <main className="onboarding scroll" aria-labelledby="onboard-heading">
    <div className="onboard-content">
      <header className="onboard-heading">
        <span className="onboard-mark"><Mark size={36}/></span>
        <div><p className="onboard-step">Model setup <span aria-hidden="true">·</span> <span>Step {step} of 3</span></p>
          <h1 id="onboard-heading" tabIndex={-1} ref={title}>
            {step === 1 ? 'Choose your provider' : step === 2 ? 'Choose a model' : 'Test your model'}
          </h1>
          <p>{step === 1 ? 'Connect Orbit to a model you can access.' : step === 2 ? 'Select a model from ' + name + '.' : 'Send one short message before saving the connection.'}</p>
        </div>
      </header>
      {step === 1 && <div className="provider-choices">{choices.map(choice => <button type="button" key={choice.kind}
        className="provider-choice" data-provider={choice.kind} disabled={Boolean(busy)} onClick={() => choose(choice.kind)}>
        <span className="section-icon"><Icon name={choice.icon}/></span>
        <span><strong>{choice.kind === 'custom' ? 'Custom OpenAI-compatible' : presets[choice.kind].label}</strong><small>{choice.hint}</small></span>
      </button>)}</div>}
      {step === 2 && connection && <form className="onboard-panel" onSubmit={advance}>
        <div className="form-grid onboard-fields">
          {connection.kind === 'custom' && <label className="wide">Base URL<input type="url" required maxLength={2048}
            placeholder="http://localhost:8000/v1" value={connection.url} disabled={Boolean(busy)}
            onChange={event => { setConnection({ ...connection, url: event.target.value }); setModels([]); setError(''); }}/></label>}
          {local ? <label className="wide">Model<select value={loaded ? connection.model : ''} disabled={Boolean(busy) || !models.length}
            onChange={event => setConnection({ ...connection, model: event.target.value })}>
            <option value="" disabled>{busy ? 'Looking for models…' : 'Choose a model'}</option>
            {models.map(model => <option key={model} value={model}>{model}</option>)}
          </select></label> : <label>Model ID<input required value={connection.model} list="onboard-models" maxLength={256}
            disabled={Boolean(busy)} placeholder="Enter a model ID"
            onChange={event => { setConnection({ ...connection, model: event.target.value }); setError(''); }}/>
            <datalist id="onboard-models">{models.map(model => <option key={model} value={model}/>)}</datalist>
          </label>}
          {!local && <label>API key {kind === 'custom' && '(optional)'}<input type="password" autoComplete="off"
            required={kind === 'google' && !connection.keyMask} maxLength={4096} value={key}
            placeholder={connection.keyMask ? 'Saved key' : 'Enter your API key'} disabled={Boolean(busy)}
            onChange={event => { setKey(event.target.value); setModels([]); setError(''); }}/></label>}
        </div>
        {local && <p className="onboard-endpoint">{connection.url}</p>}
        <div className="form-actions onboard-controls"><button className="secondary" type="button" disabled={Boolean(busy)}
          onClick={() => void detect(connection)}>{local ? 'Refresh models' : 'Load models'}</button>
          <button className="primary" data-next disabled={Boolean(busy) || !loaded}>Continue</button></div>
      </form>}
      {step === 3 && connection && <section className="onboard-panel">
        <div className="onboard-model"><span className="section-icon"><Icon name="bolt"/></span>
          <div><strong>{connection.model}</strong><p>{name}</p></div></div>
        <p className="onboard-prompt">Say hello in one short sentence.</p>
        {reply && <div className="onboard-reply" role="status"><strong>Model reply</strong><p>{reply}</p></div>}
        <div className="form-actions onboard-controls">
          <button type="button" className={reply ? 'secondary' : 'primary'} data-test disabled={Boolean(busy)}
            onClick={() => void test()}>{reply ? 'Run again' : 'Run test'}</button>
          {reply && <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void save()}>Save and start chatting</button>}
        </div>
      </section>}
      {busy && <p className="onboard-status" role="status">{busy}</p>}
      {error && <p className="onboard-status error" role="alert">{error}</p>}
      <footer className="onboard-footer">
        {step > 1 && <button type="button" className="secondary" disabled={Boolean(busy)}
          onClick={() => { setError(''); setReply(''); setStep(step - 1); }}>Back</button>}
        <button type="button" className="setup-later" disabled={Boolean(busy)} onClick={() => void skip()}>Set up later</button>
      </footer>
    </div>
  </main>;
}
