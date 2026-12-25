/** Over its button, as message menus always did, or under it when the part above is too short and there is more room below. */
export function opensDown(button: { top: number; bottom: number }, menu: number, view: { top: number; bottom: number }) {
  const above = button.top - view.top, below = view.bottom - button.bottom;
  return menu > above && below > above;
}

/** The first message of a chat has no room over it, so its menus would open behind the header. */
export function startMenuSides() {
  // Toggle doesn't bubble, so it is caught on the way down.
  document.addEventListener('toggle', event => {
    const menu = event.target as HTMLElement;
    if (!(menu instanceof HTMLDetailsElement) || !menu.open || !menu.matches('.messages .message-menu')) return;
    const list = menu.querySelector<HTMLElement>('.flyout'), pane = menu.closest('.messages');
    if (!list || !pane) return;
    const down = opensDown(menu.getBoundingClientRect(), list.offsetHeight, pane.getBoundingClientRect());
    menu.toggleAttribute('data-down', down);
    // In a short window the end of the menu can still be under the message box.
    if (down) list.scrollIntoView({ block: 'nearest' });
  }, true);
}
