import { createHash } from 'node:crypto';
import type { DriveGrant, DriveRequest, DriveScope } from '../../drive-types';
import { nativeText } from '../native-text';
import { driveLimits } from './planner';

/** How long "Allow for 2 hours" lasts. */
export const grantMs = 2 * 60 * 60_000;
const most = 20;
/** The no-F8 policy expanded beyond Notepad and Calculator. Never grandfather old Full grants. */
const fullPolicy = 2 as const;
const name = /^[\p{L}\p{N} _.()&+-]{1,60}$/u;

type App = { app: string; exe: string };
const program = (exe: string) => exe.toLowerCase();

export const scopeOf = ({ mode, vision, fullAuto, listen }: DriveRequest, recipient: string, endpoint = recipient): DriveScope =>
  // The dialog displays an origin, but two services can share one host. Persist no URL path.
  ({ to: mode === 'semantic' ? '' : createHash('sha256').update(JSON.stringify([recipient, endpoint])).digest('hex'),
    picture: mode !== 'semantic' && vision, acts: mode !== 'dry' && mode !== 'guide',
    automatic: mode === 'drive', full: fullAuto === true, listen: listen === true, ...(fullAuto === true && { fullPolicy }) });

function savedScope(value: unknown): DriveScope | undefined {
  const { to, picture, acts, automatic, full, listen, fullPolicy: policy } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const currentFull = full === true && policy === fullPolicy;
  return typeof to === 'string' && to.length <= 1000 && typeof picture === 'boolean' && typeof acts === 'boolean' && typeof automatic === 'boolean'
    && typeof full === 'boolean' && typeof listen === 'boolean' && (!automatic || acts) && (!full || automatic)
    ? { to, picture, acts, automatic, full: currentFull, listen, ...(currentFull && { fullPolicy }) } : undefined;
}

/** Grants that still count. Old Full grants retain their narrower ordinary/Ask permissions and require fresh Full consent. One without a scope is from an older version, so Pagoda asks again. One that ends later than two hours from now was made under another clock, so it no longer counts. */
export function liveGrants(value: unknown, now = Date.now()): DriveGrant[] {
  if (!Array.isArray(value)) return [];
  const list: DriveGrant[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { app, exe, until } = item as Record<string, unknown>;
    if (typeof app !== 'string' || !name.test(app) || typeof exe !== 'string' || !name.test(exe) || !/\.exe$/i.test(exe)) continue;
    if (typeof until !== 'number' || !Number.isFinite(until) || until <= now || until > now + grantMs) continue;
    const scope = savedScope((item as Record<string, unknown>).scope);
    if (scope && !list.some(other => program(other.exe) === program(exe))) list.push({ app, exe, until, scope });
  }
  return list.slice(-most);
}

export function withoutGrant(list: unknown, exe: string, now = Date.now()) {
  return liveGrants(list, now).filter(item => program(item.exe) !== program(exe));
}

export function withGrant(list: unknown, { app, exe }: App, scope: DriveScope, now = Date.now()) {
  return liveGrants([...withoutGrant(list, exe, now), { app, exe, until: now + grantMs, scope }], now);
}

/** Matched by program file, and only for a run that does no more than the owner read. The name an app shows is only for the owner to read. */
export function granted(list: unknown, { exe }: App, asked: DriveScope, now = Date.now()) {
  return liveGrants(list, now).some(({ exe: known, scope }) => program(known) === program(exe) && (!asked.to || asked.to === scope.to)
    && (['picture', 'acts', 'automatic', 'full', 'listen'] as const).every(part => scope[part] || !asked[part]));
}

/** What the owner agrees to, in at most six lines. Written from Pagoda's own rules, never by a model. */
export function consentPlan({ mode, goal, vision, listen, fullAuto }: DriveRequest, app: string, recipient: string): string[] {
  const live = mode === 'drive' || mode === 'ask';
  return [
    nativeText('In {0}: “{1}”', app, goal),
    mode === 'semantic' ? nativeText('Reads the names of its controls on this PC. No model is used.')
      : nativeText(vision ? 'Sends the names of its controls and a picture of the window to {0}.' : 'Sends the names of its controls to {0}.', recipient),
    ...(live ? [nativeText('Runs for at most {0} minutes, including pauses.', String(driveLimits.minutes))] : []),
    nativeText(mode === 'dry' ? 'Shows one step. Clicks and types nothing.'
      : mode === 'guide' ? 'Marks up to three controls. You do the clicking.'
        : fullAuto ? 'Full auto: recognized ordinary steps run at once. Paying, sending, deleting, signing in, installing and unknown steps wait for F8.'
          : mode === 'drive' ? 'Sending, paying and deleting always wait for F8.' : 'Every step waits for F8.'),
    ...(listen ? [nativeText('Windows listens for “stop” on this PC until it ends.')] : []),
    nativeText('Move the mouse to pause. Press Esc twice to stop.'),
  ];
}
