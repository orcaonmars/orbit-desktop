// The local pipe contract. It describes data; accepting a record never permits input.
import { driveKinds } from '../../drive-types';
import { describe, parseAction } from './planner';

export const driveWireLimits = { lineBytes: 128 * 1024, imageBytes: 3_000_000, controls: 150 } as const;
const invalid = (): never => { throw new Error('Invalid Drive record'); };
const int = (n: unknown, min = 1, max = 0x7fffffff): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const row = (o: unknown): o is Record<string, unknown> => o !== null && typeof o === 'object' && !Array.isArray(o);
const fields = (o: Record<string, unknown>, keys: string) => {
  const names = keys.split(' ');
  return names.length === Object.keys(o).length && names.every(k => Object.hasOwn(o, k));
};
const one = (s: unknown, values: readonly string[]) => typeof s === 'string' && values.includes(s);

function control(o: unknown, ids: Set<number>, width: number, height: number) {
  if (!row(o) || !fields(o, 'id kind label x y w h focused guarded') || !int(o.id, 1, driveWireLimits.controls)
      || ids.has(o.id) || !one(o.kind, driveKinds) || typeof o.label !== 'string' || o.label.length > 60
      || /[\p{Cc}\p{Cf}]/u.test(o.label) || typeof o.focused !== 'boolean' || typeof o.guarded !== 'boolean'
      || !int(o.x, 0, width - 1) || !int(o.y, 0, height - 1)
      || !int(o.w, 1, width - o.x) || !int(o.h, 1, height - o.y)) return false;
  ids.add(o.id);
  return true;
}

/** Validate one decoded record and return exactly how many raw bytes follow its newline. */
export function driveWireBodyBytes(o: unknown, from: 'app' | 'helper'): number {
  if (!row(o) || o.v !== 2 || !int(o.seq) || !int(o.session)) return invalid();
  const exact = (tail: string) => fields(o, 'v session seq type' + (tail ? ' ' + tail : ''));
  switch (o.type) {
    case 'start':
      if (from === 'app' && exact('') && o.seq === 1) return 0;
      break;
    case 'stop':
      if (from === 'app' && exact('')) return 0;
      break;
    case 'frame': {
      if (from !== 'helper' || !exact('frame width height encoding bytes controls') || !int(o.frame)
          || !int(o.width, 1, 1920) || !int(o.height, 1, 1920) || !int(o.bytes, 0, driveWireLimits.imageBytes)
          || (o.bytes === 0 ? o.encoding !== 'none' : o.encoding !== 'png')
          || !Array.isArray(o.controls) || o.controls.length > driveWireLimits.controls) break;
      const ids = new Set<number>(), w = o.width, h = o.height;
      if (o.controls.every(c => control(c, ids, w, h))) return o.bytes;
      break;
    }
    case 'step': {
      if (from !== 'app' || !exact('frame step line minimum') || !int(o.frame) || !int(o.step)
          || !one(o.minimum, ['run', 'count', 'key']) || typeof o.line !== 'string') break;
      if (describe(parseAction(o.line)) === o.line) return 0;
      break;
    }
    case 'result':
      if (from === 'helper' && exact('frame step status') && int(o.frame) && int(o.step)
          && one(o.status, ['applied', 'unchanged', 'stale', 'refused', 'cancelled', 'failed'])) return 0;
      break;
  }
  return invalid();
}
