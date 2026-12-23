import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

const diagnosticEvents = [
  'desktop-started', 'desktop-closed', 'startup-failed', 'main-uncaught', 'main-rejected',
  'renderer-exited', 'renderer-unresponsive', 'renderer-error', 'save-failed', 'child-process-exited', 'preload-failed',
  'phone-listening', 'phone-paired', 'phone-connected', 'phone-refused', 'phone-revoked', 'phone-approved', 'phone-rejected',
  'fleet-failed',
] as const;
export type DiagnosticEvent = (typeof diagnosticEvents)[number];

export class DesktopDiagnostics {
  constructor(private readonly path: string, private readonly maxBytes = 1024 * 1024) {}

  /** The newest lines, oldest first. */
  recent(count = 40): string[] {
    try { return readFileSync(this.path, 'utf8').trimEnd().split('\n').filter(Boolean).slice(-count); }
    catch { return []; }
  }

  record(event: DiagnosticEvent): void {
    const name = diagnosticEvents.includes(event) ? event : 'unexpected-event';
    const line = Buffer.from(new Date().toISOString() + ' ' + name + '\n', 'utf8');
    if (line.length > this.maxBytes) return;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const size = existsSync(this.path) ? statSync(this.path).size : 0;
      if (size + line.length > this.maxBytes) {
        const first = this.path + '.1';
        const second = this.path + '.2';
        rmSync(second, { force: true });
        if (existsSync(first)) renameSync(first, second);
        renameSync(this.path, first);
      }
      appendFileSync(this.path, line);
    } catch {
      // The diagnostic destination or an exception stack could contain private paths.
    }
  }
}
