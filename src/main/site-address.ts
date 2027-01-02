import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress } from './browse';

/**
 * Clash, sing-box and similar VPNs can answer every name lookup on this PC with a stand-in address from 198.18.0.0/15 and
 * find the real one themselves. So for these addresses Pagoda can't see where a site is, and asks a public service instead.
 */
export function isStandInAddress(address: string) {
  return isIP(address) === 4 && /^198\.1[89]\./.test(address);
}

const inward = 'Pagoda does not open pages on this computer or your local network.';
const plain = 'Your VPN hides where sites are, so Pagoda opens only https pages while it is on.';
const unchecked = 'Your VPN hides where sites are, and Pagoda could not check this one. Try again.';

// Encrypted, and reached by address, so the VPN's own name service has no say in the answer. The second one works in mainland China.
const services = ['https://1.1.1.1/dns-query', 'https://223.5.5.5/resolve'];
const kinds = [['A', 1, 4], ['AAAA', 28, 6]] as const;
const answerLimit = 65_536;

async function ask(service: string, host: string, [type, code, family]: typeof kinds[number], signal?: AbortSignal) {
  const late = AbortSignal.timeout(2000);
  const response = await fetch(service + '?name=' + encodeURIComponent(host) + '&type=' + type, {
    headers: { Accept: 'application/dns-json' }, redirect: 'error', credentials: 'omit', signal: signal ? AbortSignal.any([signal, late]) : late,
  });
  const text = response.ok ? await response.text() : '';
  if (!text || text.length > answerLimit) throw new Error(unchecked);
  const { Status: status, Answer: answers = [] } = JSON.parse(text) as { Status?: unknown; Answer?: { type?: unknown; data?: unknown }[] };
  // 3 means that the name doesn't exist. Anything else but 0 is no answer at all.
  if (status === 3) return [];
  if (status !== 0 || !Array.isArray(answers)) throw new Error(unchecked);
  const addresses = answers.filter(answer => answer?.type === code).map(answer => answer.data);
  if (!addresses.every((address): address is string => typeof address === 'string' && isIP(address) === family)) throw new Error(unchecked);
  return addresses;
}

/** Where a site really is, whatever the VPN says. Only asked when its name leads to a stand-in address. */
export async function realAddresses(host: string, signal?: AbortSignal): Promise<string[]> {
  for (const service of services) {
    signal?.throwIfAborted();
    try { return (await Promise.all(kinds.map(kind => ask(service, host, kind, signal)))).flat(); }
    catch { /* Blocked or offline. Ask the next one. */ }
  }
  signal?.throwIfAborted();
  throw new Error(unchecked);
}

export interface SiteLookup {
  /** What this PC's own name service says. */
  lookup?: (host: string) => Promise<{ address: string }[]>;
  real?: (host: string) => Promise<string[]>;
}

/**
 * Fails when a site name leads to this computer or the local network, so a public name can't point inward. Behind a VPN with
 * stand-in addresses, the real address must be public too, and the page must use https: a device at home has no certificate
 * for someone else's site name, so the connection ends before anything is sent if the VPN does lead there.
 */
export async function checkSite(url: string, { lookup: find, real = realAddresses }: SiteLookup = {}) {
  const { hostname, protocol } = new URL(url);
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error(inward);
    return;
  }
  const addresses = (await (find ? find(host) : lookup(host, { all: true, verbatim: true })).catch(() => [])).map(entry => entry.address);
  if (!addresses.length) throw new NoSuchSite();
  if (addresses.some(address => isPrivateAddress(address) && !isStandInAddress(address))) throw new Error(inward);
  if (!addresses.some(isStandInAddress)) return;
  if (protocol !== 'https:') throw new Error(plain);
  const found = await real(host);
  if (!found.length) throw new NoSuchSite();
  if (found.some(isPrivateAddress)) throw new Error(inward);
}

export class NoSuchSite extends Error {
  constructor() { super('Pagoda could not find that site.'); }
}
