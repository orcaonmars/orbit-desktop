import * as en from './locales/en';
import { message as uiText } from './locale';
const questionsInOrbit = [
  en.review_copy_58,
  en.review_copy_59,
  en.review_copy_60,
  en.review_copy_61,
  en.review_copy_62,
  en.review_copy_63,
  en.review_copy_64,
  en.review_copy_65,
  en.review_copy_66,
  en.review_copy_67,
  en.review_copy_68,
  en.review_copy_69,
  en.review_copy_70,
  en.review_copy_71,
  en.review_copy_72,
  en.review_copy_73,
  en.review_copy_74,
] as const;

export function followUpText(original: string): string {
  const known = questionsInOrbit.find(question => question === original);
  return known ? uiText(known) : original;
}

/** Suggested questions under the latest finished reply. A choice fills an empty message box; nothing is sent. */
export function FollowUpChips({ questions, draft, use }: { questions: readonly string[]; draft: string; use: (question: string) => void }) {
  if (!questions.length) return null;
  const busy = draft.trim() !== '';
  return <div className="follow-ups" role="group" aria-label={uiText(en.suggested_follow_up_questions)}>
    {questions.map(question => <button key={question} type="button" className="follow-up" disabled={busy}
      title={busy ? uiText(en.clear_the_message_box_to_use_a_suggestion) : uiText(en.put_this_question_in_the_message_box)}
      onClick={() => { if (!busy) use(followUpText(question)); }}>{followUpText(question)}</button>)}
  </div>;
}
