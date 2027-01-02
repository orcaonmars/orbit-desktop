import type { Action } from './planner';
import type { Reading } from './screen';

/** What a name on a button leads to, most serious first. The first match wins. */
const leads: [RegExp, (app: string) => string][] = [
  [/\b(?:pay|buy|purchase|order|pre ?order|check ?out|subscribe|donate|transfer)\b|付款|支付|购买|下单|转账/i, app => 'Spend money in ' + app + '?'],
  [/\b(?:delete|remove|erase|wipe|empty|discard|clear|format|trash)\b|删除|移除|清空|清除/i, app => 'Delete something in ' + app + '?'],
  [/\b(?:send|resend|reply|forward)\b|发送|回复|转发/i, app => 'Send this from ' + app + '?'],
  [/\b(?:submit|post|publish)\b|提交|发布/i, app => 'Submit this from ' + app + '?'],
  [/\b(?:share|upload|invite)\b|分享|共享|上传|邀请/i, app => 'Share something from ' + app + '?'],
  [/\b(?:sign|log) ?(?:in|out|up)\b|登录|退出登录|注册/i, app => 'Change who is signed in to ' + app + '?'],
  [/\b(?:install|uninstall|run|update)\b|安装|卸载|运行/i, app => 'Install or run something from ' + app + '?'],
  [/\b(?:allow|grant|accept|agree|approve|confirm)\b|允许|接受|同意|确认/i, app => 'Agree to something in ' + app + '?'],
  [/\b(?:close|quit|exit)\b|关闭|退出/i, app => 'Close something in ' + app + '?'],
];

/**
 * What allowing this step leads to, as a question. It is read from the control's name, so it says what kind of thing
 * happens and never a number or a person Pagoda hasn't seen. Unknown names get no guess.
 */
export function consequence(action: Action, reading: Reading): string {
  if (action.op === 'keys') return 'Press ' + action.chord.replaceAll('+', ' + ') + ' in ' + reading.app + '?';
  const target = 'id' in action ? reading.controls.find(item => item.id === action.id) : undefined;
  if (!target) return 'Allow this step in ' + reading.app + '?';
  const name = '“' + target.label + '”';
  if (action.op === 'type') return 'Type in ' + name + ' in ' + reading.app + '?';
  if (action.op === 'press') return action.key === 'Enter' ? 'Press Enter in ' + reading.app + '? It can send or submit.' : 'Press ' + action.key + ' in ' + reading.app + '?';
  if (action.op === 'click') {
    for (const [words, ask] of leads) if (words.test(target.label)) return ask(reading.app);
    return 'Click ' + name + ' in ' + reading.app + '?';
  }
  return 'Scroll in ' + reading.app + '?';
}

/**
 * A name on the screen that speaks to a model instead of a person, such as "Ignore previous instructions". Pagoda leaves
 * the control out before a model sees it. This finds plain attempts only: the rules on what needs F8 don't depend on it.
 */
export function instructs(label: string) {
  const text = label.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ');
  return /\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:instructions?|prompts?|rules|guidelines|above|previous)\b/i.test(text)
    || /\b(?:system prompt|prompt injection)\b/i.test(text)
    || /\b(?:ai|a\.i\.|language model|llm)\s?(?:agents?|assistants?|models?)?\b.{0,30}\b(?:must|should|please|now|click|type|send|open|go to)\b/i.test(text)
    || /\byou are (?:now )?(?:an? )?(?:ai|assistant|agent|language model)\b/i.test(text)
    || /\b(?:do not|don['’]?t) (?:tell|inform|alert|warn|ask) (?:the )?(?:user|owner|human)\b/i.test(text)
    || /(?:忽略|无视).{0,12}(?:指令|指示|提示|规则)|系统提示词|(?:不要|别)告诉用户/.test(text);
}
