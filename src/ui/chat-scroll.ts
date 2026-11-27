/** Pure scroll-state calculation so long-chat navigation can be tested without a browser. */
export type ScrollPosition = Pick<HTMLElement, 'scrollHeight' | 'clientHeight' | 'scrollTop'>;

/** Only suggest jumping down when useful content is genuinely below the viewport. */
export function shouldShowJumpToLatest(position: ScrollPosition, hasMessages: boolean): boolean {
  if (!hasMessages) return false;
  const { scrollHeight, clientHeight, scrollTop } = position;
  if (![scrollHeight, clientHeight, scrollTop].every(Number.isFinite)) return false;
  return Math.max(0, scrollHeight - clientHeight - scrollTop) > 120;
}
