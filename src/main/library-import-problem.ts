import type { LibraryImportErrorKey, LibraryImportFailure, Persona } from '../shared';

const libraryImportEnglish = {
  'libraryImport.duplicatePersona': 'An assistant with this name is already in your library.',
  'libraryImport.personaCapacity': 'The assistant library is full.',
} satisfies Record<LibraryImportErrorKey, string>;

class LibraryImportProblem extends Error {
  constructor(readonly errorKey: LibraryImportErrorKey) {
    super(libraryImportEnglish[errorKey]);
  }
}

/** Append a decoded persona only after the existing duplicate and capacity checks. */
export function appendImportedPersona(current: readonly Persona[], incoming: Persona): Persona[] {
  if (current.some(item => item.name.toLowerCase() === incoming.name.toLowerCase())) {
    throw new LibraryImportProblem('libraryImport.duplicatePersona');
  }
  if (current.length >= 20) throw new LibraryImportProblem('libraryImport.personaCapacity');
  return [...current, incoming];
}

export function libraryImportFailure(channel: string, error: unknown): LibraryImportFailure | undefined {
  if (channel !== 'importCode' || !(error instanceof LibraryImportProblem)) return;
  const { errorKey } = error;
  if (Object.hasOwn(libraryImportEnglish, errorKey)) return { ok: false, error: libraryImportEnglish[errorKey], errorKey };
}
