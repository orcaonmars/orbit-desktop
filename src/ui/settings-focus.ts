let wanted: string[] = [];
let shown: ReturnType<typeof setTimeout> | undefined;
/** Moves focus to a part of Settings and marks its border for a moment, so the eye finds it too. */
function focusSection(ids: string[]) {
  const target = ids.map(id => document.getElementById(id)).find(Boolean);
  if (!target) return false;
  const field = target.matches('input, select, textarea');
  if (!field && !target.hasAttribute('tabindex')) target.tabIndex = -1;
  target.scrollIntoView(field ? { block: 'center' } : undefined);
  target.focus({ preventScroll: true });
  const mark = (field ? target.closest('label.checkbox') : target.closest('.setting-card')) ?? target;
  document.querySelector('[data-flash]')?.removeAttribute('data-flash');
  clearTimeout(shown);
  mark.setAttribute('data-flash', '');
  shown = setTimeout(() => mark.removeAttribute('data-flash'), 1200);
  return true;
}
/** Settings loads on demand. When it isn't open yet, it moves focus here itself once it is. The first part that is there counts. */
export function showSection(...ids: string[]) { wanted = focusSection(ids) ? [] : ids; }
/** For Settings as it opens: true when it was opened for one section, which then has focus. */
export function openedForSection() {
  const ids = wanted;
  wanted = [];
  return ids.length > 0 && focusSection(ids);
}

/** The part of Settings that a message sends people to, or nothing when it names none. */
export function settingFor(message: string): string[] | undefined {
  if (/\bunder Fleet keys\b/.test(message)) return ['settings-keys'];
  if (/\bmcp\.json\b|Choose (?:Check|Sign in) in Settings|Check this server in Settings/.test(message)) return ['settings-mcp'];
  if (/\bScreen and voice control\b|\bDrive\b.*\bSettings\b/.test(message)) return ['drive-title'];
  if (/\bweb pages\b.*\bSettings\b/i.test(message)) return ['browse-pages', 'settings-approvals'];
  if (!/Settings > Model connection|\b(?:connection|model|ChatGPT)\b.*\bSettings\b|\bsign in from Settings\b/i.test(message)) return undefined;
  const field = /\bkey\b/i.test(message) ? 'connection-key' : /\baddress\b/.test(message) ? 'connection-url' : /\bmodel in\b/.test(message) ? 'connection-model' : '';
  return [...field ? [field] : [], 'settings-connection'];
}
