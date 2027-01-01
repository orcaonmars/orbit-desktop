import { review } from './gate';
import type { Reading } from './screen';
import type { Action } from './planner';
import terms from './risk-terms-v2.json';

// Said by the window itself or by the control of this step. Other controls in the window don't matter: the step doesn't touch them.
const privateContext = /password|passkey|credential|sign[ -]?in|security|\b(?:pay|buy|send money|wire funds|banking)\b|payment|purchase|checkout|transfer|永久|付款|支付|登录|密码|安全/i;
const reserved = [...terms.identity, ...terms.payment, ...terms.permanent];
const tidy = (s: string) => s.normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu, '').toLowerCase();
const sensitive = (s: string) => privateContext.test(tidy(s)) || reserved.some(t => tidy(s).includes(t));

/**
 * Full auto takes the ordinary review and only leaves out the countdown. What needs F8 there needs it here too, and a refusal stays one.
 * Gate.cs decides the same on its own.
 */
export function reviewFullAuto(reading: Reading, action: Action, askEach: boolean) {
  const step = review(reading, action, askEach);
  if (action.op === 'wait' || action.op === 'done' || step.level === 'key') return step;
  const target = 'id' in action ? reading.controls.find(c => c.id === action.id) : undefined;
  // A window that speaks to the model gets no step without a person.
  return reading.instructs || sensitive(reading.app) || (target && sensitive(target.label))
    ? { ...step, level: 'key' as const, ask: true } : { ...step, level: 'run' as const, ask: false };
}
