import type { Message, TaskSummary } from '../shared';

/** Where the messages a summary stands for end, or -1 when it doesn't apply to these messages. */
export const summaryEnd = (messages: readonly Message[], summary?: TaskSummary) => summary ? messages.findIndex(message => message.id === summary.upTo) : -1;

/** The conversation with its summary where it takes over. The messages before it are left out until someone asks for them. */
export function summarizedView(messages: Message[], summary: TaskSummary | undefined, originals: boolean): Message[] {
  const end = summaryEnd(messages, summary);
  if (!summary || end < 0) return messages;
  const divider = messages.filter(message => message.notice === 'summary' && message.text === summary.text).at(-1)
    ?? { id: 'summary-' + summary.upTo, role: 'assistant', status: 'done', displayOnly: true, notice: 'summary', text: summary.text };
  const real = (message: Message) => message.notice !== 'summary';
  return [...originals ? messages.slice(0, end + 1).filter(real) : [], divider, ...messages.slice(end + 1).filter(real)];
}
