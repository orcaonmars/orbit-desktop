// One instance per pipe. Observing matching records does not grant input permission.
import { parseAction } from './planner';
import { driveWireBodyBytes } from './wire-v2';

export class DriveWireSession {
  private session = 0;
  private seq = { app: 0, helper: 0 };
  private frame = 0;
  private step = 0;
  private pending = false;
  private controls = new Set<number>();
  private closed = false;

  /** Feed only complete records, after the transport has checked their bytes. */
  accept(record: unknown, from: 'app' | 'helper'): void {
    const require = (ok: boolean) => { if (!ok) throw new Error('Invalid Drive sequence'); };
    try {
      require(!this.closed);
      driveWireBodyBytes(record, from);
      const r = record as { type: string; seq: number; session: number; frame: number;
        step: number; controls: { id: number }[]; line: string };
      require(r.seq === this.seq[from] + 1);
      if (r.type === 'start') {
        require(this.session === 0);
        this.session = r.session;
      } else {
        require(this.session !== 0 && r.session === this.session);
        switch (r.type) {
          case 'frame':
            require(!this.pending && r.frame > this.frame);
            this.frame = r.frame;
            this.controls = new Set(r.controls.map(c => c.id));
            break;
          case 'step': {
            require(!this.pending && this.frame !== 0 && r.frame === this.frame && r.step > this.step);
            const action = parseAction(r.line);
            require(!('id' in action) || this.controls.has(action.id));
            this.step = r.step;
            this.pending = true;
            break;
          }
          case 'result':
            require(this.pending && r.step === this.step && r.frame === this.frame);
            this.pending = false;
            break;
          case 'stop':
            this.close();
            break;
        }
      }
      this.seq[from] = r.seq;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Stop or EOF discards work; reconnecting requires a new instance. */
  close(): void {
    this.closed = true;
    this.pending = false;
    this.controls.clear();
  }
}
