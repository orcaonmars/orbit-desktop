import type { HistoryNoticeInfo } from './history-notice';
import type { QuickInfo, QuickOptions } from './quick-ask';
import type { DictationEvent, SpeechProbe } from './dictation-types';
import type { DriveView } from './drive-types';
import type { FleetGoalCheckResult, FleetSchedule, FleetSnapshot, FleetTask, ScheduleRepeat } from './fleet-types';
import type { McpServerStatus, McpStatus } from './main/mcp/registry';
import type { FontPrefs } from './preferences';
import type { VisualLibrary } from './visual';
export type Theme = 'system' | 'dark' | 'light' | 'midnight';
export type Accent = 'signal' | 'sun' | 'tide' | 'nebula' | 'ember' | 'glacier';
export type ReadingFont = 'sans' | 'serif';
/** The longest diagram or chart Pagoda draws, in characters. */
export const diagramLimit = 50_000;
/** The longest reason a drawing page may give, in characters. */
export const problemLimit = 400;
export type DrawingKind = 'diagram' | 'chart';
/** Where a drawing's text went wrong. It comes from the sandbox, so it is only ever shown as text. */
export interface DrawingProblem { message: string; line?: number; column?: number }
/** What a drawing page tells Pagoda. */
export interface DrawingReport { orbitDiagram: 'ready' | 'invalid' | 'large'; height?: number; problem?: DrawingProblem }
export const themeNames: Record<Theme, string> = { system: 'System', dark: 'Night', light: 'Paper', midnight: 'Midnight' };
export const accentNames: Record<Accent, string> = { signal: 'Signal', sun: 'Sun', tide: 'Tide', nebula: 'Nebula', ember: 'Ember', glacier: 'Glacier' };
/** What a new install starts with, and what shows until a choice is known. The base colors in theme.css match it. */
export const defaultAccent: Accent = 'signal';
export const readingFontNames: Record<ReadingFont, string> = { sans: 'Sans', serif: 'Serif' };
export const zoomLevels = [.85, 1, 1.15, 1.25, 1.5, 2] as const;
export type Zoom = (typeof zoomLevels)[number];
export type Mode = 'chat' | 'plan' | 'act';
export const hostedProviders = ['openai', 'anthropic', 'google', 'openrouter', 'mistral', 'groq', 'deepseek', 'xai'] as const;
/** Fleet and setup also accept a custom server, where a key is optional. */
export const keyedConnections = [...hostedProviders, 'custom'] as const;

/** Each hosted provider's own page for creating an API key. Only these fixed addresses are ever opened. */
export const keyPages: Partial<Record<ProviderKind, string>> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  google: 'https://aistudio.google.com/apikey',
  mistral: 'https://console.mistral.ai/api-keys',
  groq: 'https://console.groq.com/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  xai: 'https://console.x.ai/',
  openrouter: 'https://openrouter.ai/keys',
};
export type ProviderKind = 'codex' | 'lmstudio' | 'ollama' | (typeof keyedConnections)[number];
export type LocalProviderKind = 'lmstudio' | 'ollama';
export function isLocalProvider(value: unknown): value is LocalProviderKind {
  return value === 'lmstudio' || value === 'ollama';
}
export type KeylessProviderKind = LocalProviderKind | 'codex';
export function isKeylessProvider(value: unknown): value is KeylessProviderKind {
  return value === 'codex' || isLocalProvider(value);
}
/** Small, reads photos, under Apache 2.0. Change its download size with it. */
export const recommendedOllamaModel = 'ministral-3:3b';
export const recommendedOllamaSize = '3 GB';
export type OllamaStatus = { state: 'missing' | 'stopped' | 'running'; models: string[] };
export type OllamaProgress = { phase: 'pulling' | 'verifying' | 'ready'; percent?: number };
export type CodexStatus = 'missing' | 'signed-out' | 'signed-in' | 'other-login' | 'unknown';

export type ToolName = 'list_files' | 'read_file' | 'search_files' | 'write_file' | 'edit_file' | 'run_command' | 'update_todos' | 'ask_user' | 'finish';
export interface WorkspaceChange { path: string; before: string | null; after: string | null }
/** One uncommitted file in a task folder, relative to that folder. */
export interface GitChange {
  path: string;
  state: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
  /** The previous path of a renamed file. */
  from?: string;
  /** The name looks like a key or credential file. Pagoda shows no diff and leaves it unchosen. */
  secret?: boolean;
}
export interface ChangeReview {
  text: string; files: number; skipped: string[]; truncated: boolean;
  /** Set when there was no uncommitted work, so the branch's own commits were reviewed instead. */
  branch?: { name: string; base: string; commits: number };
}

export interface GitChanges { repository: boolean; branch?: string; files: GitChange[]; truncated?: boolean }
export interface ToolStep {
  id: string;
  /** A built-in tool, a restore, or an MCP tool (mcp__server__tool). */
  name: ToolName | 'restore' | 'delegate' | 'use_skill' | 'browse_page' | 'browser_action' | 'drive_app' | 'render_visualization' | `mcp__${string}`;
  params: Record<string, string | number>;
  callId?: string;
  status: 'pending' | 'running' | 'approved' | 'rejected' | 'failed' | 'interrupted' | 'blocked';
  output?: string;
  changes?: WorkspaceChange[];
  checkpoint?: boolean;
  selectedHunks?: { accepted: number; total: number };
  /** The commit the folder was at when this step changed its files. A rewind never puts older files over a newer commit. */
  head?: string;
  /** The user message whose reply produced this step. Rewind uses it to find later checkpoints. */
  turn?: string;
  /** An approval suspends the clock. Its answer spends the remaining time. */
  budgetLeftMs?: number;
  commandState?: 'completed' | 'stopped' | 'timed-out' | 'failed';
  /** A general PowerShell command (not one of the confined inspection verbs). */
  shell?: boolean;
  /** The command can reach other machines. The card says so, and without it the network is off. */
  network?: boolean;
  /** The network is on only because Pagoda can't turn it off while this adapter is connected. */
  openAdapter?: string;
  /** Plain-English reasons the command is risky. Risky commands need a second confirmation. */
  risks?: string[];
  exitCode?: number;
  /** How long a command ran. */
  ms?: number;
  /** The owner typed this command instead of the model. */
  typed?: true;
  /** What Drive did in this step, in order. */
  actions?: import('./drive-types').DriveAction[];
  /** The window Drive used held text that spoke to the model. */
  instructed?: true;
  /** A person answered this one. Steps that ran by a setting have none. */
  decision?: 'once' | 'project' | 'no';
  /** The owner may allow this exact command for the project. Pagoda checks again when they do. */
  standing?: boolean;
}

export interface Connection {
  effort?: import('./preferences').Effort;
  id: string;
  kind: ProviderKind;
  name: string;
  url: string;
  model: string;
  keyMask?: string;
  toolProtocol?: 'native' | 'text';
  contextTokens?: number;
  /** Ask the provider to search the web for this reply. Set per chat, never saved on the connection. */
  webSearch?: boolean;
}

// These model choices can search even when no search field appears in the request.
export function requiresWebSearch(kind: ProviderKind, model: string) {
  if (kind === 'groq' && /^groq\/compound(?:-mini)?$/i.test(model)) return true;
  if (kind === 'openrouter' && /:online(?:$|:)|^perplexity\/sonar(?:$|[-:])/i.test(model)) return true;
  return (kind === 'openai' || kind === 'openrouter') && /(?:^|\/)gpt-[^/]+-search-(?:api|preview)(?:$|[-:])/i.test(model);
}

/**
 * Why web search cannot run with this provider and model, or undefined when it can. Pagoda never
 * searches itself: the provider runs the search through its own chat endpoint.
 */
export function webSearchProblem(kind: ProviderKind, model: string): string | undefined {
  if (kind === 'openrouter') return undefined;
  if (kind === 'openai') return /^gpt-5-search-api(?:-\d{4}-\d{2}-\d{2})?$/i.test(model)
    ? undefined : 'Choose a supported search model such as gpt-5-search-api.';
  // Anthropic and Gemini search through their own APIs. See native-search.ts.
  if (kind === 'anthropic' || kind === 'google') return undefined;
  if (kind === 'codex') return 'Web search is not available through the CLI.';
  if (requiresProviderKey(kind)) return 'Web search is not available with this model.';
  return 'Local and custom servers do not search the web.';
}

export function requiresProviderKey(kind: ProviderKind) {
  return (hostedProviders as readonly string[]).includes(kind);
}

export const presets: Record<ProviderKind, { label: string; url: string }> = {
  lmstudio: { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  ollama: { label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  codex: { label: 'ChatGPT (Codex)', url: 'https://chatgpt.com' },
  custom: { label: 'OpenAI compatible', url: '' },
  google: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1' },
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com/v1' },
  mistral: { label: 'Mistral', url: 'https://api.mistral.ai/v1' },
  groq: { label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  deepseek: { label: 'DeepSeek', url: 'https://api.deepseek.com' },
  xai: { label: 'xAI', url: 'https://api.x.ai/v1' },
  openrouter: { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
};

export interface ToolCall { id: string; name: string; arguments: string }
export interface Attachment {
  id: string;
  kind: 'image' | 'pdf' | 'docx' | 'text';
  name: string;
  size: number;
  mime: string;
  /** Digest of the normalized image or extracted text reviewed for sharing. */
  checksum?: string;
  width?: number;
  height?: number;
  pages?: number;
  chars?: number;
  truncated?: boolean;
}

export const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] as const;
export const textExtensions = ['txt', 'md', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'toml', 'ini',
  'html', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'go', 'rs', 'rb',
  'php', 'swift', 'sql', 'sh', 'ps1', 'bat'] as const;
export const uploadAccept = [...imageExtensions, 'pdf', 'docx', ...textExtensions].map(extension => '.' + extension).join(',');
export const maxDraftUploads = 10; // Request count, also the local document count
export const maxDraftPhotos = 500; // Local count only. The existing 12 MiB sharing limit is separate.
export const uploadSizeMB = { image: 20, pdf: 32, docx: 20, text: 2 } as const;

export function fileExtension(name: string) {
  return name.split('.').length > 1 ? name.split('.').at(-1)?.toLowerCase() ?? '' : '';
}

export function unreadableFile(name: string) {
  return "Pagoda can’t read " + name + '. Try a PDF, Word, text or image file.';
}

export function damagedFile(name: string) {
  return "Pagoda can’t read " + name + '. The file may be damaged. Open it in the app that made it, save a new copy and add that.';
}

export function uploadTooLarge(name: string, kind: Attachment['kind']) {
  const label = { image: 'images', pdf: 'PDFs', docx: 'Word files', text: 'text files' }[kind];
  return name + ' is too big. The limit for ' + label + ' is ' + uploadSizeMB[kind] + ' MB.';
}

export interface SearchReport { cited: boolean; sources: { url: string; title: string }[] }

export function searchInputIssue(text: string, direct: boolean) {
  if (!direct || !text.trim()) return 'Send your search question directly from this chat.';
  if (/^[!/]/.test(text.trim())) return 'Turn off web search before using commands.';
}

export function searchConfirmation(connection: Connection, text: string) {
  return JSON.stringify([connection.id, connection.kind, connection.model, text]);
}

export interface PhotoBatchReview {
  token: string;
  connection: string;
  provider: string;
  host: string;
  model: string;
  ranges: { first: number; last: number }[];
}
export interface PhotoBatchProgress {
  total: number;
  completed: number;
  last?: number;
}

export interface SendOptions {
  /** A direct text send, not a command, background action or queued entry. Does not approve sharing. */
  reviewRelay?: boolean;
  photoReview?: { token: string; chat?: string };
  searchConfirmation?: string;
  workspaceFiles?: string[]; uploads?: string[];
  uploadConfirmation?: string;
  /** The text is the first queued follow-up, which leaves the saved queue as it is sent. */
  fromQueue?: boolean;
}

export interface TaskSummary { text: string; upTo: string; created: number; replaced: number }
/** Chat continuity settings: automatic continuation and how long a silent reply is waited for. */
export interface ContinuitySettings {
  autoContinue: boolean;
  stallSeconds: number;
  /** The owner agreed that a hosted service may be asked, and charge, again for a reply it had started. */
  resendHosted?: boolean;
}
export const stallChoices = [30, 60, 90, 180, 300] as const;
/** Nothing was sent: the reply before this one is still closing. */
export const stillClosing = 'Resolve the pending step first.';
export const defaultContinuity: ContinuitySettings = { autoContinue: true, stallSeconds: 90 };

/** Counts for this one completion. Credits are reported; USD is an estimate of standard token fees. */
export interface ReplyUsage {
  input?: number; output?: number; cached?: number; total?: number;
  credits?: number; estimatedUsd?: number;
  /** Estimated at the same standard rates: what the cached input would have cost at the full input price. */
  savedUsd?: number;
  /** The model runs on someone's servers and nothing says what this reply cost. */
  costUnknown?: true;
}

export type HistoryPreview = {
  token?: string; count: number; messages: number; duplicates: number; skipped: number; older: number; latest?: number;
};

export interface Message {
  usage?: ReplyUsage;
  /** Name of the connection that answered, kept so the chat still says who answered after it changes. */
  provider?: string;
  relay?: import('./relay').RelayReceipt[];
  id: string;
  /** Context from another session, not a proposal to act in this one. */
  inherited?: boolean;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  attachments?: Attachment[];
  /** Digest of the chosen file IDs, endpoint and model. Absent on old chats. */
  uploadReceipt?: string;
  /** Isolated photo review. Never replay, compare, or reuse in conversation context. */
  photoBatch?: boolean;
  /** An image model was asked for a picture. The words are in the message before, and the picture is the attachment. */
  picture?: import('./pictures').PictureJob;
  /** One-based image number within this branch and approved destination. */
  firstPhoto?: number;
  /** Local only. The precise numbered image groups sent for this completed answer. */
  photoSources?: { chat: string; model: string; groups: { turn: string; receipt: string; first: number; ids: string[] }[] };
  search?: SearchReport;
  model?: string;
  thinking?: string;
  thinkingMs?: number;
  /** From sending to the last word. Left out when a restart or an earlier part makes it unknown. */
  replyMs?: number;
  /** The work of the whole turn this reply ends, without the waits for approval. */
  workedMs?: number;
  continuation?: number;
  /** Silent replies Pagoda restarted for this reply. */
  restarts?: number;
  /** Seconds until Pagoda retries the reply it restarted. */
  retryInSeconds?: number;
  /** The step limit paused this reply, so the owner must send a message to continue. */
  pausedAtLimit?: boolean;
  budgetReached?: boolean;
  /** The provider stopped this reply at its output limit. The text is kept, and it is not complete. */
  outputLimit?: boolean;
  /** Older messages of this chat that were not sent with this request, because they didn't fit. */
  leftOut?: number;
  /** Pin a manual continuation to the provider and model that produced the partial reply. */
  budgetSource?: string;
  resumed?: boolean;
  usedTokens?: number;
  error?: string;
  status?: 'streaming' | 'done' | 'cancelled' | 'error';
  toolCalls?: ToolCall[];
  toolId?: string;
  displayOnly?: boolean;
  /** A divider the app shows in the conversation, such as where older work was summarized. */
  notice?: 'summary';
}
export type ChatNode = Message & { parentId: string | null };
export interface ChatTree {
  nodes: Record<string, ChatNode>;
  children: Record<string, string[]>;
  active: Record<string, string>;
}
/** Metadata only. The active conversation node holds the partial text. */
export interface ReplyJournal {
  messageId: string;
  source: string;
  launches: number;
  retries: number;
  retryAt?: number;
  deadline?: number;
  stalled?: boolean;
}

/** At most this many follow-ups wait in one chat. */
export const maxQueued = 10;
/** 'add-now' and 'now' go out at once: a new text, or one that waits already. */
export type QueueChange = 'add' | 'add-now' | 'now' | 'remove' | 'hold';
export type Queue = Pick<Thread, 'queued' | 'queueHeld' | 'queuedByPhone'>;
/** What a paired phone just did in a task that now runs because of it. */
export type PhoneAction = 'message' | 'plan' | 'approved' | 'rejected';

export interface Thread extends Partial<ChatTree> {
  resume?: ReplyJournal;
  /** Text follow-ups queued during a reply, oldest first. Saved so they survive a close or crash. */
  queued?: string[];
  /** The one of them that could not be sent. It and what follows wait until the owner sends or removes it. */
  queueHeld?: string;
  /** Those of them that came from a paired phone. */
  queuedByPhone?: string[];
  /** A follow-up that was not sent, kept here until the message box has saved it. Never sent on its own. */
  heldFollowUp?: string;
  options?: import('./preferences').Options;
  id: string;
  title: string;
  mode: Mode;
  /** When the chat started. Absent on chats saved before Pagoda kept it. */
  created?: number;
  updated: number;
  pinned?: boolean;
  archived?: boolean;
  temporary?: boolean;
  projectId?: string;
  persona?: string;
  messages: Message[];
  artifactEdits?: Record<string, string>;
  connectionId?: string;
  model?: string;
  workspace?: string;
  workspaceId?: string;
  instructions?: string;
  steps?: ToolStep[];
  /** The agent's own checklist for this task, shown above the conversation. */
  todos?: import('./todos').Todo[];
  /** Notes that stand in for older messages once the task outgrows the model's context. */
  summary?: TaskSummary;
  plan?: string;
  goal?: import('./goal').TaskGoal;
  finished?: boolean;
  /** Work done so far in a turn that waits for approval. */
  workedMs?: number;
  usedTokens?: number;
  systemPrompt?: string;
  /** The owner chose to sync this chat with paired phones. It has the same id there. */
  phoneSync?: true;
}
export const projectColors = ['sun', 'tide', 'nebula', 'ember', 'glacier', 'stone'] as const;
export type ProjectColor = (typeof projectColors)[number];
export interface Project {
  id: string; name: string; color: ProjectColor; instructions: string;
  files: Attachment[]; created: number; updated: number;
}
export interface PersonalSettings { name: string; about: string; reply: string }
export interface CreateChatOptions { projectId?: string; temporary?: boolean }
export interface MemoryItem { id: string; text: string; created: number }
export interface Prompt { title: string; text: string }
export interface Persona {
  name: string;
  instructions: string;
  tagline: string;
  greeting: string;
  starters: { title: string; hint: string; prompt: string; icon: string }[];
}
/** A chat or task, or a task in Fleet. */
export type NoticeTarget = { thread: string } | { task: string };
export interface OwnerNotice { target: NoticeTarget; title: string; body: string }
export const noticeSounds = ['never', 'background', 'always'] as const;
/** When a notification makes a sound. */
export type NoticeSound = typeof noticeSounds[number];

export interface AppData {
  relay?: import('./relay').RelayRoute;
  /** The last automatic switches, newest first. */
  relayLog?: import('./relay').RelaySwitch[];
  relaySpent?: import('./relay').RelaySpent;
  lastSeenVersion?: string;
  quickAsk?: QuickOptions;
  quickAskNotice?: string;
  historyNotice?: HistoryNoticeInfo;
  theme: Theme;
  accent?: Accent;
  readingFont?: ReadingFont;
  fonts?: FontPrefs;
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  zoom?: Zoom;
  activeConnection?: string;
  connections: Connection[];
  threads: Thread[];
  prompts: Prompt[];
  personas: Persona[];
  activePersona?: string;
  firstRun: boolean;
  approveReads?: boolean;
  /** Let tasks offer the model a tool that opens public web pages in a private, hidden browser. Off by default. */
  browsePages?: boolean;
  /** Apps Drive may use from Settings and from tasks. Shells, sign-in prompts and password managers are always refused. */
  driveApps?: import('./drive-types').DriveApps;
  /** Apps Drive may use without asking until the time given. */
  driveGrants?: import('./drive-types').DriveGrant[];
  driveLauncher?: import('./drive-types').DriveLauncherOptions;
  driveAppNotes?: import('./drive-types').DriveAppNote[];
  driveDrafts?: import('./drive-types').DriveDraft[];
  /** Let tasks in Act offer the model drive_app, which controls the app behind Pagoda after each approval. Windows only, off by default. */
  driveTasks?: boolean;
  /** Underline misspelled words in text boxes, using the Windows spell checker on this computer. */
  spellcheck?: boolean;
  /** Vim-style Normal and Insert modes in the message box. */
  vimKeys?: boolean;
  /** Turn off the two suggested follow-up questions under a finished chat reply. */
  hideFollowUps?: boolean;
  /** Show what a model thought before its reply, instead of one closed line. */
  showThinking?: boolean;
  noticeSound?: NoticeSound;
  /** Keep Pagoda still even when the computer allows motion. The computer's own setting always counts too. */
  reduceMotion?: boolean;
  /** Let an installed Windows copy ask GitHub for newer releases. Missing until the owner answers; nothing is checked before a yes. */
  checkUpdates?: boolean;
  settingsAgent?: import('./settings-agent').SettingsAgentState;
  /** Sent to the window, never saved: this copy can update itself, so Settings offers the choice. */
  updatable?: boolean;
  /** Pagoda's own version, for About. Never saved. */
  version?: string;
  continuity?: ContinuitySettings;
  externalPolicy?: import('./preferences').Options['policy'];
  externalAllowed?: import('./main/mcp/allowed').AllowedTools;
  /** Folders where tasks edit files without asking. Full access is never saved. */
  editFolders?: import('./access').EditFolders;
  editCounts?: import('./access').EditCounts;
  /** Folders the owner trusts or opened read-only. A folder that isn't here counts as read-only. */
  folderTrust?: import('./main/folder-trust').FolderTrusts;
  /** The owner's changes to the commands Pagoda never runs. */
  neverRun?: import('./never-run').NeverRun;
  memory?: MemoryItem[];
  useMemory?: boolean;
  personal?: PersonalSettings;
  projects?: Project[];
  canvasWidth?: number;
}
/** Commands that may run without a question right now, and the folders where Pagoda offers Auto-edit. */
export interface Allowed { grants: import('./main/grants').Grant[]; offers: string[];
  /** Folders the owner trusts. Any other one is open read-only. */
  trusted?: string[] }
export interface InitialData extends AppData {
  chatDrafts?: [string, string][];
  whatsNew: { show: boolean; available: boolean };
}
export type PhoneHealth = { status: 'unreachable' | 'running' | 'paired'; version?: string };
export interface PhoneDevice { id: string; name: string; added: number; lastSeen?: number; connected: boolean; fingerprint: string }
export interface PhoneChat { id: string; title: string; updated: number; synced: boolean; tooLong?: true }
export interface PhoneCheck { answers: boolean; host?: string; network?: 'public' | 'private' }
export interface PhoneStatus {
  available: boolean; error?: string; errorKey?: SetupErrorKey; errorArgs?: string[];
  /** When a phone last got through to this PC since Pagoda started, even if it was refused. */
  knocked?: number;
  enabled?: boolean; listening?: boolean; port?: number; tailnet?: boolean; fleetAccess?: boolean; approveResults?: boolean; approveSettings?: boolean; approvePulls?: boolean; chatSync?: boolean; models?: boolean; hosts?: string[];
  folders?: { id: string; name: string; path: string }[]; devices?: PhoneDevice[];
  offer?: { qr: string; expires: number; fingerprint?: string }; qr?: { size: number; path: string };
}
export interface StreamEvent {
  threadId: string;
  messageId: string;
  delta?: string;
  thinking?: string;
  done?: boolean;
  waiting?: boolean;
  photoProgress?: PhotoBatchProgress;
  /** Pagoda just moved this reply to the next model of an automatic order. */
  relay?: import('./relay').RelayReceipt;
  watch?: { restarts: number; resumed?: boolean; retryAt?: number; resend?: boolean };
  step?: RunStep;
  /** What changed about the task itself while it runs. The messages come when the run ends. */
  task?: Pick<Thread, 'mode' | 'title' | 'plan' | 'todos' | 'goal'>;
  /** A waiting follow-up joined the chat between two steps. The chat itself was sent just before. */
  delivered?: boolean;
}
/** The step a run is at, for the line above the message box. */
export interface RunStep {
  name: ToolStep['name'];
  params: Record<string, string | number>;
  /** How many files in a row it has read. */
  count: number;
  /** When it ended. Left out while it runs. */
  ended?: number;
}
export type ManualFleetWorkerState = 'queued' | 'done' | 'stopped' | 'needs-attention';
export type ManualFleetRunState = 'running' | 'complete' | 'stopped' | 'failed';
export type ManualFleetRecordView =
  | { state: 'empty' }
  | { state: 'unavailable' }
  | { state: ManualFleetRunState | 'interrupted'; startedAt: number; updatedAt: number;
      events: readonly { at: number; number: number; status: ManualFleetWorkerState }[] };

/** The profile Pagoda starts with. Its name is empty, so each language can show its own. */
export const mainProfile = 'main';
export const profileLimits = { count: 10, name: 40 } as const;
export interface Profile { id: string; name: string }
export interface ProfileList { current: string; profiles: Profile[] }
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
export type HistoryImportErrorKey = 'historyImport.windowUnavailable' | 'historyImport.previewExpired' | 'historyImport.savePending';
export type HistoryImportFailure = { ok: false; error: string; errorKey?: HistoryImportErrorKey };
type HistoryReply<T> = { ok: true; value: T } | HistoryImportFailure;
export type ChatFileFormat = 'markdown' | 'json' | 'pdf' | 'docx';
export type ChatExportErrorKey = 'chatExport.unsupportedFormat' | 'chatExport.temporaryChat';
export type ChatExportFailure = { ok: false; error: string; errorKey?: ChatExportErrorKey };
export type LibraryImportErrorKey = 'libraryImport.duplicatePersona' | 'libraryImport.personaCapacity';
export type LibraryImportFailure = { ok: false; error: string; errorKey?: LibraryImportErrorKey };
export type LibraryFileImportErrorKey = 'libraryFileImport.sensitiveFile' | 'libraryFileImport.backupFile'
  | 'libraryFileImport.sessionFile' | 'libraryFileImport.sessionTooLarge' | 'libraryFileImport.sessionFormat'
  | 'libraryFileImport.sessionEmpty';
export type LibraryFileImportFailure = { ok: false; error: string; errorKey?: LibraryFileImportErrorKey };
/** Setup, model tests and the Phone page. What a model server said itself has no key. */
export type SetupErrorKey = 'setup.invalidInput' | 'setup.failed' | 'setup.chooseServer' | 'setup.addressNotSecure' | 'setup.keyNeeded'
  | 'setup.planNeedsNoKey' | 'setup.modelToSave' | 'setup.modelToTest' | 'setup.serverSilent' | 'setup.serverUnavailable'
  | 'setup.serverRejected' | 'setup.notAModelList' | 'setup.localListUnreadable' | 'setup.noText' | 'setup.streamInvalid'
  | 'setup.streamError' | 'setup.streamEnded' | 'setup.replyUnreadable' | 'setup.stopped' | 'setup.reachTimeout' | 'setup.reachOffline' | 'setup.reachRefused' | 'setup.reachDropped'
  | 'setup.reachName' | 'setup.reachProxy' | 'setup.reachExpired' | 'setup.reachUntrusted' | 'setup.credentialUnreadable'
  | 'setup.credentialLocked' | 'setup.credentialUnprotected' | 'setup.saveFailed' | 'setup.saveDiskFull' | 'setup.saveNotAllowed'
  | 'setup.saveInUse' | 'setup.fileDiskFull' | 'setup.fileNotAllowed' | 'setup.fileInUse' | 'setup.ollamaNotStarted'
  | 'setup.ollamaBusy' | 'setup.ollamaFailed' | 'setup.ollamaIncomplete' | 'setup.ollamaCanceled' | 'setup.cliMissing'
  | 'setup.cliSignIn' | 'setup.cliSignInUnfinished' | 'setup.cliModel' | 'setup.cliFailed' | 'setup.cliUnreadable' | 'setup.cliTools'
  | 'setup.cliEnded' | 'setup.phoneOff' | 'setup.phoneOnPc' | 'setup.phonePort' | 'setup.phonePortUsed' | 'setup.phonePortBlocked'
  | 'setup.phoneNoNetwork' | 'setup.phonePortFailed' | 'setup.phoneSettingsUnreadable' | 'setup.phoneKeyUnreadable'
  | 'setup.folderAllowed' | 'setup.folderLimit' | 'setup.folderNotLocal' | 'setup.folderFailed';
export type SetupFailure = { ok: false; error: string; errorKey?: SetupErrorKey; errorArgs?: string[] };
export type SetupReply<T> = { ok: true; value: T } | SetupFailure;
type LibraryFileImportReply<T> = { ok: true; value: T } | LibraryFileImportFailure;
/** What a right-click on a message can do besides copying it. */
export interface MessageMenuRequest { rewind: boolean; fork: boolean }
export type MessageMenuChoice = 'text' | 'markdown' | 'rewind' | 'fork';

export interface Pagoda {
  driveEnable(enabled: boolean): Promise<Reply<void>>;
  driveDemo(example: import('./drive-types').DriveDemoChoice): Promise<Reply<import('./drive-types').DriveDemo>>;
  driveSetup(checkDesktop: boolean): Promise<Reply<import('./drive-types').DriveSetup>>;
  driveRun(request: import('./drive-types').DriveRequest): Promise<Reply<string>>;
  driveStop(): Promise<Reply<void>>;
  driveTiming(): Promise<Reply<import('./drive-types').DriveTiming | undefined>>;
  /** Where each action happened, for a task's step or for the last session from Settings. Empty once Pagoda has closed. */
  driveSteps(step?: string): Promise<Reply<(import('./drive-types').DriveShot | null)[]>>;
  /** What the last session from Settings did. */
  driveActions(): Promise<Reply<{ actions: import('./drive-types').DriveAction[]; instructed: boolean }>>;
  drivePresented(id: number): Promise<Reply<void>>;
  /** `changed` resumes too, and tells the model that the owner changed something in the window. */
  driveControl(action: 'pause' | 'resume' | 'changed' | 'reject', controlId: number): Promise<Reply<void>>;
  driveCompanionHover(over: boolean, pill?: boolean): Promise<Reply<void>>;
  onDriveView(listener: (view: DriveView, look: { theme: string; accent?: string; reduceMotion?: boolean }) => void): () => void;
  driveApps(apps: import('./drive-types').DriveApps): Promise<Reply<import('./drive-types').DriveApps>>;
  /** Apps allowed for two hours. A program file removes that one first. */
  /** Asks whether to trust the folder of this task. The answer is given in a system dialog. */
  trustFolder(id: string): Promise<Reply<void>>;
  driveAllowed(remove?: string): Promise<Reply<import('./drive-types').DriveGrant[]>>;
  driveTasks(value: boolean): Promise<Reply<void>>;
  driveLauncher(options: import('./drive-types').DriveLauncherOptions): Promise<Reply<{
    options: import('./drive-types').DriveLauncherOptions; notice: string;
  }>>;
  onDriveSettings(listener: () => void): () => void;
  driveAppNotes(value: import('./drive-types').DriveAppNote[]): Promise<Reply<import('./drive-types').DriveAppNote[]>>;
  driveDrafts(value: import('./drive-types').DriveDraft[]): Promise<Reply<import('./drive-types').DriveDraft[]>>;
  driveVoice(action: 'hold' | 'release' | 'discard' | 'use' | 'send', options?: import('./drive-types').DriveVoiceOptions): Promise<Reply<string>>;
  driveSpeechLanguages(): Promise<Reply<string[]>>;
  showHistoryFile(): Promise<Reply<void>>;
  quickPreferences(options: QuickOptions): Promise<Reply<{ options: QuickOptions; notice?: string }>>;
  quickInfo(): Promise<Reply<QuickInfo>>;
  quickDraft(text: string): Promise<Reply<void>>;
  quickResize(height: number): Promise<Reply<void>>;
  quickHide(): Promise<Reply<void>>;
  quickSend(text: string, snip?: string): Promise<Reply<Thread>>;
  quickDropSnip(): Promise<Reply<void>>;
  /** A new snip for Quick ask, or why the snip couldn't be taken. */
  onQuickSnip(listener: (file: Attachment | undefined, problem?: string) => void): () => void;
  quickStop(): Promise<Reply<void>>;
  quickOpen(id: string): Promise<Reply<void>>;
  onQuickShown(listener: () => void): () => void;
  onQuickReset(listener: () => void): () => void;
  onQuickChat(listener: (thread: Thread, open: boolean) => void): () => void;
  dictationProbe(): Promise<Reply<SpeechProbe>>;
  dictationStart(session: number): Promise<Reply<void>>;
  dictationStop(session: number, cancel: boolean): Promise<Reply<void>>;
  onDictation(listener: (event: DictationEvent) => void): () => void;
  openMicrophoneSettings(): Promise<Reply<void>>;
  initial(): Promise<Reply<InitialData>>;
  chatDraft(slot: string, text: string): Promise<Reply<void>>;
  updateReady(): Promise<Reply<boolean>>;
  onUpdateReady(listener: (ready: boolean) => void): () => void;
  onCheckUpdates(listener: (value: boolean) => void): () => void;
  /** The settings agent. Every one of these answers with the state after it. */
  settingsAgentStatus(): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentSet(input: { on?: boolean; auto?: import('./settings-agent').AutoLevel }): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentAsk(words: string, pasted: boolean): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentStop(): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentEdit(id: string, values: Partial<Record<import('./settings-agent').SettingId, import('./settings-agent').SettingValue>>): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentDecide(id: string, approved: boolean): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  settingsAgentUndo(id: string): Promise<Reply<import('./settings-agent').SettingsAgentStatus>>;
  /** The settings as they are now, after the agent changed or restored one. */
  onSettingsAgent(listener: (settings: Partial<AppData>) => void): () => void;
  restartToUpdate(hasDrafts: boolean): Promise<Reply<void>>;
  dismissWhatsNew(): Promise<Reply<void>>;
  setInterfaceLanguage(language: 'en' | 'zh-CN', choice: 'system' | 'en' | 'zh-CN'): Promise<Reply<void>>;
  /** The settings agent changed the language. The window keeps the choice. */
  onChooseLanguage?(listener: (choice: 'system' | 'en' | 'zh-CN') => void): void;
  setTheme(theme: Theme): Promise<Reply<void>>;
  setAccent(accent: Accent): Promise<Reply<void>>;
  setReadingFont(font: ReadingFont): Promise<Reply<void>>;
  setFonts(fonts: FontPrefs): Promise<Reply<FontPrefs>>;
  setSidebarCollapsed(collapsed: boolean): Promise<Reply<void>>;
  setSidebarWidth(width: number): Promise<Reply<void>>;
  setModel(id: string, model: string, threadId?: string): Promise<Reply<void>>;
  setZoom(zoom: Zoom): Promise<Reply<void>>;
  create(mode: 'chat' | 'plan', options?: CreateChatOptions): Promise<Reply<Thread>>;
  closeTemporary(id: string): Promise<Reply<void>>;
  /** Moves a task between Plan and Act. It starts nothing by itself. */
  setMode(id: string, mode: 'plan' | 'act'): Promise<Reply<Thread>>;
  setAccess(id: string, level: import('./access').Access): Promise<Reply<Thread>>;
  allowed(): Promise<Reply<Allowed>>;
  /** Approves the command under review and lets the same text run in this project for a while. */
  allowInProject(thread: string, id: string, feedback?: string): Promise<Reply<Thread>>;
  removeGrant(id: string): Promise<Reply<void>>;
  /** Keeps Ask first in this task's folder, and doesn't offer Auto-edit there again. */
  dismissEditOffer(thread: string): Promise<Reply<void>>;
  onAllowed(listener: (allowed: Allowed) => void): () => void;
  updateChat(id: string, action: 'pin' | 'archive' | 'project', value: boolean | string | null): Promise<Reply<Thread>>;
  setPersonal(settings: PersonalSettings): Promise<Reply<PersonalSettings>>;
  setUseMemory(value: boolean): Promise<Reply<void>>;
  removeMemory(id: string): Promise<Reply<void>>;
  saveProject(input: { id?: string; name: string; color: ProjectColor; instructions: string }): Promise<Reply<Project>>;
  deleteProject(id: string): Promise<Reply<AppData>>;
  addProjectFile(id: string, name: string, bytes: Uint8Array, image: boolean): Promise<Reply<Project>>;
  removeProjectFile(id: string, attachmentId: string): Promise<Reply<Project>>;
  proposeChatExport(id: string, format?: ChatFileFormat): Promise<
    { ok: true; value: { id: string; path: string } | undefined } | ChatExportFailure
  >;
  copyDiagnostics(): Promise<Reply<void>>;
  profiles(): Promise<Reply<ProfileList>>;
  createProfile(name: string): Promise<Reply<Profile>>;
  renameProfile(id: string, name: string): Promise<Reply<ProfileList>>;
  /** Restarts Pagoda in another profile. False when the owner chose to stay. */
  openProfile(id: string): Promise<Reply<boolean>>;
  deleteProfile(id: string): Promise<Reply<ProfileList>>;
  copyChatCode(id: string): Promise<Reply<void>>;
  previewCanvas(source: string): Promise<Reply<string>>;
  previewDiagram(source: string, kind?: DrawingKind): Promise<Reply<string>>;
  /** A page for an interactive visual, with Pagoda's own copies of the libraries it asks for. */
  previewVisual(html: string, libraries: readonly VisualLibrary[]): Promise<Reply<string>>;
  releaseCanvas(id: string): Promise<Reply<void>>;
  setCanvasWidth(width: number): Promise<Reply<void>>;
  saveArtifactEdit(threadId: string, key: string, source: string): Promise<Reply<string>>;
  selectModel(id: string): Promise<Reply<void>>;
  setRelay(route: import('./relay').RelayRoute | null): Promise<Reply<import('./relay').RelayRoute | undefined>>;
  relayDecision(token: string, approved: boolean): Promise<Reply<void>>;
  relayStatus(): Promise<Reply<{ log: import('./relay').RelaySwitch[]; usedToday: number }>>;
  onRelayReview(listener: (review?: import('./relay').RelayReview) => void): () => void;
  saveConnection(connection: Connection, key: string): Promise<SetupReply<Connection>>;
  models(connection: Connection, key?: string): Promise<SetupReply<string[]>>;
  codexStatus(): Promise<SetupReply<CodexStatus>>;
  codexLogin(): Promise<SetupReply<CodexStatus>>;
  ollamaStatus(): Promise<SetupReply<OllamaStatus>>;
  /** Starts the installed Ollama and answers once it does. */
  ollamaStart(): Promise<SetupReply<OllamaStatus>>;
  ollamaPull(): Promise<SetupReply<OllamaStatus>>;
  ollamaCancel(): Promise<Reply<void>>;
  ollamaDownload(): Promise<Reply<void>>;
  /** Opens Pagoda's privacy page. It takes no address. */
  openPrivacy(): Promise<Reply<void>>;
  /** Asks in a native dialog that shows the real address, then opens an https link from an answer. */
  openLink(url: string): Promise<Reply<void>>;
  /** Shows the native menu for a message. No value means that it was closed. */
  messageMenu(request: MessageMenuRequest): Promise<Reply<MessageMenuChoice | undefined>>;
  /** The system Pagoda runs on, as Node names it. */
  readonly platform?: string;
  /** Opens the provider's own API key page in the browser. */
  openKeyPage(kind: ProviderKind): Promise<Reply<void>>;
  onOllamaProgress(listener: (event: OllamaProgress) => void): () => void;
  /** The context a local server loaded this model with, or nothing when it isn't loaded or doesn't say. */
  localContext(connection: string, model: string): Promise<Reply<number | undefined>>;
  probeLocal(kind: LocalProviderKind): Promise<SetupReply<string[]>>;
  /** Whether Ollama passes this model's requests on to its own servers. */
  cloudModel(model: string): Promise<Reply<boolean>>;
  testConnection(connection: Connection, key: string): Promise<SetupReply<string>>;
  dismissSetup(): Promise<SetupReply<void>>;
  cancelPhotoReview(token: string): Promise<Reply<void>>;
  reviewPhotos(threadId: string | undefined, text: string, ids: string[], connectionId: string): Promise<Reply<PhotoBatchReview>>;
  send(threadId: string, text: string, options?: SendOptions): Promise<Reply<Thread>>;
  addImage(name: string, bytes: Uint8Array, threadId?: string): Promise<Reply<Attachment>>;
  addFile(name: string, bytes: Uint8Array, threadId?: string): Promise<Reply<Attachment>>;
  removeUpload(id: string): Promise<Reply<void>>;
  attachmentText(id: string): Promise<Reply<string>>;
  proposeImageSave(id: string): Promise<Reply<{ id: string; path: string } | undefined>>;
  stop(threadId: string): Promise<Reply<void>>;
  resumeBudget(threadId: string): Promise<Reply<Thread>>;
  gitChanges(threadId: string): Promise<Reply<GitChanges>>;
  gitDiff(threadId: string, path: string): Promise<Reply<WorkspaceChange>>;
  gitCommit(threadId: string, message: string, paths: string[]): Promise<Reply<{ hash: string; subject: string }>>;
  /** A findings-first review of the task folder's uncommitted changes. */
  review(threadId: string, focus?: string): Promise<Reply<ChangeReview>>;
  editMessage(threadId: string, messageId: string, text: string, withoutImages?: boolean): Promise<Reply<Thread>>;
  compareMessage(threadId: string, originalId: string, model: string): Promise<Reply<{ thread: Thread; candidateId?: string }>>;
  keepComparedReply(threadId: string, originalId: string, chosenId: string): Promise<Reply<Thread>>;
  retryMessage(threadId: string, messageId: string, style?: 'shorter' | 'longer', model?: string): Promise<Reply<Thread>>;
  switchMessage(threadId: string, messageId: string, offset: -1 | 1): Promise<Reply<Thread>>;
  remember(text: string): Promise<Reply<MemoryItem>>;
  copy(text: string): Promise<Reply<void>>;
  proposeSave(text: string, format: 'code' | 'markdown' | 'run-record'): Promise<Reply<{ id: string; path: string } | undefined>>;
  /** Starts making a PDF or Word file from Markdown and asks where to save it. A title is given only for a document that has its own. */
  proposeDocument(text: string, format: 'pdf' | 'docx' | 'pptx' | 'xlsx', title?: string): Promise<Reply<{ id: string; path: string } | undefined>>;
  /** Rebuilds the reviewed screenshot table from the saved chat and asks where to save it. */
  proposeScreenshotSave(threadId: string, answerId: string): Promise<Reply<{ id: string; path: string } | undefined>>;
  decideSave(id: string, approved: boolean): Promise<Reply<void>>;
  chooseWorkspace(id: string): Promise<Reply<Thread>>;
  /** With `apart`, the summary starts a new chat and this one stays as it is. */
  compact(thread: string, apart?: boolean): Promise<Reply<Thread>>;
  commands(thread?: string): Promise<Reply<import('./composer').SlashCommand[]>>;
  skillProblem(): Promise<Reply<{ message: string; detail?: string } | undefined>>;
  files(id: string, deep?: boolean): Promise<Reply<{ path: string; kind: 'file' | 'folder' }[]>>;
  preview(id: string, path: string): Promise<Reply<string>>;
  decideTool(thread: string, id: string, approved: boolean, feedback?: string, confirmRisk?: boolean, selection?: import('./hunks').HunkSelection, pageReceipt?: string): Promise<Reply<Thread>>;
  previewBrowser(thread: string, id: string): Promise<Reply<{ receipt: string; image: string; host: string; model: string; expiresAt: number }>>;
  approveReads(value: boolean): Promise<Reply<void>>;
  browsePages(value: boolean): Promise<Reply<void>>;
  /** Installed plugins, each checked against the digest pinned at install. */
  plugins(): Promise<Reply<PluginInfo[]>>;
  /** Choose a plugin folder and see what it adds. Undefined when the owner cancels. */
  reviewPlugin(): Promise<Reply<PluginReview | undefined>>;
  installPlugin(digest: string): Promise<Reply<PluginInfo[]>>;
  pluginEnabled(name: string, value: boolean): Promise<Reply<PluginInfo[]>>;
  removePlugin(name: string): Promise<Reply<PluginInfo[]>>;
  spellcheck(value: boolean): Promise<Reply<void>>;
  hideFollowUps(value: boolean): Promise<Reply<void>>;
  showThinking(value: boolean): Promise<Reply<void>>;
  setNoticeSound(value: NoticeSound): Promise<Reply<void>>;
  /** Tells Pagoda what is on screen: a chat's id, "fleet", or nothing of either. Its notifications go away. */
  viewing(place: string): Promise<Reply<void>>;
  /** Words for something that happened elsewhere. Without a notice, the one for this place goes away. */
  onNotice(listener: (target: NoticeTarget, notice?: OwnerNotice) => void): () => void;
  /** The owner chose a notification. */
  onOpenNotice(listener: (target: NoticeTarget) => void): () => void;
  reduceMotion(value: boolean): Promise<Reply<void>>;
  checkUpdates(value: boolean): Promise<Reply<void>>;
  vimKeys(value: boolean): Promise<Reply<void>>;
  /** Change the follow-ups waiting in a chat. Returns what waits now. */
  changeQueue(threadId: string, change: QueueChange, value: string): Promise<Reply<Queue>>;
  /** Take one follow-up out of the saved queue and keep it as this chat's draft. */
  returnQueued(threadId: string, value: string, draft: string): Promise<Reply<Queue>>;
  controls(id: string): Promise<Reply<import('./preferences').ProjectControls>>;
  preferences(id: string, value: import('./preferences').Options): Promise<Reply<Thread>>;
  /** Changes the never-run list. Removing a default needs the typed word. */
  neverRun(action: 'add' | 'drop' | 'on' | 'off', value: string, typed?: string): Promise<Reply<import('./never-run').NeverRun>>;
  externalPolicy(key: string, permission: import('./preferences').Permission): Promise<Reply<void>>;
  fork(id: string): Promise<Reply<Thread>>;
  branch(id: string, title: string): Promise<Reply<Thread>>;
  aside(id: string, question: string): Promise<Reply<string>>;
  /** Sends one paid request, for exactly the price that was shown. */
  makePicture(id: string, request: import('./pictures').PictureRequest): Promise<Reply<Thread>>;
  command(id: string, source: string): Promise<Reply<Thread>>;
  fleetAnswer(id: string, answer: string, revision: string): Promise<Reply<void>>;
  /** Send guidance to the active turn when supported, or queue it for the next turn. */
  fleetSteer(id: string, guidance: string): Promise<Reply<void>>;
  continuity(value: ContinuitySettings): Promise<Reply<void>>;
  /** `access` is what the owner chose on the plan for this task, and `text` the plan as they changed it. */
  /** Rewords the goal of a task, or drops it. Works while the task runs. */
  setGoal(id: string, text: string | null): Promise<Reply<import('./goal').TaskGoal | undefined>>;
  startAct(id: string, planRevision?: string, choice?: { access?: 'ask' | 'edit'; text?: string }): Promise<Reply<Thread>>;
  restore(id: string, step: string): Promise<Reply<Thread>>;
  /** Takes chosen changes back out of the files. It is saved as a step, so it can be undone like any other. */
  undoWork(id: string, choice: import('./work-changes').UndoChoice): Promise<Reply<Thread>>;
  /** Copies the chat as it was before a message and returns that message's text. The files stay as they are. */
  branchFrom(id: string, message: string): Promise<Reply<{ thread: Thread; text: string }>>;
  rewind(id: string, message: string, scope: import('./rewind').RewindScope): Promise<Reply<{ thread: Thread; text?: string; refused?: import('./rewind').RewindRefusal }>>;
  rename(id: string, title: string): Promise<Reply<Thread>>;
  remove(id: string): Promise<Reply<void>>;
  /** Deletes this chat if Pagoda closes before `remove` is called. Without an id nothing is waiting any more. */
  removeOnClose(id?: string): Promise<Reply<void>>;
  savePrompt(prompt: Prompt): Promise<Reply<AppData>>;
  importCode(type: 'prompts' | 'persona', code: string): Promise<{ ok: true; value: AppData } | LibraryImportFailure>;
  copyShareCode(type: 'prompts' | 'persona', name?: string): Promise<Reply<void>>;
  persona(name: string | undefined): Promise<Reply<AppData>>;
  importBackup(): Promise<LibraryFileImportReply<{ added: number; skipped: number; data: AppData } | undefined>>;
  chooseHistory(request: string): Promise<HistoryReply<HistoryPreview | undefined>>;
  cancelHistory(request: string): Promise<Reply<void>>;
  confirmHistory(token: string): Promise<HistoryReply<Thread[]>>;
  /** Opens a Claude Code or Codex session file and adds its conversation as a chat. */
  importSession(): Promise<LibraryFileImportReply<{ added: number; title: string; id: string; data: AppData } | undefined>>;
  phoneHealth(): Promise<Reply<PhoneHealth>>;
  fleetSnapshot(): Promise<Reply<FleetSnapshot>>;
  /** The agent programs a task can use. Looks for them and starts none. */
  fleetAgents(): Promise<Reply<import('./fleet-types').FleetAgentChoice[]>>;
  /** Setup, variables and services for the separate copies of this project. */
  fleetEnvironment(folder: string): Promise<Reply<import('./fleet-types').FleetEnvironment>>;
  /** Commands are asked about once more in a native prompt. No value means the owner cancelled. */
  fleetSaveEnvironment(folder: string, value: import('./fleet-types').FleetEnvironment): Promise<Reply<import('./fleet-types').FleetEnvironment | undefined>>;
  fleetAddAgent(input: { name: string; command: string }): Promise<Reply<import('./fleet-types').FleetAgentChoice[]>>;
  fleetRemoveAgent(id: string): Promise<Reply<import('./fleet-types').FleetAgentChoice[]>>;
  /** What a run could touch if it started now. Starts nothing. */
  fleetAccess(request: import('./fleet-access').FleetAccessRequest): Promise<Reply<import('./fleet-access').FleetAccess>>;
  fleetAddKeys(input: { provider: ProviderKind; text: string; baseUrl?: string; label?: string }): Promise<Reply<{ added: number; duplicates: number; rejected: number }>>;
  fleetUseSavedKey(connectionId: string): Promise<Reply<void>>;
  fleetUpdateKey(id: string, patch: { enabled?: boolean; label?: string }): Promise<Reply<void>>;
  fleetRemoveKey(id: string): Promise<Reply<void>>;
  fleetCreateTask(input: { title?: string; goal: string; provider: ProviderKind | 'any'; model: string; maxTurns?: number;
    workspace?: string; confirmedWorkspace?: string; autonomy?: 'review' | 'auto'; budgetHours?: number; spendCapUsd?: number; separate?: boolean; browse?: 'ask' | 'allow'; readPage?: string;
    /** An agent program in place of a model. `agentBill` says that the owner knows the cap doesn't cover it. */
    agent?: string; agentBill?: boolean;
    /** A project folder on a server, reached with the owner's own ssh. */
    server?: { host: string; path: string } }): Promise<Reply<FleetTask>>;
  /** Connects once with the owner's own ssh and gives the folder's real path there. */
  fleetCheckServer(host: string, path: string): Promise<Reply<import('./fleet-types').FleetServer>>;
  /** Ends a fleet task's separate copy: keep its work on the branch, or discard both. */
  fleetRestoreCopy(id: string): Promise<Reply<void>>;
  fleetFinishCopy(id: string, mode: 'keep' | 'discard'): Promise<Reply<{ branch: string; committed: boolean }>>;
  /** Saves a schedule that starts the task again and again while Pagoda is open. */
  fleetCreateSchedule(input: Parameters<Pagoda['fleetCreateTask']>[0] & { repeat: ScheduleRepeat; time: string; day?: number }): Promise<Reply<FleetSchedule>>;
  fleetScheduleControl(id: string, action: 'enable' | 'disable' | 'run' | 'remove'): Promise<Reply<void>>;
  fleetDecide(id: string, approvalId: string, approved: boolean, note?: string): Promise<Reply<void>>;
  fleetCheckGoal(plan: import('./fleet-plan').FleetPlan, model: string): Promise<Reply<FleetGoalCheckResult>>;
  fleetForgetGoal(): Promise<Reply<void>>;
  fleetLeadDraft(action: 'enable' | 'disable' | 'save' | 'open' | 'remove', displayRevision?: string):
    Promise<Reply<import('./fleet-plan').FleetPlanDraft | undefined>>;
  fleetDraftGoal(goal: string, folder: string, model: string): Promise<Reply<import('./fleet-plan').FleetPlan>>;
  fleetCombineGoal(id: string): Promise<Reply<import('./fleet-types').FleetGoalCombine>>;
  fleetStartGoal(id: string, keepManualRecord?: boolean): Promise<Reply<string>>;
  fleetManualRecord(): Promise<Reply<ManualFleetRecordView>>;
  fleetDeleteManualRecord(): Promise<Reply<void>>;
  fleetStopGoal(id: string): Promise<Reply<void>>;
  fleetGoalEdit(id: string): Promise<Reply<WorkspaceChange>>;
  /** Start a lead run. The folder must be the one last chosen with fleetPickWorkspace('lead'), and more projects with 'lead-more'. */
  fleetLeadStart(input: import('./fleet-lead').LeadStartInput): Promise<Reply<string>>;
  /** Dismiss takes the id of the run from fleetLeadClosing as `revision`. Continue takes 'may-bill-again' once the owner saw the unfinished paid requests. */
  fleetLeadAct(action: 'approve' | 'decline' | 'continue' | 'stop' | 'dismiss', revision?: string, note?: string): Promise<Reply<void>>;
  /** Choose a task's model by its place in the run's list. Null leaves a task that asks for a stronger model as failed. */
  fleetLeadAssign(revision: string | undefined, task: number, model: number | null): Promise<Reply<void>>;
  /** Let a capped task continue with the amounts that were shown. */
  fleetLeadRaise(task: number, raise: import('./fleet-lead').LeadRaise): Promise<Reply<void>>;
  /** Guide unfinished work of a run, all of it or one task. */
  fleetLeadSteer(note: string, task?: number): Promise<Reply<void>>;
  /** Go on with the unfinished tasks of a run that ended. Accepted work stays. Takes 'may-bill-again' once the owner saw the unfinished paid requests. */
  fleetLeadRetry(note?: string, again?: 'may-bill-again'): Promise<Reply<void>>;
  /** Take the owner's newer branch into a finished run, and have workers redo the files both changed. */
  fleetLeadUpdate(): Promise<Reply<void>>;
  /** Start one more project of a goal that spans several. */
  fleetLeadNext(input: import('./fleet-lead').LeadNextInput): Promise<Reply<string>>;
  /** Bring back the finished run of another project of the goal. */
  fleetLeadShow(project: number): Promise<Reply<void>>;
  /** What clearing this run would delete and keep, or the run of one project. Nothing is deleted yet. */
  fleetLeadClosing(project?: number): Promise<Reply<import('./fleet-lead').LeadClosing>>;
  /** What applying the candidate would change. Nothing changes yet. */
  fleetLeadReview(): Promise<Reply<import('./fleet-lead').LeadApplyReview | 'applied'>>;
  /** Run these commands on the exact result applying would produce, in a separate copy. An empty list turns checks off for this project. */
  fleetLeadCheck(commands: string[]): Promise<Reply<void>>;
  /** Owner only, on this PC: run the project's saved checks by themselves before each result joins. */
  fleetLeadAutoCheck(on: boolean): Promise<Reply<void>>;
  /** Have a worker change one task of a finished run. `output` adds the end of the failed check's output to the note. */
  fleetLeadSendBack(task: number, note: string, output: boolean): Promise<Reply<void>>;
  /** Send a changed file back to its task with a comment, on one line of the finished file or on the whole file. */
  fleetLeadComment(file: string, line: number | undefined, note: string): Promise<Reply<void>>;
  fleetLeadCheckStop(): Promise<Reply<void>>;
  /** On a plan that waits for review: let 2 or 3 models do one task, by their places in the run's list. One model ends the race. */
  fleetLeadRace(revision: string, task: number, models: number[]): Promise<Reply<void>>;
  /** The finished versions of a raced task. */
  fleetLeadRaceEntries(task: number): Promise<Reply<import('./fleet-lead').LeadRaceEntry[]>>;
  /** Run these commands on each finished version. */
  fleetLeadRaceCheck(task: number, commands: string[]): Promise<Reply<void>>;
  /** Keep this version and leave the others out. */
  fleetLeadKeep(task: number): Promise<Reply<void>>;
  /** Asks once more in a native prompt. False means the owner cancelled. */
  fleetLeadApply(id: string): Promise<Reply<boolean>>;
  /** What undoing the applied work would change. Nothing changes yet. */
  fleetLeadUndoReview(): Promise<Reply<import('./fleet-lead').LeadUndoReview>>;
  /** Adds a commit that takes the applied work out again. Asks once more in a native prompt. False means the owner cancelled. */
  fleetLeadUndo(id: string): Promise<Reply<boolean>>;
  /** Open GitHub issues of the folder last chosen for a lead run, through the owner's gh program. */
  fleetLeadIssues(folder: string): Promise<Reply<{ repo: string; issues: import('./fleet-lead').LeadIssueRow[] }>>;
  /** One issue as a goal to read and change. Nothing starts. */
  fleetLeadIssue(folder: string, number: number): Promise<Reply<import('./fleet-lead').LeadIssue>>;
  /** What a pull request for the finished work would publish. Nothing is pushed yet. */
  fleetLeadPullReview(): Promise<Reply<import('./fleet-lead').LeadPullReview>>;
  /** Pushes the reviewed branch and opens its pull request. Asks once more in a native prompt. False means the owner cancelled. */
  fleetLeadPull(id: string, title: string, body: string): Promise<Reply<boolean>>;
  /** Clears how models did in earlier runs on this PC. */
  /** Pull requests of projects the owner turned this on for, through their own gh program. */
  githubStatus(): Promise<Reply<import('./github-work').GithubStatus>>;
  /** Pick a project folder and turn this on for it. The folder, or nothing when the owner cancelled. */
  githubEnable(): Promise<Reply<string | undefined>>;
  githubDisable(folder: string): Promise<Reply<void>>;
  githubPulls(folder: string): Promise<Reply<import('./github-work').PullList>>;
  /** False when the owner said no in the prompt. With `wait` it merges once the checks have passed. */
  githubMerge(folder: string, choice: { number: number; head: string; method: import('./github-work').MergeMethod; wait: boolean }): Promise<Reply<boolean>>;
  /** Merges these one after the other, after one prompt on the PC. False when the owner said no. */
  githubMergeList(folder: string, choice: { pulls: { number: number; head: string }[]; method: import('./github-work').MergeMethod; each: boolean; use?: import('./github-work').WorkModel; attempts?: number }): Promise<Reply<boolean>>;
  /** Starts a Fleet task for the failed checks of one pull request. */
  githubFix(folder: string, choice: { number: number; head: string; use: import('./github-work').WorkModel; attempts: number }): Promise<Reply<void>>;
  /** The fix that waits for the owner, with every file. */
  githubReview(id: string): Promise<Reply<import('./github-work').PushReview>>;
  /** Push exactly this commit, or merge it when a list asks before each merge. False when the owner said no in the prompt. */
  githubAllow(id: string, commit: string): Promise<Reply<boolean>>;
  githubSendBack(id: string, commit: string, note: string): Promise<Reply<void>>;
  githubResume(id: string): Promise<Reply<void>>;
  githubCancel(id: string): Promise<Reply<void>>;
  fleetLeadForgetScores(): Promise<Reply<void>>;
  fleetLeadFull(on: boolean, confirmed?: true): Promise<Reply<void>>;
  fleetPickWorkspace(purpose?: 'plan' | 'lead' | 'lead-more'): Promise<Reply<string | undefined>>;
  fleetControl(id: string, action: 'pause' | 'resume' | 'stop' | 'remove'): Promise<Reply<void>>;
  fleetConcurrency(value: number): Promise<Reply<void>>;
  mcpStatus(): Promise<Reply<McpStatus>>;
  mcpCheck(name: string, revision: string): Promise<Reply<McpServerStatus>>;
  /** Sign in to an HTTP MCP server in the browser, then check it. */
  mcpSignIn(name: string, revision: string): Promise<Reply<McpServerStatus>>;
  mcpCancelSignIn(name: string): Promise<Reply<void>>;
  mcpSignOut(name: string): Promise<Reply<McpServerStatus>>;
  /** opened: the owner is on the Phone page, so Linux may ask to unlock the key store. */
  phoneStatus(opened?: boolean): Promise<SetupReply<PhoneStatus>>;
  phoneSettings(change: { enabled?: boolean; tailnet?: boolean; fleetAccess?: boolean; approveResults?: boolean; approveSettings?: boolean; approvePulls?: boolean; chatSync?: boolean; models?: boolean; port?: number }): Promise<SetupReply<PhoneStatus>>;
  /** Saved chats, with the ones chosen to sync with paired phones marked. */
  phoneChats(): Promise<Reply<PhoneChat[]>>;
  phoneSyncChat(id: string, on: boolean): Promise<Reply<PhoneChat[]>>;
  phonePair(): Promise<SetupReply<PhoneStatus>>;
  /** Whether Pagoda answers at this PC's own network address, and what Windows takes that network for. */
  phoneCheck(): Promise<SetupReply<PhoneCheck>>;
  phoneFirewall(): Promise<Reply<void>>;
  phoneCancelPair(): Promise<SetupReply<PhoneStatus>>;
  phoneRevoke(id: string): Promise<SetupReply<PhoneStatus>>;
  phoneAddFolder(): Promise<SetupReply<PhoneStatus>>;
  phoneRemoveFolder(id: string): Promise<SetupReply<PhoneStatus>>;
  /** A phone started or decided something in a task. Without an action, what came of it has ended. */
  onPhoneAction(listener: (threadId: string, action?: PhoneAction) => void): () => void;
  onPhone(listener: () => void): () => void;
  onThread(listener: (thread: Thread) => void): () => void;
  onStream(listener: (event: StreamEvent) => void): () => void;
  /** `command` names one that runs without a card, and is empty once it ended. */
  onCommand(listener: (event: { threadId: string; delta: string; command?: string }) => void): () => void;
}
declare global { interface Window { orbit: Pagoda } }

export function numberedPlan(text: string) {
  return /^\s*1[.)]\s+\S/m.test(text);
}

/** Act can accept only the current completed reply, including its automatic continuations. */
export function currentPlan(thread: Thread): string | undefined {
  if (thread.mode !== 'plan' || thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) return;
  const { messages } = thread;
  let end = messages.length - 1;
  while (messages[end]?.displayOnly) end--;
  const complete = (message?: Message) => message?.role === 'assistant' && message.status === 'done'
    && !message.inherited && !message.pausedAtLimit && !message.budgetReached && !message.displayOnly && !message.toolCalls?.length;
  if (!complete(messages[end])) return;
  let start = end;
  while (messages[start].continuation && complete(messages[start - 1])) start--;
  const text = messages.slice(start, end + 1).map(message => message.text).join('\n\n');
  return numberedPlan(text) ? text : undefined;
}

/**
 * Names the plan a person is looking at: the id of the reply that ends it. Start Act sends it back,
 * so a plan that changed after it was shown is never started unseen.
 */
export function planRevision(thread: Thread): string | undefined {
  if (currentPlan(thread) === undefined) return;
  let end = thread.messages.length - 1;
  while (thread.messages[end]?.displayOnly) end--;
  return thread.messages[end]?.id;
}

/** A plugin adds skills and sub-agents, which are Markdown instructions. It never runs code. */
export interface PluginItem { name: string; description: string }
/** What the owner sees before installing: everything the plugin adds, and the digest the install must match. */
export interface PluginReview {
  name: string;
  version: string;
  description: string;
  publisher?: string;
  skills: PluginItem[];
  agents: PluginItem[];
  /** Files in the folder that Pagoda leaves behind because a plugin can't use them. */
  skipped: number;
  digest: string;
  /** The version already installed under this name, when this review would replace it. */
  replaces?: string;
}
export type PluginStatus = 'ready' | 'changed' | 'missing';
export interface PluginInfo extends Omit<PluginReview, 'skipped' | 'replaces'> { enabled: boolean; status: PluginStatus }
