import { spawn } from 'node:child_process';
import { connect, isIPv4 } from 'node:net';
import { isAbsolute, win32 } from 'node:path';
import type { PhoneCheck } from '../../shared';

let knocked: number | undefined;
/** A phone got through to this PC, whatever came of it. Until then a firewall or the network may be in the way. */
export function noteKnock(at: number) { knocked = at; }
export const lastKnock = () => knocked;

/** Whether Pagoda's port answers at this PC's own address. Nothing is sent. Windows lets this through even when it blocks phones. */
export function answersAt(host: string, port: number, waitMs = 3000): Promise<boolean> {
  return new Promise(done => {
    const socket = connect({ host, port });
    const end = (ok: boolean) => { clearTimeout(timer); socket.destroy(); done(ok); };
    const timer = setTimeout(() => end(false), waitMs);
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

/** Reads what kind of network Windows takes this address's network for. It changes nothing. */
function readCategory(host: string): Promise<string> {
  const system = process.env.SystemRoot;
  if (process.platform !== 'win32' || !system || !win32.isAbsolute(system) || !isIPv4(host)) return Promise.resolve('');
  const command = `(Get-NetConnectionProfile -InterfaceIndex (Get-NetIPAddress -IPAddress '${host}').InterfaceIndex).NetworkCategory`;
  return new Promise(done => {
    let output = '';
    const child = spawn(win32.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { SystemRoot: system }, timeout: 15_000 });
    child.stdout.setEncoding('utf8').on('data', (text: string) => { if (output.length < 200) output += text; });
    child.on('error', () => done(''));
    child.on('close', () => done(output.trim()));
  });
}

export async function checkReach(host: string | undefined, port: number, answers = answersAt, category = readCategory): Promise<PhoneCheck> {
  if (!host) return { answers: false };
  const [ok, kind] = await Promise.all([answers(host, port), category(host).catch(() => '')]);
  return { answers: ok, host, ...(kind === 'Public' ? { network: 'public' as const }
    : kind === 'Private' || kind === 'DomainAuthenticated' ? { network: 'private' as const } : {}) };
}

/** The Windows page with the apps that may come through the firewall. The owner makes the change there. */
export function openFirewallApps(run: typeof spawn = spawn): Promise<void> {
  const system = process.env.SystemRoot;
  if (process.platform !== 'win32' || !system || !isAbsolute(system)) return Promise.reject(new Error('Open your firewall’s settings and allow Pagoda.'));
  return new Promise((done, failed) => {
    const child = run(win32.join(system, 'System32', 'control.exe'), ['/name', 'Microsoft.WindowsFirewall', '/page', 'pageConfigureApps'], { stdio: 'ignore', detached: true });
    child.once('error', () => failed(new Error('Windows didn’t open the firewall page. Open Windows Security, then Firewall.')));
    child.once('spawn', () => { child.unref(); done(); });
  });
}
