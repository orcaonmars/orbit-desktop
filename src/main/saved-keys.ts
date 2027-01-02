import type { Connection } from '../shared';
import type { SavedKeys } from './fleet/service';
import { providerBinding } from './provider';

/**
 * Lets Task fleet use keys saved in Settings. The window and `Pagoda --task` share this,
 * so a key linked from Settings works the same in both. Each read looks up the connection
 * again, so a key changed or removed in Settings applies at once.
 */
export function settingsKeys(connections: () => readonly Connection[], key: (id: string, binding: string) => Promise<string>): SavedKeys {
  return {
    list: () => connections().filter(item => item.keyMask)
      .map(item => ({ connectionId: item.id, provider: item.kind, name: item.name, mask: item.keyMask!.slice(-4), url: item.url })),
    read: async connectionId => {
      const connection = connections().find(item => item.id === connectionId && item.keyMask);
      return connection ? key(connection.id, providerBinding(connection)) : undefined;
    },
  };
}
