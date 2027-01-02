import { runsUnseen } from '../access';
import { usesNetwork } from './shell';

/** One exact command the owner allowed in one folder. Grants live in memory only, so they also end when Pagoda closes. */
export interface Grant { id: string; folderId: string; folder: string; command: string; granted: number; used: number }

const hour = 3_600_000;
export const grantIdle = 2 * hour, grantLife = 24 * hour;
const most = 50;

// Commands that delete or overwrite. Their second run can lose something the first one didn't.
const loses = /[<>]|\b(?:remove|clear|set|move|rename|copy|new)-[a-z]+|\b(?:rm|ri|del|erase|rd|rmdir|unlink|mv|move|mi|ren|rni|cp|cpi|copy|robocopy|xcopy|sc|clc|ni|out-file|add-content|ac|tee|tee-object|truncate|shred|drop|delete|destroy|prune|purge|reset|clean|undo|rollback|deploy|publish|release|push|send|start|invoke-expression|iex)\b/i;

/** The exact text a grant would cover, or nothing when Pagoda has to ask each time. The card shows all of it. */
export function grantScope(command: unknown, risks: readonly string[] = []): string | undefined {
  // Plain characters only: two commands that look the same are then the same.
  if (typeof command !== 'string' || !/^[\x21-\x7e](?:[\x20-\x7e]{0,78}[\x21-\x7e])?$/.test(command)) return undefined;
  return runsUnseen(command, risks) && !loses.test(command) && !usesNetwork(command) ? command : undefined;
}

export class Grants {
  private items: Grant[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private changed: () => void, private now = Date.now) {}

  list(): Grant[] {
    const now = this.now();
    // A clock set back can't make one last longer.
    this.items = this.items.filter(item => now >= item.used && now - item.used < grantIdle && now - item.granted < grantLife);
    return this.items.map(item => ({ ...item }));
  }
  add(id: string, folderId: string, folder: string, command: string) {
    const now = this.now();
    this.list();
    this.items = [...this.items.filter(item => item.folderId !== folderId || item.command !== command), { id, folderId, folder, command, granted: now, used: now }].slice(-most);
    this.tell();
  }
  /** Whether this exact command may run in this folder now. A yes counts as a use. */
  use(folderId: string | undefined, command: string) {
    this.list();
    const found = this.items.find(item => item.folderId === folderId && item.command === command);
    if (found) { found.used = this.now(); this.schedule(); }
    return Boolean(found);
  }
  remove(id: string) {
    this.items = this.items.filter(item => item.id !== id);
    this.tell();
  }
  private tell() { this.schedule(); this.changed(); }
  private schedule() {
    clearTimeout(this.timer);
    const next = Math.min(...this.items.map(item => Math.min(item.used + grantIdle, item.granted + grantLife)));
    if (!Number.isFinite(next)) return;
    this.timer = setTimeout(() => this.tell(), Math.max(1000, next - this.now()));
    this.timer.unref?.();
  }
}
