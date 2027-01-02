import type { LibraryFileImportErrorKey, LibraryFileImportFailure } from '../shared';

const libraryFileImportEnglish = {
  'libraryFileImport.sensitiveFile': { scope: 'both', message: 'Pagoda skips secret files.' },
  'libraryFileImport.backupFile': { scope: 'importBackup', message: 'Choose a regular Pagoda chat backup under 80 MB.' },
  'libraryFileImport.sessionFile': { scope: 'importSession', message: 'Choose a regular session file under 80 MB.' },
  'libraryFileImport.sessionTooLarge': { scope: 'importSession', message: 'Choose a session file under 80 MB.' },
  'libraryFileImport.sessionFormat': {
    scope: 'importSession', message: 'This file is not a Claude Code or Codex session. Choose a .jsonl session file.',
  },
  'libraryFileImport.sessionEmpty': { scope: 'importSession', message: 'This session has no conversation to import.' },
} satisfies Record<LibraryFileImportErrorKey, { scope: 'both' | 'importBackup' | 'importSession'; message: string }>;

export class LibraryFileImportProblem extends Error {
  constructor(readonly errorKey: LibraryFileImportErrorKey) {
    super(libraryFileImportEnglish[errorKey].message);
  }
}

/** Avoid adding keys to other channels or to either import's unrelated exceptions. */
export function libraryFileImportFailure(channel: string, error: unknown): LibraryFileImportFailure | undefined {
  if ((channel !== 'importBackup' && channel !== 'importSession') || !(error instanceof LibraryFileImportProblem)) return;
  const { errorKey } = error;
  if (!Object.hasOwn(libraryFileImportEnglish, errorKey)) return;
  const { scope, message } = libraryFileImportEnglish[errorKey];
  if (scope === 'both' || scope === channel) return { ok: false, error: message, errorKey };
}
