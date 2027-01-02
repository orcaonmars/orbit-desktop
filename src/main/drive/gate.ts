import { describe, parseAction, shortStep, type Action, type ViewCommand } from './planner';
import { isEditor, type DriveKind } from '../../drive-types';
import type { Control, Reading } from './screen';
import words from './gate-words.json';
import riskTerms from './risk-terms-v2.json';
import { instructs } from './consequence';

/**
 * What a step needs before it runs. `run`: nothing, because it changes nothing. `count`: a short countdown the owner
 * can cancel. `key`: F8, always. Hands.cs decides the same from the same word list and takes the stricter answer.
 */
export type Level = 'run' | 'count' | 'key';

const arithmetic = new Set(words.arithmetic);
// Buttons that only move around or change the view.
const moves = new Set(words.moves);
const plain = new Set(words.plain), numbered = new Set(words.numbered), plainNames = new Set(words.plainNames);
/** Words that can send, buy, delete, sign in, share or change settings. Never automatic, even when the label looks harmless otherwise. */
export const riskyLabel = /\b(?:send|pay|buy|purchase|order|checkout|check out|delete|remove|erase|format|discard|clear|reset|sign|log ?in|log ?out|submit|post|publish|share|accept|agree|allow|grant|approve|confirm|install|uninstall|transfer|close|quit|exit|save|overwrite|replace|move|rename|upload|download|run|open|empty|restore|undo|redo|reply)\b/i;
const navigationKeys = new Set(['Left', 'Right', 'Up', 'Down', 'Home', 'End', 'PageUp', 'PageDown']);

// Comparing names: no accents, no invisible marks, lower case, and only letters and digits between single spaces.
const bare = (text: string) => text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');
const tokens = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The ways one name can be read: `placeOrder`, `log-in` and `D e l e t e` must not hide the word inside them. */
function readings(label: string) {
  const text = bare(label);
  return [
    tokens(text),
    tokens(text.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1 ')),
    tokens(text.replace(/(\p{L})[^\p{L}\p{N}\s]+(?=\p{L})/gu, '$1')),
    tokens(text).replace(/(?<!\S)\p{L}(?: \p{L}){2,}(?!\S)/gu, run => run.replaceAll(' ', '')),
  ];
}
// Latin, Greek and Cyrillic names are compared word by word. Other scripts often have no spaces, so any place counts.
const spaced = /[a-zÀ-ɏͰ-ԯḀ-῿]/;
// Match phrases, not bare English substrings ("wallet" is not "wall"). CJK names do not require spaces.
const prepareTerms = (list: string[]) => list.map(term => {
  const name = tokens(bare(term));
  return spaced.test(name) ? { phrase: ' ' + name + ' ' } : { compact: name.replaceAll(' ', '') };
});
const sensitiveTerms = prepareTerms([...riskTerms.payment, ...riskTerms.identity, ...riskTerms.permanent]);
const effectTerms = [...sensitiveTerms, ...prepareTerms(riskTerms.external)];
function hasTerm(names: string[], terms: typeof sensitiveTerms) {
  return names.some(name => terms.some(term => term.phrase !== undefined
    ? (' ' + name + ' ').includes(term.phrase) : name.replaceAll(' ', '').includes(term.compact!)));
}
const floor = words.floor.map(entry => {
  const text = tokens(bare(entry));
  if (!spaced.test(text)) return { anywhere: text.replaceAll(' ', '') };
  if (entry.startsWith('=')) return { whole: text };
  return { part: ' ' + text + (entry.endsWith('*') ? '' : ' ') };
});

/**
 * The safety floor: a name that may pay, send, delete, submit, sign in, share, allow, install, close or handle a secret, in any
 * language on the list, or a name that can't be read for certain. Nothing switches this off.
 */
export function onFloor(kind: DriveKind, label: string) {
  if (/\p{Sc}/u.test(label)) return true;
  const names = readings(label);
  if (hasTerm(names, effectTerms)) return true;
  if (names.some(name => floor.some(entry => entry.whole !== undefined ? name === entry.whole
    : entry.part !== undefined ? (' ' + name + ' ').includes(entry.part) : name.replaceAll(' ', '').includes(entry.anywhere!)))) return true;
  // Text fields often have no name, or a long one. Typing into one still counts down.
  if (isEditor({ kind })) return false;
  return label.length > 60 || !/\p{L}/u.test(names[0])
    || names[0].split(' ').some(word => /\p{L}\p{N}+\p{L}/u.test(word) || (/[a-zÀ-ɏ]/.test(word) && /[Ͱ-ԯ]/.test(word))
      || /^[авекморстухіјѕһԁ]+$/.test(word));
}

/** A button name made only of words known to be harmless, such as "Save as" or "New folder". */
function isPlain(label: string) {
  if (/[^\p{L}\p{M}\p{N}\p{Cf}\s&+,.()/:'’…-]/u.test(label)) return false;
  if (plainNames.has(label.trim().replace(/(?:…|\.{3})$/, ''))) return true;
  const parts = tokens(bare(label)).split(' ');
  return parts.every((word, index) => plain.has(word) || (/^\d{1,3}$/.test(word) && numbered.has(parts[index - 1])));
}

// Whole, role-appropriate names only. Combinations of known words do not prove an ordinary operation.
const fullCommands = new Set(words.fullCommandNames), fullNavigation = new Set(words.fullNavigationNames),
  fullToggles = new Set(words.fullToggleNames), fullChoices = new Set(words.fullChoiceNames), fullEditors = new Set(words.fullEditorNames);
function fullNamedClick(kind: DriveKind, label: string) {
  // Page 2 / Sheet1 are bounded positional navigation, never arbitrary mixed words.
  const position = /^(?:page|sheet|slide|tab) ?[1-9][0-9]{0,2}$/.test(label);
  switch (kind) {
    case 'button': case 'menu item': return moves.has(label) || fullCommands.has(label) || fullNavigation.has(label) || position;
    case 'link': return moves.has(label) || fullNavigation.has(label) || position;
    case 'tab': case 'tree item': case 'list item': return fullNavigation.has(label) || position;
    case 'checkbox': case 'radio button': return fullToggles.has(label);
    case 'combo box': return fullChoices.has(label);
    default: return false;
  }
}
export function fullOrdinary(target: Control, action: Action) {
  const label = target.label.trim().toLowerCase();
  if (target.guarded || !label) return false;
  const knownEditor = isEditor(target) && fullEditors.has(label);
  if (action.op === 'type') return knownEditor;
  if (action.op === 'press') return knownEditor && ['Left', 'Right', 'Home', 'End'].includes(action.key);
  if (action.op === 'scroll' || action.op === 'click')
    return isEditor(target) ? knownEditor : fullNamedClick(target.kind, label);
  return false;
}

// Add only established Basic navigation and selection captions to the role-specific Full vocabulary.
// Unknown roles or arbitrary combinations of ordinary words are not evidence of an ordinary effect.
const basicNavigation = new Set(words.basicNavigationNames), basicLists = new Set(words.basicListNames),
  basicToggles = new Set(words.basicToggleNames), basicChoices = new Set(words.basicChoiceNames),
  basicEditors = new Set([...words.fullEditorNames, ...words.basicEditorNames]);
function basicLabel(label: string) {
  return label.trim().toLowerCase();
}
function basicNavigationName(label: string, kind: DriveKind) {
  return fullNavigation.has(label) || basicNavigation.has(label)
    || /^(?:page|sheet|slide|tab|column|row|line|heading|level|day|week) ?[0-9]{1,3}$/.test(label)
    || (kind === 'tab' && /^weather in [\p{L}]+(?: [\p{L}]+){0,2}$/u.test(label));
}
function basicEditor(target: Control) {
  // A blank caption or the generic wire fallback (text field/document) does not establish intent.
  return isEditor(target) && basicEditors.has(basicLabel(target.label));
}
function basicNamed(target: Control) {
  const label = basicLabel(target.label).replace(/(?:…|\.{3})$/, '');
  const kind = target.kind;
  if (isEditor(target)) return basicEditor(target);
  if (kind === 'button' || kind === 'menu item' || kind === 'link') {
    // Preserve the old safety floor for these roles even when another vocabulary recognizes the caption.
    return isPlain(target.label) && (fullNamedClick(kind, label) || (kind !== 'link' && plainNames.has(label))
      || /^(?:page|sheet|slide|tab|column|row|line|heading|level|day|week) [0-9]{1,3}$/.test(label));
  }
  if (kind === 'tab' || kind === 'tree item' || kind === 'list item') {
    if (basicNavigationName(label, kind)) return true;
    return kind === 'list item' && (basicLists.has(label) || /^[\p{L}][\p{L} _-]{0,39}\.(?:docx?|pdf|txt|xlsx?|pptx?)$/u.test(label)
      || /^(?:daily|weekly|monthly) report$/.test(label));
  }
  if (kind === 'checkbox' || kind === 'radio button')
    return fullNamedClick(kind, label) || (kind === 'checkbox' && basicToggles.has(label));
  return kind === 'combo box' && (fullNamedClick(kind, label) || basicChoices.has(label));
}

/** Whether a click on this control can run without a confirmation in Drive mode. Matches Automatic in Hands.cs. */
function navigationClick(app: string, target: Control) {
  const label = target.label.toLowerCase();
  if (app === 'Calculator' && target.kind === 'button' && arithmetic.has(target.label)) return true;
  if (target.kind === 'button' && moves.has(label)) return true;
  if (riskyLabel.test(label)) return false;
  return (target.kind === 'tab' || target.kind === 'tree item') && basicNavigationName(basicLabel(label), target.kind);
}

function guarded(app: string, target: Control) {
  return target.guarded || onFloor(target.kind, target.label) || hasTerm(readings(app), sensitiveTerms);
}

export function autoClick(app: string, target: Control) {
  return !guarded(app, target) && navigationClick(app, target);
}

const tabPrograms = new Set(words.tabPrograms), zoomPrograms = new Set(words.zoomPrograms);
/** Whether this shortcut is known to change nothing but the view in this program. In Excel, for one, Ctrl + 0 hides columns. */
export function viewAllowed({ exe }: Reading, name: ViewCommand) {
  return (name.endsWith('-tab') ? tabPrograms : zoomPrograms).has(exe.toLowerCase().replace(/\.exe$/, ''));
}

/** Called after the guard layer; control kind alone is never a grant. */
function clickLevel(app: string, target: Control): Level {
  if (navigationClick(app, target)) return 'run';
  if (target.kind === 'document') return 'key';
  return basicNamed(target) ? 'count' : 'key';
}

export function review(reading: Reading, action: Action, askEach: boolean): { line: string; ask: boolean; level: Level; summary: string } {
  const refuse = () => { throw new Error('Drive cannot verify this action.'); };
  const line = describe(action);
  if (JSON.stringify(parseAction(line)) !== JSON.stringify(action)) return refuse();
  const result = (level: Level, summary: string) => {
    const needed = askEach ? 'key' : level;
    return { line, ask: needed !== 'run', level: needed, summary };
  };
  if (action.op === 'done' || action.op === 'wait') return result('run', line);
  if (action.op === 'view') return viewAllowed(reading, action.name) ? result('run', reading.app + ' · ' + action.name.replace('-', ' ')) : refuse();
  // Nobody can tell from its name what a combination does in this program, so it always waits for F8.
  if (action.op === 'keys') return result('key', reading.app + ' · ' + action.chord.replaceAll('+', ' + '));
  const matches = reading.controls.filter(c => c.id === action.id);
  const target = matches[0];
  if (matches.length !== 1 || !target || target.hidden
      || instructs(target.label) || /password|secret|credential|token|passcode/i.test(bare(target.label))) return refuse();
  const editor = isEditor(target) && target.focused;
  if ((action.op === 'type' || action.op === 'press') && !editor) return refuse();
  const summary = reading.app + ' · ' + target.label + ' · ' + shortStep(action);
  // Scrolling and moving the caret change nothing. Enter can send or submit, so it always waits for F8.
  if (action.op === 'scroll') return result('run', summary);
  if (action.op === 'press' && navigationKeys.has(action.key)) return result('run', summary);
  // The foreground context and full native name can only raise the requirement.
  if (guarded(reading.app, target)) return result('key', summary);
  if (action.op === 'press') return result(action.key === 'Enter' || !basicEditor(target) ? 'key' : 'count', summary);
  if (action.op === 'type') return result(basicEditor(target) ? 'count' : 'key', summary);
  return result(clickLevel(reading.app, target), summary);
}

/** Pointer-free mode is an explicit single navigation click, not arbitrary native automation. */
export function reviewSemantic(reading: Reading, action: Action) {
  if (action.op !== 'click') throw new Error('Pointer-free needs a named navigation control.');
  const step = review(reading, action, true);
  const target = reading.controls.find(control => control.id === action.id);
  if (!target || (target.kind !== 'button' && target.kind !== 'tab') || riskyLabel.test(target.label)
      || !autoClick(reading.app, target))
    throw new Error('Pointer-free needs a named navigation button or tab.');
  return step;
}
