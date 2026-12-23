import type { SafeStorage } from 'electron';

/** The system key stores Electron can name on Linux. basic_text only scrambles with a built-in key. */
const protectedBackends: ReadonlySet<string> = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

/**
 * Electron marks what it encrypts with the key that did it: v11 comes from the system key store, v10 is
 * the same key in every copy of Electron. Electron uses v10 without an error when the key store is
 * missing, locked or refused, even though it still names that key store and says encryption is available.
 */
const keyStoreTag = 'v11';

export const keyStoreMessages = {
  none: "Orbit found no supported key store for this desktop, so it can't protect saved keys. Install GNOME Keyring, then start Orbit with --password-store=gnome-libsecret. Or use a local model without a key.",
  unknown: "Orbit couldn't check whether this desktop protects saved keys, so it didn't save or open one. Restart Orbit to try again, or use a local model without a key.",
  locked: "Your system key store is locked or missing, so Orbit didn't save or open the key. Open it with its password, or install GNOME Keyring or KWallet, then restart Orbit. Or use a local model without a key.",
  changed: "Orbit can't open this key with the current key store. It may have been saved with another one. Switch back and restart Orbit, or enter the key again. The saved file is unchanged.",
} as const;

/** Linux only: a key Orbit did not save or open because the system key store did not protect it. */
export class KeyStoreError extends Error {
  constructor(readonly reason: keyof typeof keyStoreMessages) {
    super(keyStoreMessages[reason]);
    this.name = 'KeyStoreError';
  }
}

/** The name comes from the desktop, so it can rule a key store out but never proves one was used. */
export function requireKeyStore(store: SafeStorage) {
  let backend: string;
  try { backend = store.getSelectedStorageBackend(); }
  catch { throw new KeyStoreError('unknown'); }
  if (backend === 'basic_text') throw new KeyStoreError('none');
  // Electron says unknown before the app is ready. A name Orbit does not know is not proof either.
  if (!protectedBackends.has(backend)) throw new KeyStoreError('unknown');
}

const sealedByKeyStore = (bytes: Buffer) => bytes.subarray(0, keyStoreTag.length).toString('latin1') === keyStoreTag;

/** Encrypts in memory and returns the bytes only when the system key store protects them. */
export async function sealWithKeyStore(store: SafeStorage, text: string): Promise<Buffer> {
  requireKeyStore(store);
  let sealed: Buffer | undefined;
  try { if (await store.isAsyncEncryptionAvailable()) sealed = await store.encryptStringAsync(text); }
  catch { /* Refused below. */ }
  if (!sealed || !sealedByKeyStore(sealed)) throw new KeyStoreError('locked');
  return sealed;
}

/** Opens bytes from sealWithKeyStore. The text must start with the prefix it was sealed with. */
export async function openWithKeyStore(store: SafeStorage, sealed: Buffer, prefix: string): Promise<string> {
  // Without this a locked key store looks the same as a key from another one.
  await sealWithKeyStore(store, prefix);
  let text: unknown;
  try { if (sealedByKeyStore(sealed)) text = (await store.decryptStringAsync(sealed)).result; }
  catch { /* Refused below. */ }
  // The wrong key can decrypt to noise without an error, and noise must never be taken for a key.
  if (typeof text !== 'string' || !text.startsWith(prefix)) throw new KeyStoreError('changed');
  return text;
}
