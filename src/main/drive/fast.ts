import { isEditor, type DriveKind } from '../../drive-types';
import { viewAllowed } from './gate';
import { chordOf, driveKeys, type Action, type Completed, type ViewCommand } from './planner';
import type { Control, Reading } from './screen';

// One-step requests that need no model: the request names a visible control, a scroll or text to type.
// They go through the same review, helper checks and confirmations as a planned step.
const hints: Record<string, DriveKind[]> = {
  button: ['button'], link: ['link'], tab: ['tab'], menu: ['menu item'], item: ['list item', 'tree item', 'menu item'],
  folder: ['tree item', 'list item'], checkbox: ['checkbox'], option: ['radio button', 'list item'],
};

function visible(reading: Reading) {
  return reading.controls.filter(control => !control.hidden);
}

function named(reading: Reading, name: string, hint?: string) {
  const wanted = name.trim().toLowerCase();
  const kinds = hint ? hints[hint] : undefined;
  const matches = visible(reading).filter(control => control.label.toLowerCase() === wanted
    && !isEditor(control) && (!kinds || kinds.includes(control.kind)));
  return matches.length === 1 ? matches[0] : undefined;
}

// Scroll the focused control, or the one large document, list or page in the window.
function scrollTarget(reading: Reading): Control | undefined {
  const controls = visible(reading);
  const focused = controls.filter(control => control.focused);
  if (focused.length === 1) return focused[0];
  const documents = controls.filter(control => control.kind === 'document');
  if (documents.length === 1) return documents[0];
  return undefined;
}

const fixedPhrases: Record<string, string> = {
  'next tab': 'Click next tab button',
  'previous tab': 'Click previous tab button',
  'zoom in': 'Click zoom in button',
  'zoom out': 'Click zoom out button',
  'show more': 'Click show more button',
  'scroll down a little': 'Scroll down 1',
  'scroll up a little': 'Scroll up 1',
};

const views: Record<string, ViewCommand> = {
  'next tab': 'next-tab', 'go to the next tab': 'next-tab', 'switch to the next tab': 'next-tab',
  'previous tab': 'previous-tab', 'go to the previous tab': 'previous-tab', 'switch to the previous tab': 'previous-tab',
  'zoom in': 'zoom-in', 'zoom out': 'zoom-out', 'reset zoom': 'zoom-reset', 'reset the zoom': 'zoom-reset',
};
// Shortcuts most programs share. They wait for F8 like every key combination, and a button with that name comes first.
const shortcuts: Record<string, string> = {
  'undo': 'Ctrl+Z', 'redo': 'Ctrl+Y', 'copy': 'Ctrl+C', 'copy it': 'Ctrl+C', 'select all': 'Ctrl+A', 'select everything': 'Ctrl+A',
  'save': 'Ctrl+S', 'save it': 'Ctrl+S', 'save the file': 'Ctrl+S', 'print': 'Ctrl+P',
  'go to the top': 'Ctrl+Home', 'scroll to the top': 'Ctrl+Home', 'go to the bottom': 'Ctrl+End', 'scroll to the bottom': 'Ctrl+End',
};
const tabShortcuts: Record<string, string> = {
  'new tab': 'Ctrl+T', 'open a new tab': 'Ctrl+T', 'close tab': 'Ctrl+W', 'close the tab': 'Ctrl+W', 'close this tab': 'Ctrl+W',
};
const browserShortcuts: Record<string, string> = {
  'refresh': 'F5', 'reload': 'F5', 'refresh the page': 'F5', 'reload the page': 'F5', 'forward': 'Alt+Right', 'go forward': 'Alt+Right', 'reopen the tab': 'Ctrl+Shift+T',
};
function shortcut(reading: Reading, text: string) {
  const own = (list: Record<string, string>) => Object.hasOwn(list, text) ? list[text] : undefined;
  // In Notepad, which also has tabs and zoom, F5 writes the time into the text.
  return own(shortcuts) ?? (viewAllowed(reading, 'next-tab') ? own(tabShortcuts) : undefined)
    ?? (viewAllowed(reading, 'zoom-in') && !/^notepad/i.test(reading.exe) ? own(browserShortcuts) : undefined);
}

const places = ['first', 'second', 'third', 'fourth', 'fifth'];
/** "Tab 3" or "the last tab", counted the way Windows lists the tabs. A tab with a private name keeps its place but can't be chosen. */
function placedTab(reading: Reading, text: string) {
  const match = /^(?:(?:go|switch) to |open |select )?(?:the )?(?:tab (\d{1,2})|(first|second|third|fourth|fifth|last) tab)$/i.exec(text);
  if (!match) return undefined;
  const tabs = reading.controls.filter(control => control.kind === 'tab');
  const tab = match[1] ? tabs[+match[1] - 1] : match[2].toLowerCase() === 'last' ? tabs.at(-1) : tabs[places.indexOf(match[2].toLowerCase())];
  return tab?.hidden ? undefined : tab;
}

function find(goal: string, reading: Reading, phrases = true, liveAliases = true): Action | undefined {
  const plain = goal.trim().replace(/[.!]+$/, '');
  const text = phrases && Object.hasOwn(fixedPhrases, plain.toLowerCase()) ? fixedPhrases[plain.toLowerCase()] : plain;
  let action: Action | undefined;
  const scroll = /^scroll (up|down)(?: (\d))?$/i.exec(text);
  const back = /^(?:go )?back$/i.test(text);
  const typed = /^type "([a-zA-Z0-9 .,:;%?!'()-]{1,1000})"$/i.exec(text);
  const click = /^(?:click|press|open|select|choose|switch to)(?: on)?(?: the)? (.+?)(?: (button|link|tab|menu|item|folder|checkbox|option))?$/i.exec(text);
  if (scroll) {
    const target = scrollTarget(reading);
    const ticks = Math.min(5, Math.max(1, Number(scroll[2] ?? 3)));
    if (target) action = { op: 'scroll', id: target.id, ticks: scroll[1].toLowerCase() === 'up' ? ticks : -ticks };
  } else if (back) {
    const target = named(reading, 'Back', 'button');
    if (target) action = { op: 'click', id: target.id };
  } else if (typed) {
    const fields = visible(reading).filter(control => isEditor(control) && control.focused);
    if (fields.length === 1) action = { op: 'type', id: fields[0].id, text: typed[1] };
  } else if (click) {
    const target = named(reading, click[1], click[2]?.toLowerCase()) ?? (click[2] ? named(reading, click[1] + ' ' + click[2]) : undefined);
    if (target) action = { op: 'click', id: target.id };
  }
  if (!action && phrases) {
    const tab = placedTab(reading, plain), view = Object.hasOwn(views, plain.toLowerCase()) ? views[plain.toLowerCase()] : undefined;
    if (tab) action = { op: 'click', id: tab.id };
    else if (view && viewAllowed(reading, view)) action = { op: 'view', name: view };
  }
  // Names of visible controls come first: “press Delete” with a Delete button means the button.
  if (!action) {
    const chord = chordOf(/^(?:press|use)(?: the)?(?: shortcut)? (.+)$/i.exec(plain)?.[1]);
    if (chord) action = { op: 'keys', chord };
  }
  if (!action && phrases && liveAliases) {
    const key = /^(?:press|hit)(?: the)? ([a-z]+)(?: key)?$/i.exec(plain)?.[1].toLowerCase();
    const pressed = driveKeys.find(name => name.toLowerCase() === key);
    const fields = pressed ? visible(reading).filter(control => isEditor(control) && control.focused) : [];
    const button = named(reading, plain, 'button'), chord = shortcut(reading, plain.toLowerCase());
    if (pressed && fields.length === 1) action = { op: 'press', id: fields[0].id, key: pressed };
    else if (chord) action = button ? { op: 'click', id: button.id } : { op: 'keys', chord };
  }
  return action;
}

/** Whether these words are an instant command in some window, so that "and" between two of them can only join two steps. */
function isCommand(text: string) {
  const plain = text.toLowerCase().replace(/[.!]+$/, '');
  // A named control may appear only on a later reading. Key, typing, scrolling and positional-tab forms have a finite grammar.
  const key = /^(?:press|hit)(?: the)? ([a-z]+)(?: key)?$/.exec(plain)?.[1];
  return /^(?:click|press|open|select|choose|switch to) .+$|^scroll (?:up|down)(?: [1-5])?$|^type "[a-z0-9 .,:;%?!'()-]{1,1000}"$|^(?:go )?back$|^(?:(?:go|switch) to |open |select )?(?:the )?(?:tab [1-9]\d?|(?:first|second|third|fourth|fifth|last) tab)$/.test(plain)
    || driveKeys.some(value => value.toLowerCase() === key)
    || [fixedPhrases, views, shortcuts, tabShortcuts, browserShortcuts].some(list => Object.hasOwn(list, plain));
}

/** "Click Home, then scroll down" as its parts, or undefined unless every part is a command of its own. Quoted text is never cut. */
function partsOf(goal: string) {
  const quotes: string[] = [];
  const marked = goal.trim().replace(/"[^"]*"/g, quote => '"' + (quotes.push(quote) - 1) + '"');
  const parts = marked.split(/,? and then |,? then |,? and |, /i).map(part => part.trim().replace(/"(\d+)"/g, (_, index) => quotes[+index]));
  return parts.length > 1 && parts.every(isCommand) ? parts : undefined;
}

/** A control ID can be reused on a fresh reading. Use its visible semantic identity instead. */
function sameTarget(step: Completed, action: Action, reading: Reading) {
  if (!('id' in action) || !('id' in step)) return false;
  const target = reading.controls.find(item => !item.hidden && item.id === action.id);
  return !!target && step.control !== undefined && step.control.toLowerCase() === target.label.toLowerCase() && step.kind === target.kind;
}

export function sameReceipt(step: Completed, action: Action, reading: Reading): boolean {
  if (step.op !== action.op) return false;
  if ('id' in action && !sameTarget(step, action, reading)) return false;
  switch (action.op) {
    case 'type': return step.op === 'type' && step.text === action.text;
    case 'press': return step.op === 'press' && step.key === action.key;
    case 'scroll': return step.op === 'scroll' && step.ticks === action.ticks;
    case 'keys': return step.op === 'keys' && step.chord === action.chord;
    case 'view': return step.op === 'view' && step.name === action.name;
    case 'wait': return step.op === 'wait' && step.ms === action.ms;
    default: return true;
  }
}

/** After a direct prefix, the model can help only with the commands still outstanding. */
export function remainingChain(goal: string, completed: readonly Completed[]) {
  const parts = partsOf(goal);
  if (!parts || completed[0]?.instant !== 'part') return undefined;
  const firstOther = completed.findIndex(step => step.instant !== 'part');
  const count = firstOther < 0 ? completed.length : firstOther;
  return count < parts.length ? { goal: parts.slice(count).join(', then '), prefix: completed.slice(0, count) } : undefined;
}

/** An instant step and whether the request is done after it. */
export type FastStep = { action: Action; part: 'whole' | 'part'; last: boolean };

/**
 * The next step of a request Drive can do without asking the model, or undefined. Once the model had to help with a part,
 * the rest is the model's too, because nobody can tell which part its steps belonged to.
 */
export function fastStep(goal: string, reading: Reading, completed: readonly Completed[]): FastStep | undefined {
  const done: FastStep = { action: { op: 'done' }, part: 'whole', last: true };
  if (completed.some(step => step.instant === 'whole')) return done;
  const parts = partsOf(goal);
  if (parts) {
    if (!completed.every(step => step.instant === 'part')) return undefined;
    if (completed.length >= parts.length) return done;
    const action = find(parts[completed.length], reading);
    return action && { action, part: 'part', last: completed.length + 1 === parts.length };
  }
  if (completed.some(step => step.instant)) return undefined;
  const action = find(goal, reading);
  if (!action) return undefined;
  if (completed.some(step => sameReceipt(step, action, reading))) return done;
  // A partial write isn't proof that a whole literal was typed, and repeating it could duplicate text.
  if (action.op === 'type' && completed.some(step => step.op === 'type' && sameTarget(step, action, reading))) return undefined;
  return { action, part: 'whole', last: true };
}

/** One step only, for Guide, Pointer-free and the examples. */
export function fastAction(goal: string, reading: Reading, completed: readonly Action[], phrases = true): Action | undefined {
  const action = find(goal, reading, phrases, false);
  if (!action) return undefined;
  return completed.length ? { op: 'done' } : action;
}
