import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import qrcode from 'qrcode-generator';
import { generateKeyPair, publicKeyFor, type KeyPair } from './noise';
import { defaultBridgeConfig, type BridgeConfig } from './server';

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
  if (Number.isInteger(data.port) && (data.port as number) >= 1024 && (data.port as number) <= 65535) config.port = data.port as number;
  for (const raw of Array.isArray(data.folders) ? data.folders.slice(0, 20) : []) {
    const item = raw as Record<string, unknown>;
    if (typeof item?.id === 'string' && idPattern.test(item.id) && typeof item.path === 'string' && isAbsolute(item.path) && item.path.length < 1024) {
      config.folders.push({ id: item.id, path: item.path, name: typeof item.name === 'string' ? item.name.slice(0, 80) : 'Folder' });
    }
  }
  for (const raw of Array.isArray(data.devices) ? data.devices.slice(0, 20) : []) {
    const item = raw as Record<string, unknown>;
    if (typeof item?.id === 'string' && idPattern.test(item.id) && typeof item.key === 'string' && keyPattern.test(item.key)) {
      config.devices.push({ id: item.id, key: item.key, name: typeof item.name === 'string' ? item.name.slice(0, 60) : 'Phone',
        added: Number(item.added) || 0, ...(Number.isFinite(item.lastSeen) ? { lastSeen: item.lastSeen as number } : {}) });
    }
  }
  return config;
}

export async function loadBridgeConfig(directory: string) {
  try { return parseBridgeConfig(await readFile(join(directory, fileName), 'utf8')); }
  catch { return defaultBridgeConfig(); }
}

export async function saveBridgeConfig(directory: string, config: BridgeConfig) {
  await mkdir(directory, { recursive: true });
  const destination = join(directory, fileName);
  const temp = destination + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(config, null, 1), { flag: 'wx' });
    await rename(temp, destination);
  } finally { await rm(temp, { force: true }); }
}

/** The PC's long-term key. The private half is kept with the same Windows protection as model keys. */
export async function loadIdentity(read: () => Promise<string>, write: (value: string) => Promise<void>): Promise<KeyPair> {
  try {
    const privateKey = Buffer.from(await read(), 'base64url');
    if (privateKey.length === 32) return { privateKey, publicKey: publicKeyFor(privateKey) };
  } catch { /* Missing or unreadable: make a new one. Paired phones then need to pair again. */ }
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
