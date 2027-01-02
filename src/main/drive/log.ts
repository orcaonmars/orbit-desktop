import type { DriveAction, DriveShot } from '../../drive-types';
import type { Action } from './planner';
import type { Reading } from './screen';

const most = 50, operations = ['click', 'type', 'press', 'scroll', 'wait', 'view', 'keys'];

/** What a step did, for a person. Typed words are left out: the control says enough. */
export function actionOf(action: Exclude<Action, { op: 'done' }>, reading: Reading): DriveAction {
  const target = 'id' in action ? reading.controls.find(item => item.id === action.id)?.label ?? '' : '';
  return { op: action.op, target, ...(action.op === 'press' ? { detail: action.key } : action.op === 'keys' ? { detail: action.chord } : action.op === 'scroll' ? { detail: action.ticks > 0 ? 'up' : 'down' }
    : action.op === 'wait' ? { detail: (action.ms / 1000).toFixed(1) } : action.op === 'view' ? { detail: action.name } : {}) };
}

/** Saved with the task. A damaged list is dropped, and the step keeps its text. */
export function savedActions(value: unknown): DriveAction[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > most) return undefined;
  const list: DriveAction[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return undefined;
    const { op, target, detail, failed } = item as Record<string, unknown>;
    if (!operations.includes(op as string) || typeof target !== 'string' || target.length > 60
        || (detail !== undefined && (typeof detail !== 'string' || detail.length > 20))) return undefined;
    list.push({ op: op as DriveAction['op'], target, ...(detail !== undefined && { detail }), ...(failed === true && { failed }) });
  }
  return list;
}

/** Where a step happened: the window's outline and, if the owner shared a picture with the model, that picture. */
export function shotOf(reading: Reading, targetId?: number, picture?: Buffer): DriveShot | undefined {
  const boxes = reading.controls;
  const left = reading.view?.x ?? Math.min(...boxes.map(item => item.x)), top = reading.view?.y ?? Math.min(...boxes.map(item => item.y));
  const width = reading.view?.width ?? Math.max(...boxes.map(item => item.x + item.width)) - left;
  const height = reading.view?.height ?? Math.max(...boxes.map(item => item.y + item.height)) - top;
  if (!(width > 0 && height > 0)) return undefined;
  const target = boxes.find(item => item.id === targetId);
  return {
    width, height, boxes: boxes.map(item => [item.x - left, item.y - top, item.width, item.height]),
    ...(target && { point: { x: target.x - left + target.width / 2, y: target.y - top + target.height / 2 } }),
    ...(picture && { picture: 'data:image/png;base64,' + picture.toString('base64') }),
  };
}

export interface DriveRecord { actions: DriveAction[]; shots: (DriveShot | undefined)[]; instructed?: boolean }

/** Pictures stay in memory only, and only this much of them. Later steps keep the outline. */
const pictureLimit = 24_000_000;

/** What one session did. */
export class DriveLog implements DriveRecord {
  readonly actions: DriveAction[] = [];
  readonly shots: (DriveShot | undefined)[] = [];
  /** A name on the screen tried to give the model instructions. */
  instructed = false;
  private size = 0;

  add(action: Exclude<Action, { op: 'done' }>, reading: Reading, picture: Buffer | undefined, failed: boolean) {
    const kept = picture && this.size + picture.length <= pictureLimit ? picture : undefined;
    this.size += kept?.length ?? 0;
    if (this.actions.length === most) { this.actions.shift(); this.shots.shift(); }
    this.actions.push({ ...actionOf(action, reading), ...(failed && { failed }) });
    this.shots.push(shotOf(reading, 'id' in action ? action.id : undefined, kept));
  }
}

/** The last few sessions of tasks, until Pagoda closes. */
export class DriveRecords {
  private readonly kept = new Map<string, DriveRecord>();
  constructor(private readonly most = 5) {}
  get(id: string) { return this.kept.get(id); }
  set(id: string, record: DriveRecord) {
    this.kept.delete(id);
    this.kept.set(id, record);
    for (const old of [...this.kept.keys()].slice(0, -this.most)) this.kept.delete(old);
  }
}
