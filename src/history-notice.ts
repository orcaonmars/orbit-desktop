export type HistoryProblem = { unreadable?: true; skippedChats: number; settingsReset: boolean };
export type HistoryNoticeInfo = { message: string; canShowFile: boolean };

export function historyNotice(problem: HistoryProblem | undefined, sessionOnly = false): string | undefined {
  if (sessionOnly) return "Pagoda couldn’t open your saved history, so this session won’t be saved. Close Pagoda and open it again.";
  if (!problem) return undefined;
  if (problem.unreadable) return "Pagoda couldn’t read your saved history, so it started fresh. A copy of the old file is kept on this PC.";
  const count = problem.skippedChats;
  if (count) {
    const chats = count === 1 ? "1 saved chat couldn’t be read and was left out" : count + " saved chats couldn’t be read and were left out";
    return chats + (problem.settingsReset ? ', and some settings were reset.' : '.') + ' A copy is kept on this PC.';
  }
  if (problem.settingsReset) return "Some saved settings couldn’t be read and were reset. A copy is kept on this PC.";
}
