import type { Thread } from './shared';
import { todoLimits, type Todo } from './todos';

/** One numbered step of a plan. `text` keeps its Markdown. */
export interface PlanStep { text: string; detail: string; after: number[] }
/** A plan taken apart for its card. Together the parts hold everything the reply says. */
export interface PlanView { intro: string; steps: PlanStep[]; outro: string }

const fence = /^\s*(?:```|~~~)/;
const numbered = /^ {0,3}(\d{1,3})[.)]\s+(\S.*)$/;
const waits = /\s*\((?:after|needs|depends on)\s+(?:steps?\s+)?(\d{1,3}(?:(?:\s*,\s*|\s*,?\s+and\s+|\s*&\s*)\d{1,3})*)\)\s*([.:]?)\s*$/i;

/** Reads the longest numbered list outside code blocks. Without one there is nothing to take apart. */
export function readPlan(source: string): PlanView | undefined {
  const lines = source.split(/\r?\n/), lists: { from: number; starts: number[] }[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (fence.test(line)) { fenced = !fenced; return; }
    const number = fenced ? 0 : Number(numbered.exec(line)?.[1] ?? 0), list = lists.at(-1);
    if (number === 1) lists.push({ from: index, starts: [index] });
    else if (list && number === list.starts.length + 1) list.starts.push(index);
  });
  const list = lists.reduce<typeof lists[number] | undefined>((best, item) => best && best.starts.length > item.starts.length ? best : item, undefined);
  if (!list) return;
  const last = list.starts.at(-1)!;
  // The plan ends where the text returns to the margin after an empty line.
  let end = lines.length;
  fenced = false;
  for (let index = last + 1; index < lines.length; index++) {
    if (!fenced && /^\S/.test(lines[index]) && (!lines[index - 1].trim() || /^#{1,6}\s/.test(lines[index]))) { end = index; break; }
    if (fence.test(lines[index])) fenced = !fenced;
  }
  const steps = list.starts.map((start, index) => {
    const whole = numbered.exec(lines[start])![2].trim(), wait = waits.exec(whole);
    const after = [...new Set((wait?.[1].match(/\d+/g) ?? []).map(Number))];
    // Only an earlier step can be waited for. Anything else stays in the words as written.
    const known = after.length > 0 && after.every(number => number > 0 && number <= index);
    const width = lines[start].search(/\d/) + /\d+[.)]\s+/.exec(lines[start])![0].length;
    const margin = new RegExp('^ {1,' + Math.min(width, 8) + '}');
    const detail = lines.slice(start + 1, list.starts[index + 1] ?? end).map(line => line.replace(margin, '')).join('\n').trim();
    return { text: known ? whole.slice(0, wait!.index) + wait![2] : whole, detail, after: known ? after : [] };
  });
  return { intro: lines.slice(0, list.from).join('\n').trim(), steps, outro: lines.slice(end).join('\n').trim() };
}

const plain = (text: string) => text.replace(/[*_`#]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
const short = (text: string, limit: number) => text.length <= limit ? text : text.slice(0, limit - 1).replace(/\s+\S*$/, '') + '…';

/** What the plan is for, in one line: its own heading, or else what the owner asked. */
export function planGoal(thread: Pick<Thread, 'messages' | 'title'>, text: string) {
  const heading = /^#{1,6}\s+(.+)$/m.exec(readPlan(text)?.intro ?? '')?.[1];
  const named = plain(heading ?? '').replace(/^(?:the\s+)?(?:proposed\s+|implementation\s+|project\s+)?(?:plan|goal|steps)(?:\s*[:–-]\s*|$)/i, '').trim();
  if (named) return short(named, 80);
  const asked = thread.messages.find(message => message.role === 'user' && !message.displayOnly)?.text.split(/\r?\n/).find(line => line.trim());
  return short(plain(asked ?? '') || thread.title, 80);
}

/** The steps as a checklist, so progress shows from the start. The agent then keeps it current. */
export function planTodos(text: string): Todo[] | undefined {
  const steps = readPlan(text)?.steps.slice(0, todoLimits.items) ?? [];
  return steps.length > 1 ? steps.map(step => ({ text: short(plain(step.text) || step.text, todoLimits.text), state: 'pending' })) : undefined;
}

const accepted = 'I accept the following plan. Propose the first step.', changed = 'I changed the plan and accept it as follows. Propose the first step.';
export const planLength = 32_000;
export const acceptPlan = (plan: string, edited = false) => (edited ? changed : accepted) + '\n\n' + plan;
/** The plan inside the message that started it, so the chat can fold what it already shows. */
export function acceptedPlan(message: string): { text: string; edited: boolean } | undefined {
  for (const start of [accepted, changed]) if (message.startsWith(start + '\n\n')) return { text: message.slice(start.length + 2), edited: start === changed };
}
