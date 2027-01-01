import { useEffect, useState } from 'react';
import { interfaceLanguage } from './locale';
import './drive-full-auto.css';

const english = {
  name: 'Full auto', confirm: 'Turn on Full auto', cancel: 'Keep off',
  hint: 'Ordinary steps run at once. Paying, sending, deleting, signing in, installing and unknown buttons wait for F8.',
  warning: 'Ordinary steps run without a countdown, in any app you let Drive use: typing your words, ticking boxes, choosing from lists, and buttons such as Save or Close. Paying, sending, deleting, signing in, installing, Enter, key combinations, text the model wrote and buttons Orbit doesn’t know still wait for F8.',
};
function useCopy() {
  const lang = interfaceLanguage();
  const [chinese, setChinese] = useState<typeof english>();
  useEffect(() => {
    let active = true;
    if (lang === 'zh-CN') void import('./drive-full-auto-zh').then(text => { if (active) setChinese(text.default); });
    return () => { active = false; };
  }, [lang]);
  return lang === 'zh-CN' && chinese ? chinese : english;
}
export function FullAutoHint() { return <>{useCopy().hint}</>; }
export function FullAutoLabel() { return <>{useCopy().name}</>; }

// Persist only acknowledgement of this exact wording, never authority to enable a session.
const notice = 'orbit.drive.full-auto.notice.v3';
export function FullAutoSwitch({ value, disabled, change }: { value: boolean; disabled: boolean; change: (on: boolean) => void }) {
  const text = useCopy();
  const [warning, setWarning] = useState(false);
  const toggle = (on: boolean) => {
    if (!on) { setWarning(false); change(false); return; }
    try { if (localStorage.getItem(notice) === 'seen') { change(true); return; } } catch { /* prompt again */ }
    setWarning(true);
  };
  return <div>
    <label className="checkbox drive-full-auto-switch"><input type="checkbox" role="switch" checked={value} disabled={disabled || warning}
      onChange={e => toggle(e.target.checked)}/>{text.name}</label>
    {warning && <div role="group" aria-label={text.name}>
      <p className="step-note warning" role="alert">{text.warning}</p>
      <div className="form-actions">
      <button type="button" className="secondary" disabled={disabled} onClick={() => {
        try { localStorage.setItem(notice, 'seen'); } catch { /* next time, ask again */ }
        setWarning(false); change(true);
      }}>{text.confirm}</button>
      <button type="button" className="primary" onClick={() => setWarning(false)}>{text.cancel}</button>
      </div>
    </div>}
  </div>;
}
