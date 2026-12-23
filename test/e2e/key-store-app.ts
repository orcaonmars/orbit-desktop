// One step of scripts/key-store-e2e.mjs: saves or opens a synthetic key with the real Electron key store code.
import { app } from 'electron';
import { Storage } from '../../src/main/storage';

const [step, directory] = [process.env.ORBIT_STEP, process.env.ORBIT_KEYS!];
const finish = (result: string) => { process.stdout.write('RESULT ' + result + '\n'); app.exit(0); };
setTimeout(() => finish('no answer from the key store'), 20_000);
void app.whenReady().then(async () => {
  const storage = new Storage(directory);
  try {
    if (step === 'save') await storage.storeKey('test', 'synthetic-key', 'test');
    finish(await storage.key('test', 'test'));
  } catch (error) { finish((error as Error).message); }
});
