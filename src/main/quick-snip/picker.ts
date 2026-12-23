import { helperPath } from '../helper-path';
import { spawn } from 'node:child_process';
import type { DriveApps } from '../../drive-types';
import { ScreenReader } from '../drive/screen';
import { appAllowed } from '../drive/apps';

export type Region = { app: string; exe: string; width: number; height: number; png: Buffer };
const maxBytes = 4 * 1024 * 1024;
export const pickFailed = 'Could not snip this window. Try a smaller area in an unobstructed app without private fields.';
const invalid = () => new Error(pickFailed);

// One short-lived picker, not a screen stream. The helper sends only its two-field
// app identity until the foreground application passes the owner's own app policy.
export async function chooseRegion(signal: AbortSignal, apps: () => DriveApps) {
  if (process.platform !== 'win32' || signal.aborted) throw invalid();
  const child = spawn(helperPath('OrbitSnip.exe'), ['--choose-region'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { SystemRoot: process.env.SystemRoot },
  });
  return new Promise<Region | undefined>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let source: Pick<Region, 'app' | 'exe'> | undefined;
    let size = 0, done = false;
    const timeout = setTimeout(() => finish(1), 60_000);
    const cancel = () => finish(2);
    function clear() {
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
      size = 0;
    }
    function finish(code: number | null) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      try {
        if (code === 2 || signal.aborted) return resolve(undefined);
        if (code !== 0 || !source || !appAllowed(source, apps()) || size < 45) throw invalid();
        const png = Buffer.concat(chunks, size);
        const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
        if (png.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452' ||
            png.toString('hex', size - 12) !== '0000000049454e44ae426082' ||
            !width || !height || width > 1600 || height > 1600) {
          png.fill(0);
          throw invalid();
        }
        resolve({ ...source, width, height, png });
      } catch { reject(invalid()); }
      finally {
        clear();
        if (child.exitCode == null) child.kill();
      }
    }
    child.once('error', () => finish(1));
    child.stdin.once('error', () => finish(1));
    child.stdout.once('error', () => finish(1));
    child.once('close', finish);
    signal.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      if (done) { chunk.fill(0); return; }
      chunks.push(chunk);
      size += chunk.length;
      if (size > (source ? maxBytes : 1024)) return finish(1);
      if (source || !chunk.includes(10)) return;
      if (chunk.indexOf(10) !== chunk.length - 1) return finish(1);
      try {
        source = new ScreenReader().identify(JSON.parse(Buffer.concat(chunks).toString('utf8')), apps());
        if (!source.app.trim() || !source.exe.slice(0, -4).trim()) throw invalid();
        clear();
        child.stdin.end('choose\n');
      } catch { finish(1); }
    });
  });
}
