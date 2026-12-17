/** Suggested questions under the latest finished reply. A choice fills an empty message box; nothing is sent. */
export function FollowUpChips({ questions, draft, use }: { questions: readonly string[]; draft: string; use: (question: string) => void }) {
  if (!questions.length) return null;
  const busy = draft.trim() !== '';
  return <div className="follow-ups" role="group" aria-label="Suggested follow-up questions">
    {questions.map(question => <button key={question} type="button" className="follow-up" disabled={busy}
      title={busy ? 'Clear the message box to use a suggestion' : 'Put this question in the message box'}
      onClick={() => { if (!busy) use(question); }}>{question}</button>)}
  </div>;
}
