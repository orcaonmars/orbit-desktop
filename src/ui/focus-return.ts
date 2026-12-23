// Remembers which control opened a dialog or full page screen so focus can go back to it on close.
let restored: HTMLElement | undefined;

export function rememberOpener(): () => void {
  if (typeof document === 'undefined') return () => {};
  const active = document.activeElement;
  const control = active instanceof HTMLElement && active !== document.body ? active : undefined;
  // A choice in a menu disappears with its menu. Focus then goes back to the button that opened the menu.
  const opener = control?.closest('.flyout')?.closest('details')?.querySelector('summary') ?? control;
  return () => {
    if (!opener?.isConnected) return;
    opener.focus();
    restored = opener;
  };
}

/** A menu that closed with Escape put focus back on its button. Keep it there instead of moving to the message box. */
export function keepRestoredFocus() {
  restored = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
}

/** Returns the control focus went back to, once, if it still holds focus. */
export function takeRestoredFocus(): HTMLElement | undefined {
  const value = restored;
  restored = undefined;
  return value?.isConnected && document.activeElement === value ? value : undefined;
}
