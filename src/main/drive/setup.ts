import { helperPath } from '../helper-path';
import { execFile } from 'node:child_process';
import type { DriveSetup } from '../../drive-types';
import { isKeylessProvider, isLocalProvider, requiresProviderKey, type Connection } from '../../shared';
import { recipientOf } from '../provider';

function probeDesktop() {
  return new Promise<boolean>(resolve => {
    execFile(helperPath('OrbitDrive.exe'), ['--check-desktop'], { windowsHide: true, encoding: 'utf8',
      timeout: 3500, maxBuffer: 1024, env: { SystemRoot: process.env.SystemRoot } },
    (error, text) => resolve(!error && text.trim() === '{"desktop":true}'));
  });
}

/** Reads only the selected connection configuration. The probe checks the Windows desktop, not its contents. */
export async function driveSetup(connection: Connection | undefined, check: boolean, windows: boolean,
  probe = probeDesktop): Promise<DriveSetup> {
  const desktop = windows ? check ? await probe().catch(() => false) ? 'ready' : 'unavailable' : 'unchecked' : 'unsupported';
  if (!connection?.model.trim()) return { desktop, model: 'missing-model' };
  try {
    const recipient = isKeylessProvider(connection.kind) && !isLocalProvider(connection.kind) ? 'ChatGPT through your installed client'
      : recipientOf(connection);
    return { desktop, model: requiresProviderKey(connection.kind) && !connection.keyMask ? 'missing-key' : 'ready', recipient };
  } catch { return { desktop, model: 'invalid-destination' }; }
}
