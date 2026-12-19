import * as en from './locales/en';
import { message as uiText } from './locale';
/** Suggested questions under the latest finished reply. A choice fills an empty message box; nothing is sent. */
export function FollowUpChips({ questions, draft, use }: { questions: readonly string[]; draft: string; use: (question: string) => void }) {
  if (!questions.length) return null;
  const busy = draft.trim() !== '';
  return <div className="follow-ups" role="group" aria-label={uiText(en.suggested_follow_up_questions)}>
    {questions.map(question => <button key={question} type="button" className="follow-up" disabled={busy}
      title={busy ? uiText(en.clear_the_message_box_to_use_a_suggestion) : uiText(en.put_this_question_in_the_message_box)}
      onClick={() => { if (!busy) use(question); }}>{question}</button>)}
  </div>;
}
