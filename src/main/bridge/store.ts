import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import qrcode from 'qrcode-generator';
import { generateKeyPair, publicKeyFor, type KeyPair } from './noise';
import { KeyStoreError } from '../key-store';
import { defaultBridgeConfig, deviceId, type BridgeConfig } from './server';

const fileName = 'phone-bridge.json';
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const keyPattern = /^[A-Za-z0-9_-]{43}$/;

/** Reads the saved phone settings, dropping anything malformed. Paired phones' public keys are not secret. */
export function parseBridgeConfig(text: string): BridgeConfig {
  const config = defaultBridgeConfig();
  let data: Record<string, unknown>;
  try { data = JSON.parse(text) as Record<string, unknown>; } catch { return config; }
  if (!data || typeof data !== 'object') return config;
  config.enabled = data.enabled === true;
  config.tailnet = data.tailnet === true;
  config.fleetAccess = data.fleetAccess === true;
  config.approveResults = data.approveResults === true;
  config.approveSettings = data.approveSettings === true;
  config.approvePulls = data.approvePulls === true;
  config.chatSync = data.chatSync === true;
  config.models = data.models === true;
  if (Number.isInteger(data.port) && (data.port as number) >= 1024 && (data.port as number) <= 65535) config.port = data.port as number;
  for (const raw of Array.isArray(data.folders) ? data.folders.slice(0, 20) : []) {
    const item = raw as Record<string, unknown>;
    if (typeof item?.id === 'string' && idPattern.test(item.id) && typeof item.path === 'string' && isAbsolute(item.path) && item.path.length < 1024) {
      config.folders.push({ id: item.id, path: item.path, name: typeof item.name === 'string' ? item.name.slice(0, 80) : 'Folder',
        ...(typeof item.workspaceId === 'string' && /^\d{1,24}:\d{1,24}$/.test(item.workspaceId) ? { workspaceId: item.workspaceId } : {}) });
    }
  }
  for (const raw of Array.isArray(data.devices) ? data.devices.slice(0, 20) : []) {
    const item = raw as Record<string, unknown>;
    if (typeof item?.id === 'string' && idPattern.test(item.id) && typeof item.key === 'string' && keyPattern.test(item.key)) {
      const key = Buffer.from(item.key, 'base64url');
      if (key.toString('base64url') !== item.key || deviceId(key) !== item.id || key.every(byte => byte === 0)
        || config.devices.some(device => device.id === item.id)) continue;
      config.devices.push({ id: item.id, key: item.key, name: typeof item.name === 'string' ? item.name.slice(0, 60) : 'Phone',
        added: Number(item.added) || 0, ...(Number.isFinite(item.lastSeen) ? { lastSeen: item.lastSeen as number } : {}) });
    }
  }
  return config;
}

export async function loadBridgeConfig(directory: string) {
  const path = join(directory, fileName);
  let text: string;
  try { text = await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultBridgeConfig();
    // Starting with empty settings would save over the paired phones and shared folders.
    throw new Error('Orbit could not read the phone settings, so it left them alone. Restart Orbit to try again.', { cause: error });
  }
  try { JSON.parse(text); }
  catch { await rename(path, `${path}.${randomUUID()}.damaged`); }
  return parseBridgeConfig(text);
}

export async function saveBridgeConfig(directory: string, config: BridgeConfig) {
  await mkdir(directory, { recursive: true });
  const destination = join(directory, fileName);
  const temp = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(config, null, 1), { flag: 'wx', flush: true });
    await rename(temp, destination);
  } finally { await rm(temp, { force: true }); }
}

export const phoneKeyChanged = 'Orbit could not open the phone key with the current key store. Switch back to the one you used before and restart Orbit. Or delete credential-phone-identity.bin from the Orbit data folder, restart Orbit and pair again.';

/**
 * The PC's long-term key. The private half is kept with the same system protection as model keys.
 * Paired phones trust only this key, so one that exists but can't be read now is not replaced while a phone is paired.
 */
export async function loadIdentity(read: () => Promise<string>, write: (value: string) => Promise<void>, paired = false): Promise<KeyPair> {
  let saved = '';
  try { saved = await read(); }
  catch (error) {
    // On Linux a locked or different key store can come back, so its key is never replaced.
    if (error instanceof KeyStoreError) throw error.reason === 'changed' ? new Error(phoneKeyChanged, { cause: error }) : error;
    const missing = error instanceof Error && (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
    if (paired && !missing) {
      throw new Error('Orbit could not open the phone key, so it left your paired phones alone. Restart Orbit to try again. If this keeps happening, delete credential-phone-identity.bin from the Orbit data folder and pair again.', { cause: error });
    }
  }
  const privateKey = Buffer.from(saved, 'base64url');
  if (privateKey.length === 32) return { privateKey, publicKey: publicKeyFor(privateKey) };
  const pair = generateKeyPair();
  await write(pair.privateKey.toString('base64url'));
  return pair;
}

/** An SVG path for the QR code, drawn by the renderer without any image URL. */
export function qrPath(text: string) {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) if (code.isDark(row, column)) path += 'M' + column + ' ' + row + 'h1v1h-1z';
  }
  return { size, path };
}
