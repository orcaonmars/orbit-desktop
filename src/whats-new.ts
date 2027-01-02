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

export const whatsNewTitle = "What’s new in Pagoda 0.3";
export const whatsNewItems = [
  ['Goal plans', 'Split a project goal into tasks, let a local model draft them, then combine the results on a new branch.'],
  ['Snip to ask', 'Drag over part of any window with a shortcut, then ask about it in Quick ask. Nothing is sent until you ask.'],
  ['Provider relay', 'When a provider is busy or over its limit, review the exact text, then send it to your next provider.'],
  ['Plan and review', 'Choose a planning model, review proposed edits and restore a checkpoint when you need to.'],
  ['Task fleet', 'Run several tasks with separate turn limits. Pause one without interrupting the rest.'],
  ['Phone access', 'Pair Android to follow a plan and review changes away from your desk.'],
  ['More ways to chat', 'Press Enter during a reply to queue a follow-up, fork a conversation or export it as Markdown.'],
  ['Tool permissions', 'Decide what can run, what needs review and what stays blocked.'],
] as const;
