import type { Session } from 'electron';
import { isPrivateAddress } from './browse';
import { systemNetwork } from './installed-cli';

type Network = Pick<Session, 'resolveProxy' | 'fetch'>;

/** Finding a proxy can wait on a script from the network. A request doesn't wait longer than this for the answer. */
export const proxyWait = 3000;

/** This PC and the devices around it. They are reached directly, as a proxy elsewhere can't see them. */
function nearby(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  return !host.includes('.') && !host.includes(':') || /\.(?:local|localhost|lan|home\.arpa)$/.test(host) || isPrivateAddress(host);
}

async function usesProxy(network: Network, address: string) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const url = new URL(address);
    if (!/^https?:$/.test(url.protocol) || nearby(url)) return false;
    const late = new Promise<string>(resolve => { timer = setTimeout(resolve, proxyWait, 'DIRECT'); });
    // Such as "PROXY 127.0.0.1:7890;DIRECT". The system would try the first one first.
    return !/^\s*(?:DIRECT\b|$)/i.test(await Promise.race([network.resolveProxy(url.href), late]));
  } catch { return false; } finally { clearTimeout(timer); }
}

/**
 * Node's requests don't know the proxy set in the system's settings, so a service that a browser reaches could be out of
 * reach for Pagoda. A request the system would send through a proxy goes through Chromium's network, which also handles
 * setup scripts and SOCKS. All others stay with Node. It looks each time, so a proxy turned on later needs no restart.
 */
export function throughSystemProxy(direct: typeof fetch, network: Network): typeof fetch {
  return async (input, init) => {
    const address = input instanceof Request ? input.url : String(input);
    if (!await usesProxy(network, address)) return direct(input, init);
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    try {
      // No cookies and nothing on disk, the same as Node.
      return await network.fetch(input instanceof Request ? input : address, { ...init, credentials: 'omit', cache: 'no-store' });
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  };
}

/** Sends Pagoda's own requests the way the system's settings say. Call it once, after the app is ready. */
export function useSystemProxy(session: { fromPartition(name: string): Session }) {
  // Its own session, in memory: the windows' session is cut off from every network.
  const network = session.fromPartition('orbit-requests');
  network.setUserAgent('node', 'en');
  systemNetwork.resolveProxy = address => network.resolveProxy(address);
  globalThis.fetch = throughSystemProxy(globalThis.fetch, network);
}
