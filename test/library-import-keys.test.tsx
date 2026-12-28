import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { appendImportedPersona, libraryImportFailure } from '../src/main/library-import-problem';
import { decodePersona } from '../src/main/phone';
import type { LibraryImportErrorKey, LibraryImportFailure, Persona } from '../src/shared';
import { ErrorNote } from '../src/ui/error-note';
import { chooseLanguage, translatedIssue, translatedLibraryImportIssue } from '../src/ui/locale';

beforeEach(() => vi.stubGlobal('localStorage', { setItem: vi.fn() }));
afterEach(async () => {
  await chooseLanguage('en');
  vi.unstubAllGlobals();
});

const persona = (name: string): Persona => ({ name, tagline: '', greeting: '', instructions: 'Synthetic example only.', starters: [] });
const code = (name: string) => 'orbit-persona:v1:' + Buffer.from(JSON.stringify(persona(name))).toString('base64url');
const capacity = () => Array.from({ length: 20 }, (_, i) => persona('Example ' + i));
const notice = (failure: LibraryImportFailure) => renderToStaticMarkup(<ErrorNote error={translatedLibraryImportIssue(failure)}/>);

function caught(action: () => unknown): unknown {
  try { action(); } catch (error) { return error; }
  throw new Error('Expected an import refusal.');
}

it('keeps case-insensitive duplicate detection first, even when the library is full', async () => {
  const roster = Object.freeze([persona('Guide'), ...capacity().slice(0, 19)]);
  const decoded = decodePersona(code('GUIDE'));
  const problem = caught(() => appendImportedPersona(roster, decoded));
  const failure = libraryImportFailure('importCode', problem)!;
  expect(failure).toEqual({
    ok: false,
    error: 'An assistant with this name is already in your library.',
    errorKey: 'libraryImport.duplicatePersona',
  });
  expect(roster).toHaveLength(20);
  expect(roster[0].name).toBe('Guide');
  expect(notice(failure)).toBe('<p class="error" role="alert">An assistant with this name is already in your library.</p>');
  await chooseLanguage('zh-CN');
  expect(notice({ ...failure, error: 'Alternate fallback wording.' })).toBe('<p class="error" role="alert">资料库中已有同名助手。</p>');
});

it('does not append at the existing limit, and with a slot returns a new list', async () => {
  const roster = Object.freeze(capacity());
  const decoded = decodePersona(code('Guide'));
  const failure = libraryImportFailure('importCode', caught(() => appendImportedPersona(roster, decoded)))!;
  expect(failure).toEqual({ ok: false, error: 'The assistant library is full.', errorKey: 'libraryImport.personaCapacity' });
  await chooseLanguage('zh-CN');
  expect(notice(failure)).toBe('<p class="error" role="alert">助手库已满。</p>');
  expect(notice(failure)).not.toContain('Synthetic example');
  const room = Object.freeze(roster.slice(0, 19));
  const result = appendImportedPersona(room, decoded);
  expect(result).not.toBe(room);
  expect(result).toHaveLength(20);
  expect(result.at(-1)).toBe(decoded);
  expect(room).toHaveLength(19);
});

it('leaves neighboring channels, decoder errors, lookalikes, and unknown keys alone', async () => {
  const failure = caught(() => appendImportedPersona(capacity(), persona('Guide')));
  for (const channel of ['copyShareCode', 'persona', 'savePrompt', 'importBackup']) {
    expect(libraryImportFailure(channel, failure)).toBeUndefined();
  }
  const english = 'The assistant library is full.';
  expect(libraryImportFailure('importCode', new Error(english))).toBeUndefined();
  expect(libraryImportFailure('importCode', { errorKey: 'libraryImport.personaCapacity', error: english })).toBeUndefined();
  const damaged = caught(() => decodePersona('orbit-persona:v1:*'));
  expect(damaged).toBeInstanceOf(Error);
  expect(libraryImportFailure('importCode', damaged)).toBeUndefined();
  await chooseLanguage('zh-CN');
  expect(notice({ ok: false, error: english })).toContain(english);
  expect(translatedIssue(english)).toBe(english);
  for (const key of ['libraryImport.future', 'constructor', '__proto__']) {
    expect(notice({ ok: false, error: english, errorKey: key as LibraryImportErrorKey })).toContain(english);
  }
});
