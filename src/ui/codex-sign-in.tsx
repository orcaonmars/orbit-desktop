import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { CodexStatus } from '../shared';

const labels: Record<CodexStatus | 'checking' | 'signing-in', string> = {
  checking: 'Checking for the Codex CLI…',
  missing: 'Codex CLI not found. Install the CLI, restart Orbit, then check again.',
  'signed-out': 'Codex CLI installed. Sign in with ChatGPT to use your plan.',
  'other-login': 'The CLI uses a different sign-in. Switch to ChatGPT to use your plan.',
  'signed-in': 'Signed in with ChatGPT. Your plan’s usage limits apply.',
  'signing-in': 'Finish signing in with ChatGPT in your browser.',
  unknown: 'Orbit couldn’t check your sign-in. Update the Codex CLI and try again.',
};

export function CodexSignIn({ onReady, disabled }: { onReady?: (ready: boolean) => void; disabled?: boolean }) {
  const [status, setStatus] = useState<keyof typeof labels>('checking');
  const [error, setError] = useState('');
  const revision = useRef(0);
  const ready = useRef(onReady);
  ready.current = onReady;
  async function refresh(login = false) {
    const id = ++revision.current;
    setStatus(login ? 'signing-in' : 'checking');
    setError('');
    ready.current?.(false);
    try {
      const result = await (login ? window.orbit.codexLogin() : window.orbit.codexStatus());
      if (id !== revision.current) return;
      if (!result.ok) { setError(result.error); setStatus('unknown'); return; }
      setStatus(result.value);
      ready.current?.(result.value === 'signed-in');
    } catch {
      if (id === revision.current) setStatus('unknown');
    }
  }
  useEffect(() => {
    void refresh();
    return () => { ++revision.current; };
  }, []);
  const waiting = disabled || status === 'checking' || status === 'signing-in';
  return <div className="wide provider-setup">
    <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || labels[status]}</p>
    <div className="form-actions">
      {status !== 'signed-in' && <button type="button" className="primary" disabled={waiting || status === 'missing'}
        onClick={() => void refresh(true)}>{uiText(en.sign_in)}</button>}
      <button type="button" className="secondary" disabled={waiting} onClick={() => void refresh()}>{uiText(en.check_again)}</button>
    </div>
  </div>;
}
