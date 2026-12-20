import type { HistoryImportErrorKey, HistoryImportFailure } from '../shared';

const historyImportEnglish = {
  'historyImport.windowUnavailable': 'Open a window with saved history to import chats.',
  'historyImport.previewExpired': 'This preview is out of date. Choose the file again.',
  'historyImport.savePending': 'Finish saving the current import first.',
} satisfies Record<HistoryImportErrorKey, string>;

export class HistoryImportProblem extends Error {
  constructor(readonly errorKey: HistoryImportErrorKey) {
    super(historyImportEnglish[errorKey]);
  }
}

/** Only the desktop history picker receives these keys; other IPC failures keep their existing shape. */
export function historyImportFailure(channel: string, error: unknown): HistoryImportFailure | undefined {
  if ((channel !== 'chooseHistory' && channel !== 'confirmHistory') || !(error instanceof HistoryImportProblem)) return;
  const { errorKey } = error;
  if (Object.hasOwn(historyImportEnglish, errorKey)) return { ok: false, error: historyImportEnglish[errorKey], errorKey };
}
