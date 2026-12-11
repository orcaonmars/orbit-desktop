import type { HistoryNoticeInfo } from './history-notice';
import type { QuickInfo, QuickOptions } from './quick-ask';
import type { DictationEvent, SpeechProbe } from './dictation-types';
export type Theme = 'system' | 'dark' | 'light' | 'midnight';
export type Accent = 'sun' | 'tide' | 'nebula' | 'ember' | 'glacier';
export type ReadingFont = 'sans' | 'serif';
export const themeNames: Record<Theme, string> = { system: 'System', dark: 'Night', light: 'Paper', midnight: 'Midnight' };
export const accentNames: Record<Accent, string> = { sun: 'Sun', tide: 'Tide', nebula: 'Nebula', ember: 'Ember', glacier: 'Glacier' };
export const readingFontNames: Record<ReadingFont, string> = { sans: 'Sans', serif: 'Serif' };
export const zoomLevels = [1, 1.25, 1.5, 2] as const;
export type Zoom = (typeof zoomLevels)[number];
export type Mode = 'chat' | 'plan' | 'act';
export type ProviderKind = 'lmstudio' | 'ollama' | 'custom' | 'google';
export type LocalProviderKind = 'lmstudio' | 'ollama';
export type ToolName = 'list_files' | 'read_file' | 'search_files' | 'write_file' | 'edit_file' | 'run_command' | 'update_todos' | 'ask_user' | 'finish';
export interface WorkspaceChange { path: string; before: string | null; after: string | null }
export interface ToolStep {
  id: string;
  name: ToolName | 'restore';
  params: Record<string, string | number>;
  callId?: string;
  status: 'pending' | 'running' | 'approved' | 'rejected' | 'failed' | 'interrupted' | 'blocked';
  output?: string;
  changes?: WorkspaceChange[];
  checkpoint?: boolean;
  commandState?: 'completed' | 'stopped' | 'timed-out' | 'failed';
  /** A general PowerShell command (not one of the confined inspection verbs). */
  shell?: boolean;
  /** Plain-English reasons the command is risky. Risky commands need a second confirmation. */
  risks?: string[];
  exitCode?: number;
}

export interface Connection {
  id: string;
  kind: ProviderKind;
  name: string;
  url: string;
  model: string;
  keyMask?: string;
  toolProtocol?: 'native' | 'text';
  contextTokens?: number;
}

export const presets: Record<ProviderKind, { label: string; url: string }> = {
  lmstudio: { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  ollama: { label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  custom: { label: 'OpenAI compatible', url: '' },
  google: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
};

export interface ToolCall { id: string; name: string; arguments: string }
export interface Attachment {
  id: string;
  kind: 'image' | 'pdf' | 'docx' | 'text';
  name: string;
  size: number;
  mime: string;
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
export const maxDraftUploads = 10;
export const uploadSizeMB = { image: 20, pdf: 32, docx: 20, text: 2 } as const;

export function fileExtension(name: string) {
  return name.split('.').length > 1 ? name.split('.').at(-1)?.toLowerCase() ?? '' : '';
}

export function unreadableFile(name: string) {
  return "Orbit can't read " + name + '. Try a PDF, Word, text or image file.';
}

export function uploadTooLarge(name: string, kind: Attachment['kind']) {
  const label = { image: 'images', pdf: 'PDFs', docx: 'Word files', text: 'text files' }[kind];
  return name + ' is too big. The limit for ' + label + ' is ' + uploadSizeMB[kind] + ' MB.';
}

export interface SendOptions { workspaceFiles?: string[]; uploads?: string[] }

export interface TaskSummary { text: string; upTo: string; created: number; replaced: number }
export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  attachments?: Attachment[];
  model?: string;
  thinking?: string;
  thinkingMs?: number;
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
export interface Thread extends Partial<ChatTree> {
  id: string;
  title: string;
  mode: Mode;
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
  finished?: boolean;
  usedTokens?: number;
  systemPrompt?: string;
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
export interface AppData {
  lastSeenVersion?: string;
  quickAsk?: QuickOptions;
  quickAskNotice?: string;
  historyNotice?: HistoryNoticeInfo;
  theme: Theme;
  accent?: Accent;
  readingFont?: ReadingFont;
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
  memory?: MemoryItem[];
  useMemory?: boolean;
  personal?: PersonalSettings;
  projects?: Project[];
  canvasWidth?: number;
}
export interface InitialData extends AppData {
  whatsNew: { show: boolean; available: boolean };
}
export type PhoneHealth = { status: 'unreachable' | 'running' | 'paired'; version?: string };
export interface PhoneDevice { id: string; name: string; added: number; lastSeen?: number; connected: boolean; fingerprint: string }
export interface PhoneStatus {
  available: boolean; error?: string;
  enabled?: boolean; listening?: boolean; port?: number; tailnet?: boolean; hosts?: string[];
  folders?: { id: string; name: string; path: string }[]; devices?: PhoneDevice[];
  offer?: { qr: string; expires: number }; qr?: { size: number; path: string };
}
export interface StreamEvent {
  threadId: string;
  messageId: string;
  delta?: string;
  thinking?: string;
  done?: boolean;
  waiting?: boolean;
}
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
export interface Orbit {
  showHistoryFile(): Promise<Reply<void>>;
  quickPreferences(options: QuickOptions): Promise<Reply<{ options: QuickOptions; notice?: string }>>;
  quickInfo(): Promise<Reply<QuickInfo>>;
  quickResize(height: number): Promise<Reply<void>>;
  quickHide(): Promise<Reply<void>>;
  quickSend(text: string): Promise<Reply<Thread>>;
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
  dismissWhatsNew(): Promise<Reply<void>>;
  setTheme(theme: Theme): Promise<Reply<void>>;
  setAccent(accent: Accent): Promise<Reply<void>>;
  setReadingFont(font: ReadingFont): Promise<Reply<void>>;
  setSidebarCollapsed(collapsed: boolean): Promise<Reply<void>>;
  setSidebarWidth(width: number): Promise<Reply<void>>;
  setModel(id: string, model: string, threadId?: string): Promise<Reply<void>>;
  setZoom(zoom: Zoom): Promise<Reply<void>>;
  create(mode: 'chat' | 'plan', options?: CreateChatOptions): Promise<Reply<Thread>>;
  closeTemporary(id: string): Promise<Reply<void>>;
  updateChat(id: string, action: 'pin' | 'archive' | 'project', value: boolean | string | null): Promise<Reply<Thread>>;
  setPersonal(settings: PersonalSettings): Promise<Reply<PersonalSettings>>;
  setUseMemory(value: boolean): Promise<Reply<void>>;
  removeMemory(id: string): Promise<Reply<void>>;
  saveProject(input: { id?: string; name: string; color: ProjectColor; instructions: string }): Promise<Reply<Project>>;
  deleteProject(id: string): Promise<Reply<AppData>>;
  addProjectFile(id: string, name: string, bytes: Uint8Array, image: boolean): Promise<Reply<Project>>;
  removeProjectFile(id: string, attachmentId: string): Promise<Reply<Project>>;
  proposeChatExport(id: string, format?: 'markdown' | 'json'): Promise<Reply<{ id: string; path: string } | undefined>>;
  copyChatCode(id: string): Promise<Reply<void>>;
  previewCanvas(source: string): Promise<Reply<string>>;
  releaseCanvas(id: string): Promise<Reply<void>>;
  setCanvasWidth(width: number): Promise<Reply<void>>;
  saveArtifactEdit(threadId: string, key: string, source: string): Promise<Reply<string>>;
  selectModel(id: string): Promise<Reply<void>>;
  saveConnection(connection: Connection, key: string): Promise<Reply<Connection>>;
  models(connection: Connection, key?: string): Promise<Reply<string[]>>;
  probeLocal(kind: LocalProviderKind): Promise<Reply<string[]>>;
  testConnection(connection: Connection, key: string): Promise<Reply<string>>;
  dismissSetup(): Promise<Reply<void>>;
  send(threadId: string, text: string, options?: SendOptions): Promise<Reply<Thread>>;
  addImage(name: string, bytes: Uint8Array, threadId?: string): Promise<Reply<Attachment>>;
  addFile(name: string, bytes: Uint8Array, threadId?: string): Promise<Reply<Attachment>>;
  removeUpload(id: string): Promise<Reply<void>>;
  attachmentText(id: string): Promise<Reply<string>>;
  proposeImageSave(id: string): Promise<Reply<{ id: string; path: string } | undefined>>;
  stop(threadId: string): Promise<Reply<void>>;
  editMessage(threadId: string, messageId: string, text: string): Promise<Reply<Thread>>;
  compareMessage(threadId: string, originalId: string, model: string): Promise<Reply<{ thread: Thread; candidateId?: string }>>;
  keepComparedReply(threadId: string, originalId: string, chosenId: string): Promise<Reply<Thread>>;
  retryMessage(threadId: string, messageId: string, style?: 'shorter' | 'longer', model?: string): Promise<Reply<Thread>>;
  switchMessage(threadId: string, messageId: string, offset: -1 | 1): Promise<Reply<Thread>>;
  remember(text: string): Promise<Reply<MemoryItem>>;
  copy(text: string): Promise<Reply<void>>;
  proposeSave(text: string, format: 'code' | 'markdown'): Promise<Reply<{ id: string; path: string } | undefined>>;
  decideSave(id: string, approved: boolean): Promise<Reply<void>>;
  chooseWorkspace(id: string): Promise<Reply<Thread>>;
  compact(thread: string): Promise<Reply<Thread>>;
  commands(thread?: string): Promise<Reply<import('./composer').SlashCommand[]>>;
  files(id: string, deep?: boolean): Promise<Reply<{ path: string; kind: 'file' | 'folder' }[]>>;
  preview(id: string, path: string): Promise<Reply<string>>;
  decideTool(thread: string, id: string, approved: boolean, feedback?: string, confirmRisk?: boolean): Promise<Reply<Thread>>;
  approveReads(value: boolean): Promise<Reply<void>>;
  startAct(id: string): Promise<Reply<Thread>>;
  restore(id: string, step: string): Promise<Reply<Thread>>;
  rename(id: string, title: string): Promise<Reply<Thread>>;
  remove(id: string): Promise<Reply<void>>;
  savePrompt(prompt: Prompt): Promise<Reply<AppData>>;
  importCode(type: 'prompts' | 'persona', code: string): Promise<Reply<AppData>>;
  copyShareCode(type: 'prompts' | 'persona', name?: string): Promise<Reply<void>>;
  persona(name: string | undefined): Promise<Reply<AppData>>;
  importBackup(): Promise<Reply<{ added: number; skipped: number; data: AppData } | undefined>>;
  phoneHealth(): Promise<Reply<PhoneHealth>>;
  phoneStatus(): Promise<Reply<PhoneStatus>>;
  phoneSettings(change: { enabled?: boolean; tailnet?: boolean; port?: number }): Promise<Reply<PhoneStatus>>;
  phonePair(): Promise<Reply<PhoneStatus>>;
  phoneCancelPair(): Promise<Reply<PhoneStatus>>;
  phoneRevoke(id: string): Promise<Reply<PhoneStatus>>;
  phoneAddFolder(): Promise<Reply<PhoneStatus>>;
  phoneRemoveFolder(id: string): Promise<Reply<PhoneStatus>>;
  onPhone(listener: () => void): () => void;
  onThread(listener: (thread: Thread) => void): () => void;
  onStream(listener: (event: StreamEvent) => void): () => void;
  onCommand(listener: (event: { threadId: string; delta: string }) => void): () => void;
}
declare global { interface Window { orbit: Orbit } }

export function numberedPlan(text: string) {
  return /^\s*1[.)]\s+\S/m.test(text);
}
