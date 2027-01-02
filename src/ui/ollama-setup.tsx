import * as en from './locales/en';
import { message as uiText, translatedSetupIssue } from './locale';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { recommendedOllamaModel, recommendedOllamaSize, type OllamaProgress, type OllamaStatus, type Reply } from '../shared';
import { ollamaDownloadUrl } from '../ollama-download';

export async function openOllamaDownload(
  download: () => Promise<Reply<void>>,
  onError: (message: string) => void,
): Promise<void> {
  // A disconnected desktop channel rejects instead of returning a failed reply.
  const opened = await download().then(result => result.ok, () => false);
  if (!opened) onError(uiText(en.ollama_install_fallback, ollamaDownloadUrl()));
}

const labels = {
  checking: en.ollama_checking,
  missing: en.ollama_missing,
  stopped: en.ollama_stopped,
  running: en.ollama_running,
} as const;

/** What Ollama is doing, then the caller's model field with Refresh models in the same group, so the two never drift apart. */
export function OllamaSetup({ onModels, disabled, children }: {
  onModels: (models: string[], preferred?: string) => void; disabled?: boolean; children?: ReactNode;
}) {
  const [status, setStatus] = useState<OllamaStatus>();
  const [progress, setProgress] = useState<OllamaProgress>();
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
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
        setError(translatedSetupIssue(result, 'Ollama'));
        return;
      }
      setStatus(result.value);
      changed.current(result.value.models, pull ? recommendedOllamaModel : undefined);
    } catch {
      if (id === revision.current) {
        if (pull) changed.current(status?.models ?? []);
        setError(uiText(en.ollama_check_failed));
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
  async function start() {
    const id = ++revision.current;
    setError('');
    setStarting(true);
    const result = await window.orbit.ollamaStart().catch(() => undefined);
    if (id === revision.current) {
      if (result?.ok) { setStatus(result.value); changed.current(result.value.models); }
      else setError(uiText(en.ollama_start_failed));
    }
    setStarting(false);
  }

  // Someone may be installing or opening Ollama right now. Looks again by itself until it answers.
  const waiting = (status?.state === 'missing' || status?.state === 'stopped') && !progress && !starting && !disabled;
  useEffect(() => {
    if (!waiting) return;
    let asking = false;
    const look = async () => {
      if (asking) return;
      asking = true;
      const id = revision.current;
      const result = await window.orbit.ollamaStatus().catch(() => undefined);
      asking = false;
      if (!result?.ok || id !== revision.current || result.value.state === status?.state) return;
      setError('');
      setStatus(result.value);
      changed.current(result.value.models);
    };
    const timer = setInterval(() => void look(), 3000);
    const focused = () => void look();
    window.addEventListener('focus', focused);
    return () => { clearInterval(timer); window.removeEventListener('focus', focused); };
  }, [waiting, status?.state]);
  const canPull = status?.state === 'running' && !status.models.includes(recommendedOllamaModel);
  const message = progress?.phase === 'verifying' ? uiText(en.ollama_verifying) : progress?.phase === 'ready'
    ? uiText(en.ollama_model_ready) : progress?.percent === undefined ? uiText(en.ollama_downloading, recommendedOllamaModel)
      : uiText(en.ollama_downloading_progress, recommendedOllamaModel, progress.percent);
  return <div className="wide provider-setup">
    {progress ? <>
      <p className="muted" role="status">{message}</p>
      <progress aria-label={uiText(en.model_download)} max={100} value={progress.percent}/>
      <button type="button" className="secondary" onClick={() => void window.orbit.ollamaCancel()}>{uiText(en.cancel_download)}</button>
    </> : <>
      {(!error || status) && <p className="muted" role="status">{uiText(starting ? en.ollama_starting : labels[status?.state ?? 'checking'])}
        {status?.state === 'running' && !status.models.length && ' ' + uiText(en.ollama_no_models)}
        {canPull && ' ' + uiText(en.ollama_recommended)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {(status?.state === 'missing' || status?.state === 'stopped' || canPull) && <div className="form-actions">
        {status?.state === 'missing' && <button type="button" className="primary" disabled={disabled}
          onClick={() => void openOllamaDownload(() => window.orbit.ollamaDownload(), setError)}>{uiText(en.download_ollama)}</button>}
        {status?.state === 'stopped' && <button type="button" className="primary" disabled={disabled || starting}
          onClick={() => void start()}>{uiText(en.start_ollama)}</button>}
        {canPull && <button type="button" className="primary" data-pull disabled={disabled}
          onClick={() => void refresh(true)}>{uiText(en.get_model_size, recommendedOllamaModel, recommendedOllamaSize)}</button>}
      </div>}
    </>}
    <div className="model-field" role="group" aria-label={uiText(en.model)}>
      {children}
      <button type="button" className="secondary" disabled={disabled || starting || Boolean(progress) || (!status && !error)}
        onClick={() => void refresh()}>{uiText(en.refresh_models)}</button>
    </div>
  </div>;
}
