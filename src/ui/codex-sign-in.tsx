import * as en from './locales/en';
import { message as uiText, translatedSetupIssue } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { CodexStatus } from '../shared';

const labels = {
  checking: en.sign_in_cli_checking,
  missing: en.sign_in_cli_missing,
  'signed-out': en.sign_in_cli_signed_out,
  'other-login': en.sign_in_cli_other_login,
  'signed-in': en.sign_in_cli_signed_in,
  'signing-in': en.sign_in_cli_finishing,
  unknown: en.sign_in_cli_unknown,
} as const satisfies Record<CodexStatus | 'checking' | 'signing-in', string>;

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
      if (!result.ok) { setError(translatedSetupIssue(result)); setStatus('unknown'); return; }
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
    <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || uiText(labels[status])}</p>
    <div className="form-actions">
      {status !== 'signed-in' && <button type="button" className="primary" disabled={waiting || status === 'missing'}
        onClick={() => void refresh(true)}>{uiText(en.sign_in)}</button>}
      <button type="button" className="secondary" disabled={waiting} onClick={() => void refresh()}>{uiText(en.check_again)}</button>
    </div>
  </div>;
}
