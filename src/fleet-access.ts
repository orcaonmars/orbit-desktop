import type { LeadModel } from './fleet-lead';
import type { FleetAutonomy, FleetBrowse } from './fleet-types';
import type { ProviderKind } from './shared';

/** What the owner is about to start. The main process answers with what it would enforce, and starts nothing. */
export type FleetAccessRequest =
  /** An agent program by its name. It always works in a separate copy. */
  | { kind: 'agent'; name: string; key?: boolean; workspace?: string; autonomy?: FleetAutonomy; spendCapUsd?: number }
  | { kind: 'task'; provider: ProviderKind | 'any'; model: string; workspace?: string; server?: { host: string; path: string }; autonomy?: FleetAutonomy; separate?: boolean;
      browse?: FleetBrowse; readPage?: string; spendCapUsd?: number }
  | { kind: 'plan'; model: string; tasks: { name: string; scope: string }[] }
  | { kind: 'lead'; provider: ProviderKind; model: string; models?: LeadModel[]; capUsd?: number; workerCapUsd?: number }
  /** The saved lead run, whose plan waits for approval or which waits to continue. */
  | { kind: 'run'; id: string };

/** Who sends the bill. `unknown` is Ollama before it has said where the model runs, `no-key` a provider that can't start. */
export type AccessBilling = 'key' | 'custom' | 'codex' | 'local' | 'ollama-cloud' | 'unknown' | 'no-key' | 'agent';

export interface AccessModel {
  /** Absent when any provider would do and none has a key. */
  provider?: ProviderKind;
  model: string;
  billing: AccessBilling;
  /** Enabled keys that a request can use. */
  keys?: number;
  /** The address of a custom server. */
  server?: string;
  /** In a lead run: who uses it. `workers` are the ones the plan gave it to, once there is a plan. */
  role?: 'lead' | 'workers' | 'both';
  workers?: number[];
}

/**
 * none: no command tool. unavailable: the tool exists, but commands can't start on this system.
 * `temp` is the other folder that approved commands can write to.
 * server: approved commands run on the server, where Pagoda has no sandbox.
 */
export type AccessCommands = 'none' | 'unavailable' | 'server' | { temp: string };

export interface FleetAccess {
  /** A separate program does the work, so most of what it can touch isn't Pagoda's to limit. */
  agent?: string;
  /** The agent gets one of the owner's Anthropic keys. */
  agentKey?: true;
  /** 'worker-copy' is one folder in a copy for each worker. */
  place: 'none' | 'folder' | 'server' | 'copy' | 'worker-copy';
  /** The folder itself, or the folder that holds the copies. */
  path?: string;
  /** Absent while no plan names the folders yet. `writes` is false for a worker that has no tool that changes files. */
  workers?: { number: number; name: string; scope: string; writes: boolean }[];
  /** ask: every edit waits. sensitive: only sensitive files wait. auto: none wait. */
  edits?: 'ask' | 'sensitive' | 'auto';
  commands: AccessCommands;
  /** The owner's setup commands and services for this project. They start in the copy without asking. */
  starts?: string[];
  /** The owner's own build and test commands on the finished result of a lead run. */
  checks: AccessCommands;
  /** page: one approved page. ask: each page waits. open: pages open without asking. */
  web: 'off' | 'page' | 'ask' | 'open';
  /** 'unknown' is an amount Pagoda would refuse. Absent when there is no cap. */
  cap?: { micros: number | 'unknown'; workerMicros?: number;
    /** The most a reply can cost is set aside before it is sent. False when that is so for none of the models. */
    held: boolean;
    /** Paid models without a price that is known beforehand, so nothing limits their last reply. */
    open: string[];
    /** Priced models whose hidden thinking no limit covers, so their last reply can cost more than was set aside. */
    thinking?: string[];
    /** Models whose replies Pagoda may not be able to price, so the cap can't measure them. */
    unpriced: string[] };
  models: AccessModel[];
}
