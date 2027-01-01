/** One Drive start. Drive works in the window directly behind Orbit, if the app lists allow it. */
export interface DriveRequest {
  mode: 'dry' | 'guide' | 'ask' | 'drive' | 'semantic';
  goal: string;
  vision: boolean;
  /** Only an explicitly started, local Settings session may request this. */
  fullAuto?: true;
  speakGuide?: boolean;
  useNotes?: boolean;
  /** Stop when the owner says "stop". Uses the microphone on this PC until the session ends. */
  listen?: boolean;
}

export type DriveVoiceOptions = { source: 'pc'; language: string } | { source: 'service'; model: string };
export type DriveDemoChoice = 'navigation' | 'change' | 'refused';
export type DriveDemo = { example: DriveDemoChoice; window: string; request: string; proposed?: string; asks: boolean };

/** Apps Drive may use. An empty `only` list means any app that is not in `never` or always refused. */
export interface DriveApps {
  only: string[];
  never: string[];
}

/** An app the owner let Drive use for two hours. */
/** What the owner read before "Allow for 2 hours": who gets the control names, and whether pictures, input and Full auto were part of it. */
export interface DriveScope { to: string; picture: boolean; acts: boolean; full: boolean }
export interface DriveGrant { app: string; exe: string; until: number; scope: DriveScope }

export type DriveSetup = {
  desktop: 'unchecked' | 'ready' | 'unavailable' | 'unsupported';
  model: 'ready' | 'missing-model' | 'missing-key' | 'invalid-destination';
  recipient?: string;
};

export interface DriveAppNote { program: string; note: string }

/** What a UI Automation control is, in plain words. Text fields and documents never share their contents. */
export const driveKinds = ['button', 'link', 'menu item', 'tab', 'list item', 'tree item', 'checkbox', 'radio button',
  'combo box', 'text field', 'document'] as const;
export type DriveKind = typeof driveKinds[number];

const editorKinds: readonly DriveKind[] = ['text field', 'document'];
/** Text fields and documents: the only controls that take typing and keys. */
export const isEditor = (control: { kind: DriveKind }) => editorKinds.includes(control.kind);

export type DriveOverlayPoints = { x: number; y: number } | { x: number; y: number }[];

export interface DriveLauncherOptions { tray: boolean; shortcut: boolean }
export const driveShortcut = 'Control+Alt+Shift+D';

export type DriveTimingStage = 'observation' | 'planning' | 'display' | 'approval' | 'execution' | 'settle';
export interface DriveTiming {
  stages: Record<DriveTimingStage, number>;
  total: number;
  completed: number;
}
export interface DriveDraft { name: string; goal: string }

/** One thing Orbit did in an app. Names a control, never what was typed. */
export interface DriveAction {
  op: 'click' | 'type' | 'press' | 'scroll' | 'wait' | 'view' | 'keys';
  target: string;
  detail?: string;
  failed?: true;
}

/** Where a step happened, in the window's own pixels. Kept in memory only. */
export interface DriveShot {
  width: number;
  height: number;
  /** Each control as left, top, width and height. */
  boxes: number[][];
  point?: { x: number; y: number };
  /** Only if the owner shared a picture of the window for this session. */
  picture?: string;
}

/** What Drive is doing now, for the companion window. Control names and step lines only, never screen text. */
export interface DriveView {
  state: 'reading' | 'planning' | 'paused' | 'guiding' | 'confirm' | 'countdown' | 'running' | 'finished' | 'stopped';
  app: string;
  fullAuto?: true;
  guide?: boolean;
  /** Only the companion may return this short-lived control version. It never approves input. */
  controlId?: number;
  /** Only Reject can use this identifier. A proposal is never permission. */
  proposalId?: number;
  preview: boolean;
  /** The step the model is writing, as it streams in, or the step about to run. */
  next: string;
  /** Words the model wrote, in full. Allowing the step types exactly these. */
  text?: string;
  /** What allowing the step leads to. */
  question?: string;
  /** A name in the window spoke to the model, and Orbit left it out. */
  instructed?: boolean;
  /** Ordered names for the read-only marks shown in the selected window. */
  marks?: string[];
  steps: string[];
  message: string;
  /** What is left of a live session: this step, the most steps, and whole minutes. */
  budget?: { step: number; minutes: number; label?: string };
  /** How long the countdown runs before the step does. */
  seconds?: number;
}

const headings: Record<DriveView['state'], string> = {
  paused: 'Did you change anything?',
  reading: 'Reading the window', planning: 'Choosing the next step', confirm: 'Press F8 to allow this step', countdown: 'About to run this step',
  guiding: 'Follow the numbered marks yourself', running: 'Working', finished: 'Finished', stopped: 'Stopped',
};

/** The companion's wording for a view, kept here so it can be tested without a window. */
export function companionText(view: DriveView) {
  const where = view.app ? (view.guide ? 'Guiding in ' : view.preview ? 'Previewing ' : 'Driving ') + view.app : 'Drive';
  const ended = view.state === 'finished' || view.state === 'stopped';
  return {
    title: where,
    heading: view.state === 'confirm' && view.question || headings[view.state],
    next: ended ? view.message : view.state === 'paused' ? 'Orbit reads the window again either way. Every step then waits for F8.' : view.next,
    hint: ended ? '' : view.state === 'guiding' ? 'Move or press Esc to dismiss. Guide never clicks.' : view.state === 'paused' ? ''
      : view.state === 'confirm' ? 'F8 allows it once. Esc twice stops.' : view.state === 'countdown' ? 'F8 runs it now. Esc cancels.' : 'Move to pause. Esc twice to stop.',
    working: !ended,
    budget: view.budget && !ended ? view.budget.label ?? `Step ${view.budget.step}, ${view.budget.minutes} min left` : '',
  };
}
