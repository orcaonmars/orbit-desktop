import type { KeyboardEvent } from 'react';

export type ListOrientation = 'vertical' | 'horizontal';

/**
 * Where focus or selection goes in a list of `count` items when `key` is pressed.
 * Arrows wrap around, Home and End jump to the ends. Returns undefined for any
 * other key, or when the list is empty, so the caller leaves the event alone.
 */
export function nextIndex(key: string, index: number, count: number, orientation: ListOrientation = 'vertical'): number | undefined {
  if (count <= 0) return undefined;
  const forward = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  const back = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
  const start = index < 0 || index >= count ? -1 : index;
  if (key === forward) return (start + 1) % count;
  if (key === back) return start < 0 ? count - 1 : (start - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return undefined;
}

/** True when the key is one that should stay with a text field, such as Home and End moving the caret. */
export function keepsTextKey(key: string, target: EventTarget | null) {
  const element = target as { tagName?: string; type?: string } | null;
  const tag = element?.tagName?.toLowerCase();
  const text = tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'button', 'range'].includes(element?.type ?? ''));
  return text && (key === 'Home' || key === 'End' || key === 'ArrowLeft' || key === 'ArrowRight');
}

/**
 * Moves focus between the enabled buttons inside the element that handles the key.
 * Use it as an onKeyDown handler on a menu, toolbar or segmented group.
 * A button marked data-beside belongs to its row and is passed over.
 */
export function moveFocus(event: KeyboardEvent<HTMLElement>, orientation: ListOrientation = 'vertical') {
  if (keepsTextKey(event.key, event.target)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled,[data-beside]), [role="menuitem"], [role="option"]'));
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = nextIndex(event.key, index, items.length, orientation);
  if (next === undefined) return;
  event.preventDefault();
  items[next]?.focus();
}

/** Keep Tab inside a modal without taking arrow keys from text fields or native controls. */
export function keepDialogFocus(event: { key: string; shiftKey: boolean; currentTarget: HTMLElement;
  target: EventTarget | null; preventDefault(): void }) {
  if (event.key !== 'Tab') return;
  const modal = event.currentTarget.querySelector<HTMLElement>('[aria-modal="true"]') ?? event.currentTarget;
  const items = [...modal.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]',
  )].filter(item => item.tabIndex >= 0 && item.getClientRects().length && !item.closest('[inert]'));
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (event.shiftKey ? event.target === first : event.target === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
