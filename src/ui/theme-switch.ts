let last: string | undefined;

/** Sets the theme. Colors change at once: for one frame nothing fades from the old theme to the new one. */
export function setTheme(theme: string) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (window.orbit.platform) root.dataset.platform = window.orbit.platform;
  if (last !== undefined && last !== theme) {
    root.classList.add('theme-switching');
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  }
  last = theme;
}
