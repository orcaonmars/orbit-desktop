import { fullOrdinary, review } from './gate';
import type { Reading } from './screen';
import type { Action } from './planner';
import words from './gate-words.json';
import terms from './risk-terms-v2.json';

// A name can require more review, never prove a website or dialog is safe.
// The native side also verifies the executable comes from the Windows installation.
const privateContext = /password|passkey|credential|sign[ -]?in|security|\b(?:pay|buy|send money|wire funds|banking)\b|payment|purchase|checkout|transfer|永久|付款|支付|登录|密码|安全/i;
const reserved = [...terms.identity, ...terms.payment, ...terms.permanent];
const tidy = (s: string) => s.normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu, '').toLowerCase();
const sensitive = (s: string) => privateContext.test(tidy(s)) || reserved.some(t => tidy(s).includes(t));

/** Validate the ordinary request first. Never turn a refusal or required key press into input. */
export function reviewFullAuto(reading: Reading, action: Action, askEach: boolean) {
  const step = review(reading, action, askEach);
  if (action.op === 'wait' || action.op === 'done' || step.level === 'key') return step;
  const locked = { ...step, level: 'key' as const, ask: true };
  if (askEach || reading.instructs || sensitive(reading.app)
      || reading.controls.some(c => c.hidden || sensitive(c.label))) return locked;
  // The legacy locally verified Notepad/Calculator policy is unchanged. A lookalike must not
  // use the widened policy to bypass the executable check or the four-key caret limit.
  const notepad = reading.app === 'Notepad' || /^notepad\.exe$/i.test(reading.exe);
  const calculator = reading.app === 'Calculator' || /^calculatorapp\.exe$/i.test(reading.exe);
  const target = 'id' in action && reading.controls.find(c => c.id === action.id);
  if (notepad || calculator) {
    if (reading.autoContext !== true || !target || target.guarded) return locked;
    const plainBody = target.kind === 'document' && target.focused
      && /^(?:Text editor|Text area|文本编辑器|文本区域)$/i.test(target.label);
    const arithmetic = action.op === 'click' && target.kind === 'button' && words.arithmetic.includes(target.label);
    const caret = action.op === 'press' && ['Left', 'Right', 'Home', 'End'].includes(action.key);
    if ((reading.app === 'Notepad' && /^notepad\.exe$/i.test(reading.exe) && plainBody && (action.op === 'type' || caret))
        || (reading.app === 'Calculator' && /^calculatorapp\.exe$/i.test(reading.exe) && arithmetic))
      return { ...step, level: 'run' as const, ask: false };
    return locked;
  }
  // A new native complete-context proof is required to widen ordinary Full auto to other apps.
  // A differently cased reserved label or full-width Latin name is ambiguous. Reject it from the new path.
  // Nothing here identifies a program or grants a local exception; that requires the exact verified identity above.
  const ambiguousLocalLabel = /^(?:notepad|calculator)$/i.test(reading.app.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').trim());
  if (reading.completeContext !== true || ambiguousLocalLabel
      || /[Ａ-Ｚａ-ｚ]/u.test(reading.app)) return locked;
  if (action.op === 'view' || (target && fullOrdinary(target, action)))
    return { ...step, level: 'run' as const, ask: false };
  return locked;
}
