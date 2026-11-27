function versionParts(version: string | undefined): [number, number, number] | undefined {
  if (typeof version !== 'string') return undefined;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][0-9a-zA-Z.+-]+)?$/.exec(version);
  if (!match) return undefined;
  const result: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return result.every(Number.isSafeInteger) ? result : undefined;
}

function compareVersions(left: number[], right: number[], includePatch: boolean) {
  return left[0] - right[0] || left[1] - right[1] || (includePatch ? left[2] - right[2] : 0);
}

export function shouldShowWhatsNew(lastSeen: string | undefined, current: string, hadSavedData: boolean): boolean {
  const next = versionParts(current);
  const previous = versionParts(lastSeen);
  return Boolean(next && (previous ? compareVersions(previous, next, false) < 0 : hadSavedData));
}

export function whatsNewDecision(lastSeen: string | undefined, current: string, hadSavedData: boolean,
  sessionOnly: boolean, closed = false): { show: boolean; record?: string } {
  const next = versionParts(current);
  if (!next || sessionOnly) return { show: false };
  const show = !closed && shouldShowWhatsNew(lastSeen, current, hadSavedData);
  if (show) return { show };
  const previous = versionParts(lastSeen);
  return !previous || compareVersions(previous, next, true) < 0 ? { show, record: current } : { show };
}

export const whatsNewTitle = "What's new in Orbit 0.2";
export const whatsNewItems = [
  ['A new look', 'Night, Paper and Midnight themes, five accents and a reading font you can pick.'],
  ['Voice typing', 'Press Ctrl+Shift+Space and talk. Windows turns your words into text on this PC.'],
  ['Quick ask', 'Ask from any app with a shortcut. Turn it on in Settings, General.'],
  ['Projects', 'Keep chats, instructions and files together for one piece of work.'],
  ['Archive and pin', 'Put chats away without deleting them, or pin the ones you use most.'],
  ['Edit and try again', 'Change a message or ask again, then use the arrows to compare versions.'],
  ['Compare models', 'Ask another model the same thing and read both replies side by side.'],
  ['Canvas', 'Open code or a long reply next to the chat to preview, copy or save it.'],
  ['Temporary chat', 'A chat that is never saved and skips memory.'],
  ['Personal', 'Tell Orbit your name and how you like replies.'],
] as const;
