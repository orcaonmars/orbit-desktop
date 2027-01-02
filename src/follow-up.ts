import type { Message, Thread } from './shared';
import { screenshotPreset } from './screenshot-results';

const travel = /\b(?:itinerar(?:y|ies)|trips?|flights?)\b/;

/**
 * Two short questions Pagoda chooses on this PC for a finished chat reply. They never quote the answer, files or
 * profile, never call a tool or provider, and a tap only fills the message box. Matches the Android rules.
 */
export function followUps(thread: Pick<Thread, 'mode' | 'temporary'> | undefined, messages: readonly Message[], index: number, display: (preset: string) => string = preset => preset): string[] {
  if (!thread || thread.mode !== 'chat' || thread.temporary) return [];
  const answer = messages[index], prompt = messages[index - 1];
  if (!answer || !prompt || answer.role !== 'assistant' || answer.status !== 'done' || answer.error || answer.notice
    || answer.displayOnly || answer.inherited || answer.photoBatch || answer.budgetReached || answer.pausedAtLimit
    || answer.toolCalls?.length || answer.relay?.length || prompt.role !== 'user' || prompt.inherited
    || screenshotPreset(prompt.text)) return [];
  const sample = answer.text.slice(0, 1024);
  if (!sample.trim()) return [];
  const cue = (prompt.text.slice(0, 160) + '\n' + sample).toLowerCase();
  const questions = prompt.attachments?.length ? ['What stands out?', 'What’s hard to read?']
    : sample.includes('```') ? ['How do I test it?', 'What could break?']
    : cue.includes('compare') || cue.includes(' vs ') || sample.includes(' | ') ? ['Which would you pick?', 'What’s the trade-off?']
    : cue.includes('translate') || cue.includes('rewrite') || cue.includes('rephrase') ? ['Can it be shorter?', 'What sounds more natural?']
    : travel.test(cue) ? ['What should I book?', 'Where can I save?']
    : cue.includes('step 1') || sample.startsWith('1. ') || sample.includes('\n1. ') ? ['What do I need first?', 'What can I skip?']
    : cue.includes('equation') || sample.includes(' = ') ? ['How can I check it?', 'Can I try another?']
    : ['What’s an example?', 'Why does that matter?'];
  const last = prompt.text.trimEnd();
  return questions.map(question =>
    last.endsWith(question) || last.endsWith(display(question)) ? 'What am I missing?' : question);
}
