import { useEffect, useRef, useState } from 'react';
import { ollamaDownloadUrlFromUserAgent, recommendedOllamaModel, type OllamaProgress, type OllamaStatus } from '../shared';

const labels = {
  checking: 'Checking for Ollama…',
  missing: 'Ollama wasn’t found. Install it, then refresh models.',
  stopped: 'Ollama is installed but not responding. Open Ollama, then refresh models.',
  running: 'Ollama is running on this PC.',
};

export function OllamaSetup({ onModels, disabled }: {
  onModels: (models: string[], preferred?: string) => void; disabled?: boolean;
}) {
  const [status, setStatus] = useState<OllamaStatus>();
  const [progress, setProgress] = useState<OllamaProgress>();
  const [error, setError] = useState('');
  const revision = useRef(0);
  const pulling = useRef(false);
  const changed = useRef(onModels);
  changed.current = onModels;

  async function refresh(pull = false) {
    const id = ++revision.current;
    pulling.current = pull;
    setError('');
    if (pull) setProgress({ phase: 'pulling' }); else setStatus(undefined);
    changed.current([]);
    try {
      const result = await (pull ? window.orbit.ollamaPull() : window.orbit.ollamaStatus());
      if (id !== revision.current) return;
      if (!result.ok) {
        if (pull) changed.current(status?.models ?? []);
        setError(result.error);
        return;
      }
      setStatus(result.value);
      changed.current(result.value.models, pull ? recommendedOllamaModel : undefined);
    } catch {
      if (id === revision.current) {
        if (pull) changed.current(status?.models ?? []);
        setError('Couldn’t check Ollama. Refresh models to try again.');
      }
    } finally {
      if (id === revision.current) {
        pulling.current = false;
        setProgress(undefined);
      }
    }
  }

  useEffect(() => {
    const unsubscribe = window.orbit.onOllamaProgress(value => { if (pulling.current) setProgress(value); });
    void refresh();
    return () => {
      ++revision.current;
      unsubscribe();
      if (pulling.current) void window.orbit.ollamaCancel();
    };
  }, []);
  const canPull = status?.state === 'running' && !status.models.includes(recommendedOllamaModel);
  const message = progress?.phase === 'verifying' ? 'Verifying download…' : progress?.phase === 'ready'
    ? 'Model ready.' : 'Downloading ' + recommendedOllamaModel + (progress?.percent === undefined ? '…' : ' · ' + progress.percent + '%');
  return <div className="wide provider-setup">
    {progress ? <>
      <p className="muted" role="status">{message}</p>
      <progress aria-label="Model download" max={100} value={progress.percent}/>
      <button type="button" className="secondary" onClick={() => void window.orbit.ollamaCancel()}>Cancel download</button>
    </> : <>
      {(!error || status) && <p className="muted" role="status">{labels[status?.state ?? 'checking']}
        {status?.state === 'running' && !status.models.length && ' No models installed yet.'}
        {canPull && ' Recommended: Llama 3.2 (3B).'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions">
        {status?.state === 'missing' && <button type="button" className="secondary" disabled={disabled}
          onClick={() => void window.orbit.ollamaDownload().then(result => {
            if (!result.ok) {
              const url = ollamaDownloadUrlFromUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : '');
              setError(`Visit ${url} to install Ollama.`);
            }
          })}>Download Ollama ↗</button>}
        {canPull && <button type="button" className="primary" data-pull disabled={disabled}
          onClick={() => void refresh(true)}>Get {recommendedOllamaModel} · 2 GB</button>}
        <button type="button" className="secondary" disabled={disabled || (!status && !error)}
          onClick={() => void refresh()}>Refresh models</button>
      </div>
    </>}
  </div>;
}
