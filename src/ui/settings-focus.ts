let wanted = '';
function focusSection(id: string) {
  const title = document.getElementById(id);
  title?.scrollIntoView(); title?.focus({ preventScroll: true });
  return Boolean(title);
}
/** Settings loads on demand. When it isn't open yet, it moves focus here itself once it is. */
export function showSection(id: string) { wanted = focusSection(id) ? '' : id; }
/** For Settings as it opens: true when it was opened for one section, which then has focus. */
export function openedForSection() {
  const id = wanted;
  wanted = '';
  return Boolean(id) && focusSection(id);
}
