import type { DriveAppNote } from '../../drive-types';
import { appAllowed } from './apps';
import { checkGoal, privateText } from './planner';

const validProgram = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,48}[.]exe$/i;
const refused = () => new Error('Use one short preference and a program filename without folders. Keep private details out of app notes.');

export function editAppNotes(value: unknown): DriveAppNote[] {
  if (!Array.isArray(value) || value.length > 10) throw refused();
  const known = new Set<string>();
  return Array.from(value, raw => {
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 2 || typeof raw.program !== 'string'
        || !validProgram.test(raw.program.trim()) || typeof raw.note !== 'string' || raw.note.length > 120) throw refused();
    const program: string = raw.program.trim().toLowerCase();
    if (known.has(program) || !appAllowed({ app: program, exe: program }, { only: [], never: [] })) throw refused();
    let note: string;
    try { note = checkGoal(raw.note.trim()); } catch { throw refused(); }
    // A note is saved and goes to the model each time, so it stays stricter than a request.
    if (privateText.test(note) || /\b(?:bypass|approve|confirmations?|permissions?|send|delete|pay|purchase|identify as|ignore)\b/i.test(note))
      throw refused();
    known.add(program);
    return { program, note };
  });
}

export function savedAppNotes(value: unknown): DriveAppNote[] {
  try { return editAppNotes(value); }
  catch { return []; }
}

export function notesForProgram(value: readonly DriveAppNote[] | undefined, exe: string): string[] {
  const match = value?.find(note => note.program === exe.toLowerCase());
  return match ? [match.note] : [];
}
