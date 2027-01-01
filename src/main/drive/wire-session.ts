// One instance per pipe. Observing matching records does not grant input permission.
import { parseAction } from './planner';
import { driveWireBodyBytes, type DriveWireSide, type WireControl } from './wire-v2';

/** The one reply each request waits for. A pause can come instead of any of them. */
const replies = { look: 'window', read: 'frame', again: 'same', point: 'pointed', step: 'result', resume: 'resumed' } as const;
type Asked = keyof typeof replies;

export class DriveWireSession {
  private session = 0;
  private seq = { app: 0, helper: 0 };
  private frame = 0;
  private step = 0;
  private asked?: Asked;
  /** `ready`: a step may use this frame. `used`: a step ran, so the window has to be checked again. */
  private use: 'none' | 'ready' | 'used' = 'none';
  private looked = false;
  private paused = false;
  private controls = new Set<number>();
  private closed = false;

  /** Feed only complete records, after the transport has checked their bytes. */
  accept(record: unknown, from: DriveWireSide): void {
    const require = (ok: boolean) => { if (!ok) throw new Error('Invalid Drive sequence'); };
    try {
      require(!this.closed);
      driveWireBodyBytes(record, from);
      const r = record as { type: string; seq: number; session: number; frame: number; same: boolean; status: string;
        step: number; controls: WireControl[]; line: string; marks: string };
      require(r.seq === this.seq[from] + 1);
      if (r.type === 'start') {
        require(this.session === 0);
        this.session = r.session;
      } else {
        require(this.session !== 0 && r.session === this.session);
        if (Object.hasOwn(replies, r.type)) {
          require(!this.asked && this.paused === (r.type === 'resume'));
          this.asked = r.type as Asked;
        } else if (from === 'helper' && r.type !== 'paused' && r.type !== 'listening') {
          require(!!this.asked && replies[this.asked] === r.type);
          this.asked = undefined;
        }
        switch (r.type) {
          case 'look':
            this.drop();
            break;
          case 'window':
            this.looked = true;
            break;
          case 'read':
            // Each reading follows its own look at which program is in front.
            require(this.looked);
            this.drop();
            break;
          case 'frame':
            require(r.frame > this.frame);
            this.frame = r.frame;
            this.use = 'ready';
            this.controls = new Set(r.controls.filter(c => !c.hidden).map(c => c.id));
            break;
          case 'step': {
            require(this.use === 'ready' && r.frame === this.frame && r.step > this.step);
            const action = parseAction(r.line);
            require(!('id' in action) || this.controls.has(action.id));
            this.step = r.step;
            this.use = 'none';
            break;
          }
          case 'result':
            require(r.step === this.step && r.frame === this.frame);
            if (r.status === 'applied') this.use = 'used';
            break;
          case 'again':
            require(this.use === 'used' && r.frame === this.frame);
            this.use = 'none';
            break;
          case 'same':
            require(r.frame === this.frame);
            if (r.same) this.use = 'ready';
            break;
          case 'point':
            require(this.use === 'ready' && r.frame === this.frame
              && r.marks.split(' ').every(mark => this.controls.has(parseInt(mark, 10))));
            this.use = 'none';
            break;
          case 'pointed':
            require(r.frame === this.frame);
            break;
          case 'pause':
            require(!this.paused);
            break;
          case 'paused':
            // The mouse can move while a pause is ending. That is another pause instead of "resumed".
            require(!this.paused || this.asked === 'resume');
            this.paused = true;
            this.asked = undefined;
            this.drop();
            break;
          case 'resumed':
            this.paused = false;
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

  private drop() {
    this.looked = false;
    this.use = 'none';
    this.controls.clear();
  }

  /** Stop or EOF discards work; reconnecting requires a new instance. */
  close(): void {
    this.closed = true;
    this.asked = undefined;
    this.drop();
  }
}
