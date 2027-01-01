import type { RelayRoute } from './relay';

// On its own, so the window can start without the rest of the relay's rules.
/** Never silently re-enable a route when a changed model or saved credential is later restored. */
export function afterRelayEdit(route: RelayRoute | undefined, id: string, model?: string) {
  return route?.order.some(item => item.id === id && item.model !== model) ? undefined : route;
}
