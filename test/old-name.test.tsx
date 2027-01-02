import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { currentName } from '../src/old-name';
import { localFleetNote } from '../src/ui/fleet-notes';
import { chooseLanguage, translatedIssue } from '../src/ui/locale';
import * as english from '../src/ui/locales/en';

beforeEach(() => { vi.stubGlobal('localStorage', { setItem: () => undefined }); });
afterEach(async () => { await chooseLanguage('en'); vi.unstubAllGlobals(); });

// Electron names the folder with the chats, settings and keys after productName. A new one would open an empty app.
it('keeps the data folder it had as Orbit', () => {
  expect(JSON.parse(readFileSync('package.json', 'utf8')).productName).toBe('Orbit');
  expect(readFileSync('scripts/dist.mjs', 'utf8')).toContain("productName: 'Orbit',");
  expect(readFileSync('scripts/native-package.mjs', 'utf8')).toContain("productName: 'Orbit Desktop',");
  const launcher = readFileSync('packaging/Launcher.cs', 'utf8');
  for (const part of ['SpecialFolder.ApplicationData), "Orbit")', 'MarkerValue = "Orbit Desktop"']) expect(launcher).toContain(part);
});

it('still translates what was saved under the old name', async () => {
  await chooseLanguage('zh-CN');
  const note = english.l10n_orbit_could_not_save_the_checkpoint_the_step_did, before = note.replaceAll('Pagoda', 'Orbit');
  expect(before).not.toBe(note);
  expect(localFleetNote(before)).toBe(localFleetNote(note));
  expect(localFleetNote(before)).not.toBe(before);
  expect(localFleetNote('Orbit stopped at a link that leads out of this task’s copy: src/far')).toContain('src/far');
  expect(localFleetNote('Orbit stopped at a link that leads out of this task’s copy: src/far')).toMatch(/^Pagoda /);
  const issue = translatedIssue(english.picture_too_large);
  expect(issue).not.toBe(english.picture_too_large);
  expect(translatedIssue(english.picture_too_large.replace('Pagoda', 'Orbit'))).toBe(issue);
  expect(translatedIssue('A provider sentence about Orbit.')).toBe('A provider sentence about Orbit.');
  expect(currentName('Orbit and orbiting')).toBe('Pagoda and orbiting');
});
