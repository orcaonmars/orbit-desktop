import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { cleanPageText, isPrivateAddress, pageForModel } from './browse';
import { publicPage } from './page-scope';
import { isStandInAddress, realAddresses } from './site-address';

export type PageReader = (url: string, signal: AbortSignal) => Promise<string>;
const maxBytes = 512 * 1024;
const refused = 'This page could not be read safely. Choose a public text page and try again.';
const restricted = new BlockList();
for (const [network, prefix] of [['192.88.99.0', 24], ['198.51.100.0', 24], ['203.0.113.0', 24]] as const) {
  restricted.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  restricted.addSubnet(network, prefix, 'ipv6');
}

function publicAddress(address: string) {
  if (isPrivateAddress(address) || address.includes('%')) return false;
  if (isIP(address) === 4) return !restricted.check(address, 'ipv4');
  // Only global unicast IPv6, excluding special-purpose and transition networks.
  return isIP(address) === 6 && /^[23][\da-f]{3}:/i.test(address) && !restricted.check(address, 'ipv6');
}

const excluded = new Set(['head', 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math',
  'form', 'input', 'button', 'select', 'option', 'textarea', 'audio', 'video', 'canvas']);
const blocks = new Set(['p', 'div', 'br', 'li', 'td', 'th', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article']);

/** Parse as inert data: no renderer, browser profile, script evaluation or subrequests. */
function bodyText(html: string) {
  let remaining = 12_000;
  const deadline = performance.now() + 500;
  const document = parse(html, { treeAdapter: {
    ...defaultTreeAdapter,
    createElement(tagName, namespace, attrs) {
      if (--remaining < 0 || attrs.length > 128 || performance.now() > deadline) throw new Error(refused);
      return defaultTreeAdapter.createElement(tagName, namespace, attrs);
    },
  } });
  const stack: DefaultTreeAdapterTypes.Node[] = [document];
  const output: string[] = [];
  while (stack.length) {
    const node = stack.pop()!;
    if ('value' in node) output.push(node.value);
    if (!('childNodes' in node)) continue;
    if ('tagName' in node) {
      if (excluded.has(node.tagName) || node.attrs.some(attr => attr.name === 'hidden' || (attr.name === 'aria-hidden' && attr.value === 'true'))) continue;
      if (blocks.has(node.tagName)) output.push('\n');
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return output.join('');
}

async function readResponse(response: IncomingMessage, signal: AbortSignal) {
  try {
    const headers = response.headers;
    const type = /^text\/(html|plain)\s*(?:;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/i.exec(headers['content-type'] ?? '');
    if (response.statusCode !== 200 || !type || headers['content-disposition'] || headers.location ||
        (headers['content-encoding'] && headers['content-encoding'] !== 'identity') || Number(headers['content-length']) > maxBytes) {
      throw new Error(refused);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > maxBytes) throw new Error(refused);
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    if (!response.complete) throw new Error(refused);
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const text = cleanPageText(type[1].toLowerCase() === 'html' ? bodyText(raw) : raw, 6400);
    if (!text) throw new Error(refused);
    return text;
  } finally {
    response.destroy();
  }
}

/** One anonymous GET. Resolve once, validate all answers, then pin the connection with normal TLS host checks. */
async function requestPage(url: URL, signal: AbortSignal): Promise<string> {
  let addresses = await lookup(url.hostname + '.', { all: true });
  // Behind a VPN that hides where sites are, connect to the real address. It passes the same checks as any other.
  if (addresses.some(item => isStandInAddress(item.address)) && addresses.every(item => isStandInAddress(item.address) || publicAddress(item.address))) {
    addresses = (await realAddresses(url.hostname, signal)).map(address => ({ address, family: isIP(address) }));
  }
  signal.throwIfAborted();
  if (!addresses.length || !addresses.every(item => publicAddress(item.address))) throw new Error(refused);
  const selected = addresses.find(item => item.family === 4) ?? addresses[0];
  return new Promise<string>((resolve, reject) => {
    const request = get({
      hostname: selected.address, servername: url.hostname, port: 443, path: url.pathname,
      headers: { Host: url.hostname, Accept: 'text/html, text/plain', 'Accept-Encoding': 'identity' },
      agent: false, rejectUnauthorized: true, maxHeaderSize: 16_384, signal,
    }, response => { readResponse(response, signal).then(resolve, reject); });
    request.once('error', reject);
  });
}

export const readPublicPage: PageReader = async (value, owner) => {
  const url = publicPage(value);
  owner.throwIfAborted();
  const signal = AbortSignal.any([owner, AbortSignal.timeout(15_000)]);
  let cancel!: () => void;
  const ended = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const text = await Promise.race([requestPage(url, signal), ended]);
    signal.throwIfAborted();
    return pageForModel({ url: url.href, title: '', text, links: [] });
  } catch {
    owner.throwIfAborted();
    throw new Error(signal.aborted ? 'Reading this page took too long. Try again.' : refused);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
};
