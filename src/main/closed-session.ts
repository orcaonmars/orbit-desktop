import type { App, Session } from 'electron';

// On Linux the owner's spelling dictionary comes through this session, from this address only.
const dictionaries = process.platform === 'linux' ? ';*.gvt1.com' : '';

/**
 * Cuts the app's own windows off from every network. They only load Pagoda's files, and main makes all real requests, but a
 * page's rules and request filters don't cover WebRTC: a visual or a Canvas page could still have reached a server with it.
 * Calls may only go through the proxy, and the proxy is a closed port. Call this before the first window opens.
 */
export async function closeSession(app: Pick<App, 'on'>, own: Session) {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session === own) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  });
  await own.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' + dictionaries });
}
