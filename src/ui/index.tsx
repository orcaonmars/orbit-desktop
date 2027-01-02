import * as en from './locales/en';
import { localizedUploadReview, message as uiText, startLocale, subscribeLocale, translatedChatExportIssue, translatedIssue, translatedWatch } from './locale';
import { rich } from './text';
import { afterRelayEdit } from '../relay-edit';
import type { RelayReceipt } from '../relay';
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { isLocalProvider, currentPlan, defaultAccent, planRevision, uploadAccept, uploadSizeMB, type Attachment, type Accent, type PhoneHealth, type AppData, type Connection, type Mode, type StreamEvent, type Thread, type ToolStep } from '../shared';
import { accessOf, type Access } from '../access';
import { acceptedPlan, planGoal, readPlan } from '../plan';
import { EditOffer, GrantChips, ReadOnlyChip, useAllowed } from './grants';
import { FullAccessDialog, ModeChips } from './mode-chips';
import { Icon, Mark, RenderMessage, SettingsRow, ThoughtLine, type IconName } from './visuals';
import { chatGroupLabel, groupChats } from './groups';
import { ModelMenu } from './model-menu';
import { EmptyChat, EmptyTask, isNew, modelTitle } from './empty-chat';
import { useChatFollow } from './use-chat-follow';
import { messageEntries, motions, useMessageEntry, usePanelEntry } from './use-message-entry';
import { shouldShowJumpToLatest } from './chat-scroll';
import { clampSidebarWidth, SIDEBAR_DEFAULT } from './sidebar-width';
import { UpdateAction } from './update-action';
import { DraftCache, draftSlot } from '../draft-cache';
import { AttachmentList, DropOverlay, markDroppedFolders, SentAttachments, UploadReview, useUploads } from './uploads';
import { photoLinks } from './photo-links';
import { copyWith } from './copy-status';
import { BranchArrows, CopyChoice, CopyMessage, RetryMenu, RewindMenu } from './message-actions';
import { rewindBlocked, rewindEffects, type RewindRefusal, type RewindScope } from '../rewind';
import { siblingsOf, treeOf } from '../tree';
import type { ContinuitySettings, CreateChatOptions, Message, NoticeTarget, OwnerNotice, Project, ProjectColor, PhoneAction, Queue, QueueChange, Reply } from '../shared';
import { defaultContinuity, maxDraftUploads, maxQueued, searchConfirmation, searchInputIssue, stillClosing, type SendOptions } from '../shared';
import { SearchAnswer } from './search-answer';
import { followUps } from '../follow-up';
import { FollowUpChips, followUpText } from './follow-up-chips';
import { screenshotResult } from '../screenshot-results';
import { chatTimes } from './chat-times';
import { replyWatch } from '../continuity-status';
import { chatMarkdown } from '../chat-export';
import type { ChatMatch } from './chat-search';
import { ErrorNote, SettingLink } from './error-note';
import { cantReadImages, copyFailedMessage, friendlyError } from '../friendly-error';
import { questionWithImages } from '../unread-images';

const placeOf = (target: NoticeTarget) => 'task' in target ? target.task : target.thread;
/** A plain status line for one reply: Watching, Restarted, Needs you, Paused or Done. */
function ReplyWatch({ message, settings, retryAt, resend, provider }: { message: Partial<Message>; settings: ContinuitySettings; retryAt?: number; resend?: boolean; provider?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!retryAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  const error = message.error && friendlyError(message.error).message;
  const watch = replyWatch({ enabled: settings.autoContinue, resend, status: message.status, restarts: message.restarts,
    continuation: message.continuation, pausedAtLimit: message.pausedAtLimit,
    // Plain words for provider and network failures; messages Orbit wrote itself pass through unchanged.
    error,
    resumed: message.resumed, budgetReached: message.budgetReached, outputLimit: message.outputLimit, leftOut: message.leftOut,
    retryInSeconds: retryAt ? Math.max(1, Math.ceil((retryAt - now) / 1000)) : message.retryInSeconds, stallSeconds: settings.stallSeconds });
  if (!watch) return null;
  // Include the recovery step when the reply stops. Leave a changing retry countdown out of the live region.
  const needsAction = watch.tone === 'attention';
  return <small className={'watch-status ' + watch.tone} data-watch={watch.label} role={needsAction ? 'status' : undefined}>
    <b role={needsAction ? undefined : 'status'}>{uiText(watch.label)}</b>{' '}
    <span>{watch.detail === error ? translatedIssue(watch.detail, message.provider ?? provider) : translatedWatch(watch.detail)}</span>
  </small>;
}
import { nextRequest } from './short-count';
import { summarizedView, summaryEnd } from './summary-view';
import { ContextFull, contextNearlyFull, contextPercent, ContextRing, StepStatus } from './utility-panels';
import { WorkActivity, stepTitle } from './work-activity';
import type { Run } from './working-line';
import { isVisualLibrary } from '../visual';
import { canvasVersions, codeCanvases, latestCanvas, replyCanvas, type CanvasItem } from './canvas-content';
import { ChangePreview } from './diff';
import { useHunkReview } from './hunk-review';
import { answered, Receipt } from './receipt';
import { SummaryNotice, TodoPanel } from './agent-panels';
import { ComposerMenu, commandOptions, composerMenuId, helpText, optionId, pathOptions } from './composer-menu';
import type { VimState } from './vim';
import { activeBuiltIns, composerToken, initPrompt, longPaste, matchCommands, parseSlash, pastedName, rankPaths } from '../composer';
import { commandScope, commandsInScope, routeSlash, type CommandList } from '../command-routing';
import { phoneDot } from './phone-health';
import type { PaletteAction } from './palette';
import { ariaKeys, keysOf, onMac, shortcut, type Shortcut } from './shortcuts';
import { setTheme } from './theme-switch';
import { fontVariables, modelKey, selectedModel, type Effort } from '../preferences';
import { rememberModel } from './model-choices';
import { uploadReview } from '../upload-sharing';
import { keepDialogFocus, moveFocus, nextIndex } from './keyboard';
import { CommandRow, StepNoteLine } from './command-row';
import { useAway } from './away';
import { EditedRow, WorkDone } from './edited-row';
import { exploredText, stepRuns, type StepRun, readDetailed, saveDetailed } from './explored';
import { noteText, stepNotes, type StepNote } from './step-errors';
import { keepRestoredFocus, rememberOpener, takeRestoredFocus } from './focus-return';
import { useVoiceInput, VoiceDraft, VoiceNotice, VoiceToolbar, voiceEnabled } from './voice-input';
import './theme.css';
import './menus-and-dialogs.css';
import { ErrorBoundary } from './error-boundary';

/** A tool result inside the transcript, named for the file, search or command it came from. */
/** A reply without its Markdown marks. */
const copyPlain = async (text: string) => window.orbit.copy((await import('./plain-text')).plainText(text));

/** Loaded only for a reply that has something to report. */
const replyCost = (message: Message, connections: readonly Connection[]) => (message.usage || message.usedTokens !== undefined)
  && <Suspense fallback={null}><ReplyCost message={message} local={isLocalProvider(connections.find(item => item.name === message.provider)?.kind)}/></Suspense>;

const ChatRecap = lazy(() => import('./recap'));
const PlanCard = lazy(() => import('./plan-card'));
const DriveRow = lazy(() => import('./drive-row'));
const VisualBlock = lazy(() => import('./visual-block'));
function ToolOutput({ step, text, open, send, note }: { step?: ToolStep; text: string; open?: boolean; send?: (text: string) => void; note?: StepNote }) {
  if (step?.name === 'render_visualization' && step.params.html) return <div className="step-visual"><Suspense fallback={null}><VisualBlock
    html={String(step.params.html)} title={String(step.params.title)} libraries={String(step.params.libraries).split(' ').filter(isVisualLibrary)} send={send}/></Suspense></div>;
  if (step?.actions || step?.instructed) return <Suspense fallback={null}><DriveRow key={String(open)} actions={step.actions ?? []} output={step.output} step={step.id} open={open} instructed={step.instructed}/></Suspense>;
  if (step?.name === 'run_command') return <CommandRow key={String(open)} step={step} text={text} open={open} note={note}/>;
  const summary = <summary>{answered(step) ? <Receipt step={step!}/> : <><StepStatus state={step?.status} quiet={note?.corrected}/> {step ? stepTitle(step) : uiText(en.tool_result)}</>}</summary>;
  return noteText(note) ? <div className="tool-output"><details open={open}>{summary}<pre tabIndex={0} role="region" aria-label={uiText(en.tool_result)}>{text}</pre></details><StepNoteLine note={note}/></div>
    : <details className="tool-output" open={open}>{summary}<pre tabIndex={0} role="region" aria-label={uiText(en.tool_result)}>{text}</pre></details>;
}

function StepRunRow({ run: { kind, messages, steps }, open }: { run: StepRun; open: boolean }) {
  if (!messages.length) return null;
  if (kind === 'edited') return <EditedRow steps={steps} open={open}/>;
  return <details className="tool-output explored">
    <summary><Icon name="search" size={16}/> {exploredText(steps)}</summary>
    {messages.map((message, index) => <ToolOutput key={message.id} step={steps[index]} text={message.text}/>)}
  </details>;
}

// These are only opened after a user chooses a project or checks the update notes.
const ProjectPage = lazy(() => import('./projects').then(({ ProjectPage }) => ({ default: ProjectPage })));
const ProjectColors = lazy(() => import('./projects').then(({ ProjectColors }) => ({ default: ProjectColors })));
const WhatsNew = lazy(() => import('./whats-new').then(({ WhatsNew }) => ({ default: WhatsNew })));
const QuickPanel = lazy(() => import('./quick-panel'));
const DriveCompanion = lazy(() => import('./drive-companion'));
const ComparisonView = lazy(() => import('./comparison-view').then(({ ComparisonView }) => ({ default: ComparisonView })));
const ChangeReview = lazy(() => import('./change-review'));
const ChangesPanel = lazy(() => import('./changes-panel').then(({ ChangesPanel }) => ({ default: ChangesPanel })));
// Keep the first window small; these pages only load when they are opened.
const Library = lazy(() => import('./library').then(({ Library }) => ({ default: Library })));
const Phone = lazy(() => import('./library').then(({ Phone }) => ({ default: Phone })));
const Settings = lazy(() => import('./settings'));
const ProfileMenu = lazy(() => import('./profiles').then(({ ProfileMenu }) => ({ default: ProfileMenu })));
const ReplyCost = lazy(() => import('./chat-usage').then(({ ReplyCost }) => ({ default: ReplyCost })));
const ChatUsage = lazy(() => import('./chat-usage').then(({ ChatUsage }) => ({ default: ChatUsage })));
const PhotoBatches = lazy(() => import('./photo-batch-review'));
const ScreenshotPresets = lazy(() => import('./screenshot-review').then(({ ScreenshotPresets }) => ({ default: ScreenshotPresets })));
const ScreenshotReview = lazy(() => import('./screenshot-review').then(({ ScreenshotReview }) => ({ default: ScreenshotReview })));
const RelayDialog = lazy(() => import('./relay-review'));
const RelayNote = lazy(() => import('./relay-note').then(note => ({ default: note.RelayNote })));
const Pictures = lazy(() => import('./pictures'));
const Canvas = lazy(() => import('./canvas').then(({ Canvas }) => ({ default: Canvas })));
const FindBar = lazy(() => import('./find-bar'));
const ShortcutsSheet = lazy(() => import('./shortcuts-sheet'));
const Onboarding = lazy(() => import('./onboarding').then(({ Onboarding }) => ({ default: Onboarding })));
const WorkingLine = lazy(() => import('./working-line').then(({ WorkingLine }) => ({ default: WorkingLine })));
const QueueStrip = lazy(() => import('./queue-strip'));
const GoalRow = lazy(() => import('./goal-row'));
const RewindRefused = lazy(() => import('./rewind-refused'));
const WorkedFor = lazy(() => import('./working-line').then(({ WorkedFor }) => ({ default: WorkedFor })));
const ImageViewer = lazy(() => import('./image-viewer').then(({ ImageViewer }) => ({ default: ImageViewer })));
const Palette = lazy(() => import('./palette').then(({ Palette }) => ({ default: Palette })));
const TaskControls = lazy(() => import('./task-controls').then(({ TaskControls }) => ({ default: TaskControls })));
const Fleet = lazy(() => import('./fleet').then(({ Fleet }) => ({ default: Fleet })));
const BrowserPreviewCard = lazy(() => import('./browser-preview'));
const ApprovalCard = lazy(() => import('./approval-card'));

const route = new URLSearchParams(location.search);
const blankData: AppData = { theme: 'dark', accent: route.get('accent') as Accent ?? undefined, firstRun: false, connections: [], threads: [], prompts: [], personas: [] };
const fixture = route.get('fixture');
type Comparison = { threadId: string; originalId: string; model: string; candidateId?: string; error?: string };

function App() {
  const [data, setData] = useState(blankData);
  const [historyDismissed, setHistoryDismissed] = useState(false);
  const [whatsNew, setWhatsNew] = useState<'update' | 'settings'>();
  const [whatsNewAvailable, setWhatsNewAvailable] = useState(false);
  const [upgradedCleanly, setUpgradedCleanly] = useState(true);
  const [setup, setSetup] = useState(Boolean(fixture?.startsWith('setup-')));
  const [opening, setOpening] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [history, setHistory] = useState<{ id: string; count: number; originals?: boolean }>();
  const [searchTarget, setSearchTarget] = useState<{ threadId: string; messageId: string }>();
  const pendingSearchFocus = useRef<{ threadId: string; messageId: string }>();
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const historyAnchor = useRef<{ top: number; height: number }>();
  const [driveFocus, setDriveFocus] = useState(false);
  useEffect(() => window.orbit.onDriveSettings(() => {
    setNarrowSidebar(false);
    setView('settings');
    setDriveFocus(true);
  }), []);
  const [narrowSidebar, setNarrowSidebar] = useState(false);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>();
  const sidebarResize = useRef<{ x: number; width: number }>();
  const liveSidebarWidth = useRef<number>();
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 900px)').matches);
  const [active, setActive] = useState<string>();
  const [view, setPage] = useState<'thread' | 'settings' | 'library' | 'phone' | 'fleet'>(fixture === 'new-task' ? 'fleet' : fixture === 'keys' || fixture === 'mcp' || fixture?.startsWith('continuity') || fixture === 'settings-appearance' ? 'settings' : fixture === 'settings' || fixture === 'library' || fixture === 'phone' || fixture === 'fleet' ? fixture : fixture === 'personas' || fixture === 'backups' || fixture === 'plugins' ? 'library' : 'thread');
  const [draft, setDraft] = useState('');
  const drafts = useRef(new DraftCache());
  const activeThreadRef = useRef<string>();
  const [phoneHealth, setPhoneHealth] = useState<PhoneHealth>();
  const [modelOpen, setModelOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  const [status, showStatus] = useState('');
  const setStatus = useCallback((text: string) => showStatus(translatedIssue(text)), []);
  const [detailed, setDetailed] = useState(readDetailed);
  const toggleDetails = () => { saveDetailed(!detailed); setDetailed(!detailed); };
  const [refusal, setRefusal] = useState<{ id: string; message: Message; refused: RewindRefusal }>();
  const [pendingAction, setPending] = useState<string>();
  const [watch, setWatch] = useState<StreamEvent['watch']>();
  const [photoProgress, setPhotoProgress] = useState<StreamEvent['photoProgress']>();
  const [relayReview, setRelayReview] = useState<import('../relay').RelayReview>();
  useEffect(() => window.orbit.onRelayReview(setRelayReview), []);
  useEffect(() => {
    if (relayReview && (view !== 'thread' || relayReview.chat !== active || relayReview.chat !== stream.current.threadId)) {
      void window.orbit.relayDecision(relayReview.token, false);
      setRelayReview(undefined);
    }
  }, [active, view, relayReview]);
  useEffect(() => { if (!pendingAction) setWatch(undefined); }, [pendingAction]);
  const [waitingForModel, setWaitingForModel] = useState(false);
  const [relayed, setRelayed] = useState<RelayReceipt>();
  const [streamText, setStreamText] = useState('');
  const [streamThinking, setStreamThinking] = useState('');
  const [outgoing, setOutgoing] = useState('');
  const [saveProposal, setSaveProposal] = useState<{ id: string; path: string }>();
  const [files, setFiles] = useState<{ path: string; kind: string }[]>();
  const [preview, setPreview] = useState<{ title: string; text: string; rich?: boolean }>();
  const [attachments, setAttachments] = useState<string[]>([]);
  const [outgoingFiles, setOutgoingFiles] = useState<Attachment[]>([]);
  const [viewImage, setViewImage] = useState<Attachment>();
  const [dropping, setDropping] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [picture, setPicture] = useState<import('./pictures').PictureDraft>();
  const uploadDraft = useUploads();
  const [uploadConfirmation, confirmUpload] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [riskConfirm, setRiskConfirm] = useState<{ threadId: string; stepId: string }>();
  const [diffOpen, setDiffOpen] = useState<false | 'approval' | 'work'>(false);
  const [taskDialog, setTaskDialog] = useState<'rename'>();
  const [titleDraft, setTitleDraft] = useState('');
  const [managedId, setManagedId] = useState<string>();
  const [editingMessage, setEditingMessage] = useState<{ id: string; text: string }>();
  const [branchPreview, setBranchPreview] = useState<{ threadId: string; index: number }>();
  const [comparison, setComparison] = useState<Comparison>();
  const [comparing, setComparing] = useState<string>();
  const [keeping, setKeeping] = useState(false);
  const [reading, setReading] = useState<string>();
  const readRequest = useRef(0);
  const [memoryDraft, setMemoryDraft] = useState<string>();
  const [openProjectId, setOpenProjectId] = useState<string>();
  const [projectDialog, setProjectDialog] = useState<'new' | 'delete'>();
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectColor, setNewProjectColor] = useState<ProjectColor>('stone');
  const [moveChat, setMoveChat] = useState<string>();
  const [chatMenu, setChatMenu] = useState<HTMLDetailsElement>();
  const [chatMenuId, setChatMenuId] = useState<string>();
  const [toast, setToast] = useState<{ text: string; action?: () => void; ms?: number }>();
  const leaving = useRef<{ thread: Thread; timer: ReturnType<typeof setTimeout> }>();
  const [finding, setFinding] = useState(0);
  const [canvas, setCanvas] = useState<CanvasItem>();
  const canvasDrafts = useRef(new Map<string, string>()); // session-only until Save; never persisted by autosave
  const [canvasWidth, setCanvasWidth] = useState<number>();
  const canvasResize = useRef<number>();
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 1099px)').matches);
  const [commandOutput, setCommandOutput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [unseenCommand, setUnseenCommand] = useState('');
  const allowed = useAllowed();
  const [fullAccess, setFullAccess] = useState<ReadonlySet<string>>(new Set());
  const [confirmFull, setConfirmFull] = useState<string>();
  const [promptMenu, setPromptMenu] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState<string>();
  const [commandList, setCommandList] = useState<CommandList>();
  const slashRequest = useRef(0);
  const [skillProblem, setSkillProblem] = useState<{ message: string; detail?: string }>();
  const [mentionFiles, setMentionFiles] = useState<typeof files | null>();
  const [paletteOpen, setPaletteOpen] = useState<boolean | { resume: string }>(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  /** A waiting message that goes out at once, also after a reply that was stopped. */
  /** The task a paired phone set to work, and how. */
  const [phoneRun, setPhoneRun] = useState<{ id: string; action: PhoneAction }>();
  const [sendNow, setSendNow] = useState<{ id: string; value: string }>();
  const queueRetries = useRef(0);
  const starting = useRef(false);
  // Held from the first press until the new chat is on screen as pending, or could not be created.
  useLayoutEffect(() => { if (pendingAction) starting.current = false; }, [pendingAction]);
  const [vim, setVim] = useState<VimState>({ mode: 'insert' });
  const vimKey = useRef<typeof import('./vim').vimKey>();
  useEffect(() => { if (data.vimKeys) void import('./vim').then(loaded => { vimKey.current = loaded.vimKey; }); }, [data.vimKeys]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const compose = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const stream = useRef<{ frame: number; text: string; thinking: string; threadId: string } & Run>({ frame: 0, text: '', thinking: '', threadId: '' });
  // This field is never handed to the draft store. Keep it in memory across a failed opening and retry.
  const privateText = useRef(''), privateOpening = useRef<object>();
  const [openingPrivate, setOpeningPrivate] = useState(false);
  const lineNeeded = useRef(false), queueNeeded = useRef(false);
  const thread = data.threads.find(item => item.id === active);
  useLayoutEffect(() => {
    activeThreadRef.current = active;
    if (opening || loadError || (active && !thread) || thread?.temporary) return;
    drafts.current.save(draftSlot(active, openProjectId), draft);
  }, [opening, loadError, active, openProjectId, thread?.id, thread?.temporary, draft]);
  const recovering = thread?.mode === 'chat' && thread.messages.at(-1)?.status === 'streaming';
  const pending = pendingAction ?? (recovering ? active : undefined);
  const connection = data.connections.find(item => item.id === (thread?.model ? thread.connectionId : data.activeConnection));
  const destination = connection && thread ? selectedModel(thread, { ...connection, model: thread.model ?? connection.model }) : connection;
  const reviewFiles = localizedUploadReview(uploadDraft.rows.some(row => row.error)
    ? { note: uiText(en.upload_cannot_prepare), confirmation: undefined }
    : uploadReview(uploadDraft.files, destination), uploadDraft.files.length, destination);
  const needsConsent = reviewFiles && (!reviewFiles.confirmation || reviewFiles.confirmation !== uploadConfirmation);
  useEffect(() => { confirmUpload(undefined); }, [reviewFiles?.confirmation]);
  const managed = data.threads.find(item => item.id === managedId);
  const project = data.projects?.find(item => item.id === (thread ? thread.projectId : openProjectId));
  const activeTree = thread ? treeOf(thread) : undefined;
  const openComparison = comparison && comparison.threadId === thread?.id && view === 'thread' ? comparison : undefined;
  const candidate = openComparison?.candidateId ? activeTree?.nodes[openComparison.candidateId] : undefined;

  useEffect(() => {
    setComparison(current => current?.threadId === active && view === 'thread' ? current : undefined);
  }, [active, view]);
  // A local server loads a model with its own size, often far below what the model could take, and drops the rest without a word.
  const localKind = view === 'thread' && isLocalProvider(connection?.kind), usedModel = thread?.mode === 'plan' && thread.options?.plan || thread?.model || connection?.model;
  const [loadedModel, setLoadedModel] = useState<{ key: string; size?: number }>(), loadedKey = connection?.id + '\n' + usedModel;
  useEffect(() => {
    if (!localKind || pending || !connection || !usedModel) return;
    let current = true;
    void window.orbit.localContext(connection.id, usedModel).then(result => { if (current) setLoadedModel({ key: loadedKey, size: result.ok ? result.value : undefined }); }).catch(() => undefined);
    return () => { current = false; };
  }, [localKind, loadedKey, pending]);
  const loadedContext = localKind && loadedModel?.key === loadedKey ? loadedModel.size : undefined;
  const contextLimit = loadedContext && connection?.contextTokens ? Math.min(loadedContext, connection.contextTokens) : loadedContext ?? connection?.contextTokens;
  const cutOff = Boolean(loadedContext && thread?.messages.length && nextRequest(thread.usedTokens, thread.messages, draft) > loadedContext);
  const visibleMessages = branchPreview && branchPreview.threadId === thread?.id
    ? thread.messages.slice(0, branchPreview.index) : thread?.messages ?? [];
  const historyCount = history?.id === active ? history?.count ?? 60 : 60;
  const summarizedTo = summaryEnd(visibleMessages, thread?.summary), originals = Boolean(history?.id === active && history?.originals);
  const shownMessages = useMemo(() => summarizedView(visibleMessages, thread?.summary, originals), [visibleMessages, thread?.summary, originals]);
  const historyStart = thread?.mode === 'chat' ? Math.max(0, shownMessages.length - historyCount) : 0;
  const paintedMessages = historyStart ? shownMessages.slice(historyStart) : shownMessages;
  // A step without a call id, such as a command the owner typed, is found by the words of its result.
  const stepsByCall = useMemo(() => new Map<string | undefined, ToolStep>((thread?.steps ?? []).flatMap(step => step.callId ? [[step.callId, step] as const] : step.output ? [['Orbit tool result (' + step.name + '):\n' + step.output, step] as const] : [])), [thread?.steps]);
  const runs = useMemo(() => stepRuns(paintedMessages, id => stepsByCall.get(id)), [paintedMessages, stepsByCall]);
  const notes = useMemo(() => stepNotes(visibleMessages, id => stepsByCall.get(id)), [visibleMessages, stepsByCall]);
  const lastTool = [...visibleMessages].reverse().find(message => message.role === 'tool' || message.role === 'user')?.id;
  const stuckAt = lastTool && !notes.get(lastTool)?.corrected && notes.get(lastTool)?.times! > 2 ? lastTool : undefined;
  const lastReply = [...visibleMessages].reverse().find(message => message.role === 'assistant')?.id;
  // Search can reveal older message pages asynchronously. Retain the target until
  // React has actually rendered it instead of guessing that two animation frames suffice.
  useEffect(() => {
    if (!searchTarget || searchTarget.threadId !== active || view !== 'thread') return;
    let frame = 0;
    let attempts = 0;
    const locate = () => {
      const target = log.current?.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(searchTarget.messageId) + '"]');
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
        setSearchTarget(undefined);
        return;
      }
      if (++attempts < 45) frame = requestAnimationFrame(locate);
    };
    frame = requestAnimationFrame(locate);
    return () => cancelAnimationFrame(frame);
  }, [searchTarget, active, view, historyStart, paintedMessages.length]);
  useEffect(() => { setShowJumpToLatest(false); }, [active, view]);
  const sidebarHidden = narrow ? !narrowSidebar : Boolean(data.sidebarCollapsed || (canvas && compact));
  const sidebarModal = narrow && narrowSidebar;
  useLayoutEffect(() => {
    const main = document.getElementById('orbit-main');
    if (!sidebarModal || !main) return;
    main.inert = true;
    document.querySelector<HTMLElement>('.sidebar button')?.focus();
    return () => { main.inert = false; };
  }, [sidebarModal]);
  const wasSidebarModal = useRef(false);
  useLayoutEffect(() => {
    if (wasSidebarModal.current && !sidebarModal && document.activeElement === document.body) {
      (sidebarToggle.current ?? document.querySelector<HTMLElement>('.sidebar button'))?.focus();
    }
    wasSidebarModal.current = sidebarModal;
  }, [sidebarModal]);
  useLayoutEffect(() => {
    setNarrowSidebar(false);
  }, [active, projectDialog, taskDialog, paletteOpen, shortcutsOpen]);
  useLayoutEffect(() => {
    if (!chatMenu) return;
    const menu = chatMenu.querySelector<HTMLElement>('.flyout');
    const anchor = chatMenu.querySelector('summary');
    if (sidebarHidden || !menu || !anchor || !chatMenu.isConnected) {
      setChatMenu(undefined);
      return;
    }
    // The menu is fixed to escape the scrolling history. Refit it when the project list expands.
    const fit = () => {
      const bottom = innerHeight - menu.offsetHeight - 12;
      menu.style.top = Math.max(12, Math.min(bottom, anchor.getBoundingClientRect().bottom)) + 'px';
    };
    const dismiss = (event: Event) => {
      if (!chatMenu.contains(event.target as Node)) chatMenu.open = false;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(menu);
    fit();
    window.addEventListener('resize', fit);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [chatMenu, sidebarHidden]);
  const saveReplyCode = useCallback((text: string) => void saveCode(text), []);
  const makeDocument = useCallback((...values: Parameters<typeof saveDocument>) => void saveDocument(...values), []);
  const sendFix = useRef<(text: string) => void>();
  sendFix.current = text => void submit(text, false, undefined, true);
  const fixDrawing = useCallback((text: string) => sendFix.current?.(text), []);
  const showReplyCanvas = useCallback((item: CanvasItem) => openCanvas(item), []);
  const { sentEntry, replyEntry, beginMessageEntry } = useMessageEntry(log, {
    thread: view === 'thread' ? active : undefined, pending: pendingAction,
    sending: Boolean(outgoing || outgoingFiles.length), streaming: Boolean(streamText),
    ...messageEntries(visibleMessages),
  });
  const sidebarEntry = usePanelEntry();
  const previewEntry = usePanelEntry();
  const reviewEntry = usePanelEntry();
  const { following, jumpToEnd } = useChatFollow(log, active, view, visibleMessages.length > 0 || pending === active && !!pending);
  function jumpToLatest() {
    const element = log.current;
    if (!element) return;
    // Older history may still be loading from the scroll that showed this button. Drop its
    // anchor so the new rows don't pull the reader back to where they were.
    historyAnchor.current = undefined;
    jumpToEnd();
    setShowJumpToLatest(false);
    // The button goes away once used, so hand focus to the newest message instead of the page body.
    [...element.querySelectorAll<HTMLElement>('[data-message-id]')].at(-1)?.focus({ preventScroll: true });
  }
  function showOlder() {
    const element = log.current;
    // While heading for the newest message (Jump to latest), the first frames still sit near the top: don't load more then.
    if (!active || !element || !historyStart || historyAnchor.current || following.current) return;
    following.current = false;
    historyAnchor.current = { top: element.scrollTop, height: element.scrollHeight };
    setHistory({ id: active, count: historyCount + 60, originals });
  }
  useLayoutEffect(() => {
    if (historyAnchor.current && log.current) {
      const { top, height } = historyAnchor.current;
      log.current.scrollTop = top + Math.max(0, log.current.scrollHeight - height);
    }
    historyAnchor.current = undefined;
  }, [historyStart, active]);
  useEffect(() => {
    const width = matchMedia('(max-width: 900px)');
    const changed = () => { setNarrow(width.matches); setNarrowSidebar(false); };
    width.addEventListener('change', changed);
    changed();
    return () => width.removeEventListener('change', changed);
  }, []);
  const photosByAnswer = useMemo(() => thread?.mode === 'chat' ? photoLinks(thread.id, thread.messages) : undefined,
    [thread?.id, thread?.mode, thread?.messages]);
  const canvasMessages = useMemo(() => thread?.messages.filter(message => !message.search && !(message.inherited && message.displayOnly)) ?? [], [thread?.messages]);
  const currentCanvas = useMemo(() => latestCanvas(canvasMessages), [canvasMessages]);
  const versions = useMemo(() => canvas ? canvasVersions(canvasMessages, canvas) : [], [canvas, canvasMessages]);
  const canvasIndex = canvas ? Math.max(0, versions.findIndex(item => item.source === canvas.source)) : 0;
  useEffect(() => {
    const width = matchMedia('(max-width: 1099px)');
    const changed = () => setCompact(width.matches);
    width.addEventListener('change', changed);
    changed();
    return () => width.removeEventListener('change', changed);
  }, []);
  useEffect(() => { if (view !== 'thread') setCanvas(undefined); }, [view]);
  const visiblePending = Boolean(pendingAction && pendingAction === active);
  useEffect(() => { if (visiblePending) setRefusal(undefined); }, [visiblePending]);
  lineNeeded.current ||= visiblePending;
  const mode = thread?.mode ?? 'chat';
  const photoDraft = !visiblePending && mode === 'chat' && uploadDraft.rows.length > 0
    && uploadDraft.rows.every(row => row.file?.kind === 'image' && !row.error);
  const applyPreset = (text: string) => { setDraft(text); compose.current?.focus(); };
  const approval = thread?.steps?.find(step => step.status === 'pending');
  const lastAsked = visibleMessages.filter(message => message.role === 'user').at(-1)?.id;
  const cameBack = useAway(view === 'thread' ? active : undefined, visiblePending && lastAsked ? { asked: lastAsked, steps: thread?.steps?.length ?? 0 } : undefined);
  // The message box stays open while a reply is on its way or a step waits for approval. What is sent then waits its turn.
  const phoneHere = phoneRun && phoneRun.id === thread?.id ? phoneRun.action : undefined;
  const busyHere = Boolean(thread && (visiblePending || approval || phoneHere));
  queueNeeded.current ||= busyHere || Boolean(thread?.queued);
  const review = useHunkReview(approval);
  const previewChanges = review?.preview ?? approval?.changes;
  const [cardShown, setCardShown] = useState<string>();
  const planText = visiblePending || !thread ? undefined : currentPlan(thread), planReady = planText !== undefined;
  const planId = planReady ? planRevision(thread!) : undefined;
  // A plan written in one reply shows its steps in the card only, so nobody reads them twice. The reply keeps the rest.
  const planAround = useMemo(() => planReady && thread!.messages.find(message => message.id === planId)?.text === planText ? readPlan(planText) : undefined, [planId, planText]);
  useLayoutEffect(() => {
    if (!approval && !planReady || visiblePending || view !== 'thread' || opening || searchTarget || showJumpToLatest) return;
    const review = log.current?.querySelector<HTMLElement>('[data-review-decision]')?.closest('.approval');
    // Reveal the proposal without focusing or activating any decision. Long reviews start at the top.
    if (review && log.current) review.scrollIntoView({
      block: review.clientHeight > log.current.clientHeight ? 'start' : 'nearest', behavior: 'instant',
    });
  }, [active, approval?.id, planId, visiblePending, view, opening, cardShown]);
  const voice = useVoiceInput(!opening && !openingPrivate && !setup && !loadError && view === 'thread', active ?? '', draft,
    text => { if (!privateOpening.current) setDraft(text); },
    () => requestAnimationFrame(() => {
      const input = compose.current;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }));
  const inTask = Boolean(thread && thread.mode !== 'chat' && thread.workspace);
  const rawToken = voice.recording || editingMessage ? undefined : composerToken(draft, Math.min(cursor, draft.length));
  const token = rawToken && (rawToken.kind === 'command' || inTask) && menuClosed !== rawToken.kind + ':' + rawToken.start + ':' + draft.slice(0, rawToken.start) ? rawToken : undefined;
  const scope = commandScope(thread, project?.id);
  const commandPreview = commandsInScope(commandList, scope);
  const slashCommands = commandPreview ?? [];
  // Discard a late lookup if the draft or its destination has changed, even after switching back.
  useLayoutEffect(() => { slashRequest.current++; },
    [scope, draft, view, pending, approval, keeping, voice.recording, attachments, uploadDraft.rows,
      uploadConfirmation, connection, destination?.model]);
  const menuCommands = token?.kind === 'command' ? matchCommands(token.query, [...activeBuiltIns(slashCommands), ...slashCommands], inTask) : [];
  const menuPaths = token?.kind === 'mention' && mentionFiles ? rankPaths(token.query, mentionFiles) : [];
  const menuOptions = token?.kind === 'command' ? commandOptions(menuCommands) : pathOptions(menuPaths);
  const menuSelected = Math.min(menuIndex, Math.max(0, menuOptions.length - 1));
  useEffect(() => {
    if (token?.kind !== 'command') return;
    let live = true;
    void window.orbit.commands(thread?.id).then(result => {
      if (live && result.ok) setCommandList({ scope, commands: result.value });
    }, () => undefined);
    void window.orbit.skillProblem().then(result => { if (live) setSkillProblem(result.ok ? result.value : undefined); }, () => undefined);
    return () => { live = false; };
  }, [token?.kind, thread?.id, scope]);
  // Clear old paths before painting a different task. A failed read is distinct from an empty folder.
  useLayoutEffect(() => {
    setMentionFiles(undefined);
    const id = thread?.id;
    if (token?.kind !== 'mention' || !id) return;
    let live = true;
    const finish = (items: typeof files | null) => { if (live) setMentionFiles(items); };
    void window.orbit.files(id, true).then(result => finish(result.ok ? result.value : null), () => finish(null));
    return () => { live = false; };
  }, [token?.kind, thread?.id]);
  useEffect(() => { setMenuIndex(0); }, [token?.kind, token?.query]);
  function closeWhatsNew() {
    if (whatsNew === 'update') void window.orbit.dismissWhatsNew();
    setWhatsNew(undefined);
    setView('thread');
    focusComposer();
  }
  const panelOpen = Boolean(files || preview || diffOpen);
  // The question at start is a native dialog, so its answer reaches Settings from the main process.
  useEffect(() => window.orbit.onSettingsAgent(settings => setData(previous => ({ ...previous, ...settings }))), []);
  useEffect(() => window.orbit.onCheckUpdates(value => setData(previous => ({ ...previous, checkUpdates: value }))), []);

  useEffect(() => {
    let alive = true;
    void window.orbit.initial().then(result => {
      if (!alive) return;
      setOpening(false);
      if (!result.ok) { setLoadError(result.error); return; }
      const { chatDrafts, ...profile } = result.value;
      setData(profile);
      drafts.current = new DraftCache((slot, text) => {
        void window.orbit.chatDraft(slot, text).catch(() => undefined);
      }, chatDrafts);
      const resumed = result.value.threads.find(item => item.resume) ?? result.value.threads.find(item => item.queued?.length);
      if (resumed) setActive(resumed.id);
      setDraft(drafts.current.read(draftSlot(resumed?.id)));
      setWhatsNewAvailable(result.value.whatsNew.available);
      setUpgradedCleanly(!result.value.historyNotice);
      if (result.value.whatsNew.show) setWhatsNew('update');
      setSetup((result.value.firstRun && !result.value.historyNotice && !result.value.whatsNew.show) || Boolean(fixture?.startsWith('setup-')));
      if (fixture === 'chat' || fixture === 'chat-zoom150') setActive('fixture-chat');
      // Long-chat QA selects its exact synthetic thread; sidebar virtualization and
      // navigation timing must not prevent an unrelated scroll behavior test.
      if (fixture === 'long-chat') setActive('benchmark');
      if (fixture === 'attachments') setActive('fixture-attachments');
      if (fixture === 'compare') setActive('fixture-compare');
      if (fixture?.startsWith('canvas-')) setActive('fixture-canvas');
      if (fixture === 'temporary') setActive('fixture-temp');
      if (fixture === 'project') setOpenProjectId('field-study');
      if (['external', 'delegate', 'checkpoint', 'plan', 'controls'].includes(fixture ?? '')) setActive('fixture-review');
      if (fixture === 'plan-act') setActive('fixture-act');
      if (fixture === 'agent-task') setActive('fixture-agent');
      if (fixture === 'composer-menu') setActive('fixture-act');
      if (fixture === 'task-empty') setActive('fixture-empty');
      if (fixture === 'chat-usage') setActive('fixture-spend');
      if (fixture === 'file-preview') setActive('fixture-plan');
      if (fixture === 'act' || fixture === 'diff' || fixture === 'a11y-review') setActive('fixture-act');
      if (fixture === 'diff') setDiffOpen('approval');
      if (fixture === 'command' || fixture === 'blocked-command') setActive('fixture-' + fixture);
      if (fixture === 'file-preview') setPreview({ title: 'docs/onboarding.md', text: '1: # Onboarding\n2: \n3: Choose a model source.\n4: Connect and test.\n5: Start a chat.' });
    }).catch(() => {
      if (alive) { setOpening(false); setLoadError(uiText(en.l10n_orbit_could_not_open_its_local_data)); }
    });
    return () => { alive = false; };
  }, [loadAttempt]);
  useEffect(() => {
    const quickChat = window.orbit.onQuickChat((chat, open) => {
      record(chat, true);
      if (open) changeThread(chat.id);
    });
    const unsubscribe = window.orbit.onStream((event: StreamEvent) => {
      if (stream.current.threadId !== event.threadId) return;
      if (event.watch) { stream.current.watch = event.watch; setWatch(event.watch); }
      if (event.waiting === undefined) stream.current.heard = Date.now();
      if (event.photoProgress || event.done) setPhotoProgress(event.photoProgress);
      if (event.relay || event.done) setRelayed(event.relay);
      if (event.waiting !== undefined || event.done) setWaitingForModel(event.waiting === true);
      if (event.task) { const changed = event.task; setData(previous => ({ ...previous, threads: previous.threads.map(item => item.id === event.threadId ? { ...item, ...changed } : item) })); return; }
      if (event.delivered) {
        // A waiting message is part of the chat now, so what came before it is no longer on its way.
        stream.current.text = ''; stream.current.thinking = '';
        setOutgoing(''); setOutgoingFiles([]); setStreamText(''); setStreamThinking(''); setSendNow(undefined);
        return;
      }
      if (event.step) stream.current.step = event.step;
      if (event.delta) stream.current.wrote = Date.now();
      stream.current.text += event.delta ?? '';
      stream.current.thinking += event.thinking ?? '';
      if (!stream.current.frame) stream.current.frame = requestAnimationFrame(() => {
        stream.current.frame = 0;
        setStreamText(stream.current.text);
        setStreamThinking(stream.current.thinking);
      });
    });
    const unsubscribeCommand = window.orbit.onCommand(event => {
      if (stream.current.threadId !== event.threadId) return;
      if (event.command === undefined) setCommandOutput(output => output + event.delta);
      else { setUnseenCommand(event.command); setRunningCommand(Boolean(event.command)); setCommandOutput(''); }
    });
    // Work a paired phone starts or approves shows up here as well.
    const phoneThread = window.orbit.onThread(chat => record(chat));
    const phoneAction = window.orbit.onPhoneAction((id, action) => setPhoneRun(now => action ? { id, action } : now?.id === id ? undefined : now));
    const phoneState = () => void window.orbit.phoneStatus().then(result => { if (result.ok) setPhoneHealth(phoneDot(result.value)); });
    phoneState();
    const phoneChange = window.orbit.onPhone(phoneState);
    return () => { quickChat(); unsubscribe(); unsubscribeCommand(); phoneThread(); phoneAction(); phoneChange(); if (stream.current.frame) cancelAnimationFrame(stream.current.frame); };
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    setTheme(data.theme);
    root.dataset.accent = data.accent ?? defaultAccent;
    root.dataset.readingFont = data.readingFont ?? 'sans';
    root.dataset.motion = data.reduceMotion ? 'reduced' : '';
    for (const [name, value] of Object.entries(fontVariables(data.fonts))) {
      if (value) root.style.setProperty(name, value); else root.style.removeProperty(name);
    }
  }, [data.theme, data.accent, data.readingFont, data.reduceMotion, data.fonts]);

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(undefined), toast.ms ?? 3000);
    return () => clearTimeout(timeout);
  }, [toast]);
  const [called, setCalled] = useState<OwnerNotice>();
  const [fleetTask, setFleetTask] = useState<{ id: string }>();
  useEffect(() => {
    if (!called) return;
    const timeout = setTimeout(() => setCalled(undefined), 30_000);
    return () => clearTimeout(timeout);
  }, [called]);
  // Orbit only calls about chats and tasks that are not on screen.
  useEffect(() => { void window.orbit.viewing(view === 'fleet' ? 'fleet' : view === 'thread' && active || '').catch(() => {}); }, [view, active]);
  useEffect(() => window.orbit.onNotice((target, notice) => setCalled(now => notice ?? (now && placeOf(now.target) === placeOf(target) ? undefined : now))), []);
  const openNotice = useRef<(target: NoticeTarget) => void>(() => {});
  openNotice.current = target => {
    setCalled(undefined);
    if ('task' in target) { setFleetTask({ id: target.task }); show('fleet'); }
    else if (data.threads.some(item => item.id === target.thread)) openChat(target.thread);
  };
  useEffect(() => window.orbit.onOpenNotice(target => openNotice.current(target)), []);
  const activeTemporary = data.threads.find(item => item.temporary);
  useEffect(() => {
    if (!activeTemporary || (view === 'thread' && activeTemporary.id === active)) return;
    const id = activeTemporary.id;
    void window.orbit.closeTemporary(id);
    uploadDraft.clear(true);
    setData(previous => ({ ...previous, threads: previous.threads.filter(item => item.id !== id) }));
    if (active === id) {
      drafts.current.discard(draftSlot(id));
      activeThreadRef.current = undefined;
      setDraft(drafts.current.read(draftSlot()));
      setActive(undefined);
    }
  }, [activeTemporary, active, view]);

  /** Plan and Act share a task. Chat is a conversation of its own, so going to or from it needs a new one, and says so. */
  async function changeMode(next: Mode) {
    if (next === mode || pending) return;
    if (thread && mode !== 'chat' && next !== 'chat') {
      const result = await window.orbit.setMode(thread.id, next);
      if (result.ok) { record(result.value); setStatus(''); } else setStatus(result.error);
      return;
    }
    const used = Boolean(thread?.messages.length), text = draft;
    const created = await newThread(next === 'chat' ? 'chat' : 'plan', !used);
    if (!created) return;
    if (used) setToast({ text: uiText(en.mode_new_chat, uiText(next === 'chat' ? en.chat : en.plan)) });
    else if (text) setDraft(text);
  }
  async function changeAccess(id: string, level: Access) {
    const result = await window.orbit.setAccess(id, level);
    if (!result.ok) { setStatus(result.error); return; }
    // A run may be under way, so only the settings are taken over.
    setData(previous => ({ ...previous, threads: previous.threads.map(item => item.id === id ? { ...item, options: result.value.options } : item) }));
    setFullAccess(current => { const next = new Set(current); if (level === 'full') next.add(id); else next.delete(id); return next; });
  }
  function switchDraft(nextThreadId?: string, nextProjectId?: string, discardCurrent = false) {
    const current = draftSlot(active, openProjectId);
    if (discardCurrent || thread?.temporary) drafts.current.discard(current);
    activeThreadRef.current = nextThreadId;
    privateOpening.current = undefined; privateText.current = ''; setOpeningPrivate(false);
    setDraft(drafts.current.read(draftSlot(nextThreadId, nextProjectId)));
  }
  function record(next: Thread, insert = false) {
    setData(previous => {
      if (next.temporary && !insert && !previous.threads.some(item => item.id === next.id)) return previous;
      return { ...previous, threads: [next, ...previous.threads.filter(item => item.id !== next.id
        && !(insert && next.temporary && item.temporary))] };
    });
  }
  async function newThread(type: 'chat' | 'plan', keepUploads = false, options?: CreateChatOptions) {
    const opening = options?.temporary ? privateOpening.current : undefined;
    const result = await window.orbit.create(type, options);
    if (opening && opening !== privateOpening.current) {
      // A late opening never takes the owner back from the place they chose.
      if (result.ok && result.value.temporary) await window.orbit.closeTemporary(result.value.id);
      return;
    }
    if (!result.ok) { setStatus(result.error); return; }
    if (opening && !result.value.temporary) { setStatus(uiText(en.l10n_the_chat_did_not_update_try_again)); return; }
    const privateDraft = opening ? privateText.current : undefined;
    record(result.value, true);
    switchDraft(result.value.id, result.value.projectId, keepUploads);
    if (privateDraft !== undefined) setDraft(privateDraft);
    setOpenProjectId(result.value.projectId);
    setActive(result.value.id);
    setView('thread');
    setAttachments([]);
    if (!keepUploads) uploadDraft.clear(true);
    setFiles(undefined);
    setPreview(undefined);
    setDiffOpen(false); setCanvas(undefined);
    setStatus('');
    requestAnimationFrame(() => compose.current?.focus());
    return result.value;
  }
  /** Older messages become a summary, here or at the start of a new chat. */
  async function summarizeOlder(apart = false) {
    if (!thread || pending) return;
    const target = thread.id;
    setOutgoing(''); setOutgoingFiles([]); setStreamText(''); setPending(target);
    setStatus(uiText(en.review_copy_0));
    const result = await window.orbit.compact(target, apart);
    setPending(undefined);
    if (result.ok && apart) { record(result.value, true); changeThread(result.value.id); focusComposer(); }
    else if (result.ok) { record(result.value); setStatus(''); }
    else setStatus(result.error);
  }
  useEffect(() => {
    if (pending || phoneRun?.id === thread?.id || !thread || approval || view !== 'thread' || keeping || voice.recording || uploadDraft.reading) return;
    const next = thread.queued?.[0];
    const last = thread.messages.at(-1);
    if (!next || !connection) return;
    const now = sendNow?.id === thread.id && sendNow.value === next;
    if (thread.queueHeld || !now && (last?.status !== 'done' || last.role !== 'assistant')) return;
    if (now) setSendNow(undefined);
    keepQueue(thread.id, { queued: thread.queued!.slice(1), queuedByPhone: thread.queuedByPhone?.filter(item => item !== next) });
    void submit(next, now ? 'now' : true);
  }, [pending, thread, connection, approval, sendNow, phoneRun, view, keeping, voice.recording, uploadDraft.reading]);

  function keepQueue(id: string, queue: Queue) {
    setData(previous => ({ ...previous, threads: previous.threads.map(item => item.id === id ? { ...item, queued: queue.queued, queueHeld: queue.queueHeld, queuedByPhone: queue.queuedByPhone } : item) }));
  }
  /** Orbit keeps the queue with the chat; the window shows what it says waits there. */
  async function changeQueue(id: string, change: QueueChange, value: string) {
    const result = await window.orbit.changeQueue(id, change, value).catch(() => undefined);
    if (!result?.ok) { if (result && activeThreadRef.current === id) setStatus(result.error); return false; }
    keepQueue(id, result.value);
    // Otherwise a step took it a moment ago: it is in the chat already, so there is nothing left to send.
    if (change.endsWith('now') && result.value.queued?.[0] === value) setSendNow({ id, value });
    return true;
  }
  /** What is typed during a reply waits its turn, or goes out at once and stops the reply. */
  function queueDraft(now: boolean) {
    const value = draft.trim();
    if (!thread || privateOpening.current) return;
    if (!value) { if (now && !approval && thread.queued) void changeQueue(thread.id, 'now', thread.queued[0]!); return; }
    if (/^[!/]/.test(value)) { setStatus(uiText(en.review_copy_5)); return; }
    if (destination?.webSearch) { setStatus(uiText(en.review_copy_6)); return; }
    if (attachments.length || uploadDraft.files.length) { setStatus(uiText(en.review_copy_7)); return; }
    if ((thread.queued?.length ?? 0) >= maxQueued) { setStatus(uiText(en.review_copy_8, maxQueued)); return; }
    setStatus('');
    setDraft('');
    void changeQueue(thread.id, now && !approval ? 'add-now' : 'add', value).then(kept => { if (!kept) returnText(thread, value, false); });
  }
  function takeBack(value: string) {
    if (thread) returnText(thread, value, true);
    focusComposer();
  }

  /** Put a text that was not sent back in its chat's message box. A queued one also leaves the saved queue, so reopening never sends it. */
  function returnText(target: Thread, value: string, queued: boolean) {
    const slot = draftSlot(target.id, target.projectId);
    const open = activeThreadRef.current === target.id;
    const text = [value, drafts.current.read(slot)].filter(Boolean).join('\n').slice(0, 64000);
    if (queued) void window.orbit.returnQueued(target.id, value, text).then(result => { if (result.ok) keepQueue(target.id, result.value); }).catch(() => undefined);
    if (open) setDraft(current => [value, current].filter(Boolean).join('\n'));
    else if (!target.temporary) drafts.current.save(slot, text);
  }

  async function submit(supplied?: string, queued: boolean | 'now' = false, photoReview?: SendOptions['photoReview'], keepDraft = false) {
    if (privateOpening.current) return;
    const text = supplied ?? draft;
    let value = text.trim();
    const uploads = queued || keepDraft ? [] : uploadDraft.files;
    if ((!value && !uploads.length) || pending || approval || uploadDraft.reading || keeping || voice.recording) return;
    if (photoReview && (queued || mode !== 'chat' || !value || /^[!/]/.test(value) || destination?.webSearch)) return;
    if (!queued && !photoReview && needsConsent) { setStatus(uiText(en.review_copy_2)); return; }
    if (destination?.webSearch) {
      const issue = searchInputIssue(value, supplied === undefined && !queued);
      if (issue) { setStatus(issue); return; }
    }
    if (!queued && value.startsWith('!')) {
      if (!thread || thread.mode !== 'act') { setStatus(uiText(en.review_copy_3)); return; }
      const result = await window.orbit.command(thread.id, value.slice(1));
      if (result.ok) { record(result.value); setDraft(''); } else setStatus(result.error);
      return;
    }
    const slash = !queued && parseSlash(value);
    if (slash) {
      const request = ++slashRequest.current;
      const route = await routeSlash(slash, commandPreview, () => window.orbit.commands(thread?.id));
      if (request !== slashRequest.current || activeThreadRef.current !== active) return;
      if (route.commands) setCommandList({ scope, commands: route.commands });
      if (route.kind === 'stop') { setStatus(route.reason); return; }
      if (route.kind === 'built-in') {
        if (text === draft) setDraft('');
        await runCommand(slash.name, slash.args);
        return;
      }
      value = route.expanded ?? value;
    }
    setComparison(undefined);
    if (!connection) { setStatus(uiText(en.review_copy_4)); setView('settings'); return; }
    // A second press while the new chat is being saved would open another chat and send the message there too.
    if (!thread && starting.current) return;
    if (!thread) starting.current = true;
    const target = thread ?? await newThread('chat', true, { projectId: project?.id }).catch(error => { starting.current = false; throw error; });
    if (!target) { starting.current = false; return; }
    stream.current.threadId = target.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    if (!queued && !keepDraft) { motions?.liftText(compose.current); drafts.current.discard(draftSlot(target.id, target.projectId)); setDraft(''); }
    beginMessageEntry(target);
    setOutgoing(value); setOutgoingFiles(uploads); setStreamText(''); setStatus(''); setPending(target.id);
    const result = await window.orbit.send(target.id, value, { workspaceFiles: queued || keepDraft ? [] : attachments, uploads: uploads.map(file => file.id),
      ...(!queued && !slash && supplied === undefined && data.relay ? { reviewRelay: true } : {}),
      ...(!queued && destination?.webSearch ? { searchConfirmation: searchConfirmation(destination, text.trim()) } : {}),
      ...(photoReview ? { photoReview } : uploads.length ? { uploadConfirmation } : {}), ...(queued ? { fromQueue: true } : {}) });
    if (result.ok) { if (queued) queueRetries.current = 0; record(result.value); if (!queued && !keepDraft) { setAttachments([]); uploadDraft.clear(false); } }
    else if (queued && result.error === stillClosing && queueRetries.current < 3) {
      // Any other error can come after the model has answered. Only this one means nothing was sent. It still waits in front, so try again shortly.
      queueRetries.current++;
      await new Promise(done => setTimeout(done, 1000));
      if (queued === 'now') setSendNow({ id: target.id, value });
      setData(previous => ({ ...previous, threads: previous.threads.map(item => item.id === target.id ? { ...item, queued: [value, ...item.queued ?? []] } : item) }));
    } else {
      if (activeThreadRef.current === target.id) setStatus(result.error);
      if (queued) {
        // Keep the send pending until the hold is visible, or the next row can start and replace it.
        queueRetries.current = 0;
        if (!await changeQueue(target.id, 'hold', value)) keepQueue(target.id, { ...target, queueHeld: value });
      } else returnText(target, value, false);
    }
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPhotoProgress(undefined); setPending(undefined); setOutgoing(''); setOutgoingFiles([]); setStreamText('');
  }
  async function choose(id: string, model: string) {
    const chat = thread?.mode === 'chat' ? thread : undefined;
    const result = await window.orbit.setModel(id, model, chat?.id);
    if (result.ok) rememberModel(id, model);
    if (result.ok && chat) record({ ...chat, connectionId: id, model });
    else if (result.ok) setData(previous => ({ ...previous, activeConnection: id,
      relay: afterRelayEdit(previous.relay, id, model),
      connections: previous.connections.map(item => item.id === id ? { ...item, model } : item),
    }));
    else setStatus(result.error);
    setModelOpen(false);
  }
  const shownModel = mode === 'plan' && thread?.options?.plan || thread?.model || connection?.model;
  async function setEffort(level?: Effort) {
    const chat = thread ?? await newThread('chat');
    if (!chat || !connection || !shownModel) return;
    const { [modelKey(connection.id, shownModel)]: _was, ...effort } = chat.options?.effort ?? {};
    const result = await window.orbit.preferences(chat.id, { ...chat.options, effort: level ? { ...effort, [modelKey(connection.id, shownModel)]: level } : effort });
    if (result.ok) record(result.value); else setStatus(result.error);
  }
  async function toggleSidebar() {
    if (narrow) { setNarrowSidebar(previous => !previous); return; }
    if (!data.sidebarCollapsed && canvas && compact) { setCanvas(undefined); return; }
    const value = !data.sidebarCollapsed;
    const result = await window.orbit.setSidebarCollapsed(value);
    if (result.ok) setData(previous => ({ ...previous, sidebarCollapsed: value }));
    else setStatus(result.error);
  }
  async function finishSetup(candidate?: Connection, next?: 'phone') {
    setData(previous => candidate ? {
      ...previous, firstRun: false, activeConnection: candidate.id, relay: afterRelayEdit(previous.relay, candidate.id),
      connections: [...previous.connections.filter(item => item.id !== candidate.id), candidate],
    } : { ...previous, firstRun: false });
    if (candidate) {
      // Use the normal new-chat path to preserve drafts in other conversations.
      // The example is editable renderer state, not a message or a queued follow-up.
      const chat = await newThread('chat');
      if (chat) setDraft('Help me plan a small project. Ask me three questions, then suggest a first step.');
    }
    setSetup(false);
    setView(next ?? 'thread');
    requestAnimationFrame(() => (next ? document.getElementById('orbit-main') : compose.current)?.focus());
  }
  function composerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Only a task with a folder has both. Anywhere else Shift+Tab moves focus back as usual.
    if (event.key === 'Tab' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing
      && mode !== 'chat' && thread?.workspace && !pending && !approval) {
      event.preventDefault();
      void changeMode(mode === 'plan' ? 'act' : 'plan');
      return;
    }
    if (event.key === 'Enter' && (onMac() ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (busyHere || !draft.trim() && !uploadDraft.files.length) queueDraft(true); else void submit();
      return;
    }
    if (shortcut(event.nativeEvent) === 'edit-last' && !draft && thread?.queued) {
      event.preventDefault();
      takeBack(thread.queued.at(-1)!);
      return;
    }
    if (shortcut(event.nativeEvent) === 'edit-last' && !draft && !pending && mode === 'chat') {
      const last = [...visibleMessages].reverse().find(message => message.role === 'user');
      if (last && !last.displayOnly) { event.preventDefault(); edit(last); }
      return;
    }
    if (token && !event.nativeEvent.isComposing) {
      const count = menuOptions.length;
      const next = event.key === 'ArrowDown' || event.key === 'ArrowUp' ? nextIndex(event.key, menuSelected, count) : undefined;
      if (next !== undefined) { event.preventDefault(); setMenuIndex(next); return; }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        if (count) { event.preventDefault(); chooseMenu(menuSelected); return; }
        if (event.key === 'Tab') return;
      }
      if (event.key === 'Escape') { event.preventDefault(); setMenuClosed(token.kind + ':' + token.start + ':' + draft.slice(0, token.start)); return; }
    }
    if (data.vimKeys && vimKey.current && !event.nativeEvent.isComposing && !(event.key === 'Enter' && event.shiftKey)) {
      const result = vimKey.current(vim, event.key, { text: draft, cursor: event.currentTarget.selectionStart },
        event.ctrlKey || event.altKey || event.metaKey);
      if (result.state.mode !== vim.mode || result.state.pending !== vim.pending) setVim(result.state);
      if (result.edit) {
        if (result.edit.text !== draft) setDraft(result.edit.text);
        placeCursor(result.edit.cursor);
      }
      if (result.handled) { event.preventDefault(); return; }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (busyHere) queueDraft(false); else void submit(); }
  }
  function placeCursor(position: number) {
    setCursor(position);
    requestAnimationFrame(() => { compose.current?.focus(); compose.current?.setSelectionRange(position, position); });
  }
  function chooseMenu(index: number) {
    if (!token) return;
    if (token.kind === 'mention') {
      const item = menuPaths[index];
      if (!item) return;
      const local = item.path.replace(/\\/g, '/');
      const inserted = '@' + local + (item.kind === 'folder' ? '/' : ' ');
      const next = draft.slice(0, token.start) + inserted + draft.slice(token.end);
      setDraft(next);
      placeCursor(token.start + inserted.length);
      return;
    }
    const command = menuCommands[index];
    if (!command) return;
    if (command.name === 'side') { setDraft('/side '); placeCursor(6); return; }
    if (command.source === 'built-in' && command.name !== 'init') { setDraft(draft.slice(token.end).trimStart()); void runCommand(command.name, ''); return; }
    if (command.name === 'init') { setDraft(''); void runCommand('init', ''); return; }
    const next = '/' + command.name + ' ' + draft.slice(token.end).trimStart();
    setDraft(next);
    placeCursor(command.name.length + 2);
  }
  /** Runs a built-in command. Returns false when the name is not a built-in. */
  async function runCommand(name: string, args: string) {
    setPromptMenu(false);
    if (name === 'resume') { setPaletteOpen({ resume: args.trim().slice(0, 200) }); return true; }
    if (name === 'instructions') {
      if (inTask) setControlsOpen(true); else setStatus(uiText(en.review_copy_9));
      return true;
    }
    if (name === 'picture') {
      if (!pending && (mode === 'chat' && thread || await newThread('chat'))) setPicture({ prompt: args });
      return true;
    }
    if (name === 'undo') {
      const checkpoint = [...(thread?.steps ?? [])].reverse().find(step => step.checkpoint && step.status === 'approved');
      if (!checkpoint || mode !== 'act') setStatus(uiText(en.review_copy_10));
      else await restore(checkpoint.id);
      return true;
    }
    if (name === 'clear') { await newThread('chat'); return true; }
    if (name === 'act') { if (planReady) await startAct(); else if (inTask && thread?.workspace) await changeMode('act'); else setStatus(uiText(en.mode_act_needs_folder)); return true; }
    if (name === 'controls') { if (thread || await newThread('chat')) setControlsOpen(true); return true; }
    if (name === 'status') {
      setStatus([mode === 'plan' && thread?.options?.plan || thread?.model || connection?.model || 'No model',
        thread?.usedTokens ? uiText(en.l10n_0_tokens_used, thread.usedTokens.toLocaleString()) : uiText(en.l10n_no_usage_reported),
        ...(thread ? chatTimes(thread) : []),
        connection?.contextTokens ? uiText(en.l10n_0_context_limit, connection.contextTokens.toLocaleString()) : ''].filter(Boolean).join(' · '));
      return true;
    }
    if (['branch', 'fork', 'export', 'recap', 'side'].includes(name)) {
      if (!thread || pending) { setStatus(uiText(en.review_copy_12)); return true; }
      if (name === 'fork' || name === 'branch') {
        const result = name === 'branch' ? await window.orbit.branch(thread.id, args) : await window.orbit.fork(thread.id);
        if (result.ok) {
          record(result.value, true);
          if (activeThreadRef.current === thread.id) changeThread(result.value.id, true);
        } else setStatus(result.error);
      } else if (name === 'export') await shareThread(thread, 'file');
      else {
        const question = name === 'recap' ? 'Summarize the main decisions, open questions and next steps.' : args.trim();
        if (!question) { setDraft('/side '); return true; }
        setPending(thread.id); setStatus(uiText(en.review_copy_13));
        const answer = await window.orbit.aside(thread.id, question);
        setPending(undefined);
        if (activeThreadRef.current === thread.id) {
          if (answer.ok) {
            setFiles(undefined); setCanvas(undefined); setDiffOpen(false); setStatus('');
            setPreview({ title: uiText(name === 'recap' ? en.l10n_conversation_recap : en.l10n_side_question), text: answer.value });
          } else setStatus(answer.error);
        }
      }
      return true;
    }
    if (name === 'compact') { await summarizeOlder(); return true; }
    if (name === 'init') {
      if (!inTask) { setStatus(uiText(en.review_copy_14)); return true; }
      await submit(initPrompt + (args ? '\n\nAlso: ' + args : ''));
      return true;
    }
    if (name === 'new') { await newThread(mode === 'chat' ? 'chat' : 'plan', false, { projectId: project?.id }); return true; }
    if (name === 'plan') { if (inTask) await changeMode('plan'); else await newThread('plan'); return true; }
    if (name === 'model') { setModelQuery(args.trim().slice(0, 100)); setModelOpen(true); return true; }
    if (name === 'review') { if (inTask) await reviewChanges(args); else setStatus(uiText(en.review_copy_15)); return true; }
    if (name === 'files') { if (inTask) await showFiles(); else setStatus(uiText(en.review_copy_16)); return true; }
    if (name === 'prompts') { setPromptMenu(true); return true; }
    if (name === 'help') {
      setFiles(undefined); setDiffOpen(false); setCanvas(undefined);
      setPreview({ title: uiText(en.l10n_what_you_can_type), text: helpText(slashCommands, inTask) });
      return true;
    }
    return false;
  }
  /** Asks the model for a findings-first review of the folder's uncommitted work and shows it beside the chat. */
  async function reviewChanges(focus = '') {
    if (!thread || pending) { setStatus(uiText(en.review_copy_17)); return; }
    const id = thread.id;
    setPending(id); setStatus(uiText(en.review_copy_18));
    const reply = await window.orbit.review(id, focus.trim() || undefined);
    setPending(undefined);
    if (activeThreadRef.current !== id) return;
    if (!reply.ok) { setStatus(reply.error); return; }
    const { files, skipped, truncated } = reply.value;
    const notes = [skipped.length ? uiText(en.l10n_not_reviewed_0, skipped.join(', ')) : '', truncated ? uiText(en.l10n_the_changes_were_too_long_to_review_in_full) : ''].filter(Boolean);
    setFiles(undefined); setCanvas(undefined); setDiffOpen(false); setStatus('');
    const branch = reply.value.branch;
    setPreview({ title: branch
      ? uiText(en.l10n_review_of_0_on_1_against_2, branch.commits === 1 ? uiText(en.l10n_1_commit) : uiText(en.l10n_0_commits, branch.commits), branch.name, branch.base)
      : files === 1 ? uiText(en.l10n_review_of_1_changed_file) : uiText(en.l10n_review_of_0_changed_files, files),
      text: reply.value.text + (notes.length ? '\n\n---\n\n' + notes.join(' ') : ''), rich: true });
  }
  function changeThread(id: string, discardCommand = false) {
    pendingSearchFocus.current = undefined;
    setNarrowSidebar(false);
    if (id !== active) setHistory(undefined);
    if (id !== active) uploadDraft.clear(true);
    switchDraft(id, undefined, discardCommand);
    setActive(id); setOpenProjectId(undefined); setView('thread'); setStatus(''); setAttachments([]); setFiles(undefined);
    setPreview(undefined); setFeedback(undefined); setRiskConfirm(undefined); setDiffOpen(false); setViewImage(undefined); setCanvas(undefined);
    setEditingMessage(undefined);
    setSearchTarget(undefined);
    if (reading) { readRequest.current++; window.speechSynthesis.cancel(); setReading(undefined); }
  }
  // Every navigation route, including a native settings action, invalidates a late private opening.
  function setView(next: typeof view) {
    if (next !== 'thread' && privateOpening.current) {
      privateOpening.current = undefined; privateText.current = ''; setOpeningPrivate(false);
    }
    setPage(next);
  }
  function navigate(next: typeof view) {
    setNarrowSidebar(false);
    setView(next);
  }
  // From a click on the page itself. Shortcuts and commands call the plain functions and stay instant.
  const shift = (change: () => void) => motions ? motions.switchView(change) : change();
  const show = (next: typeof view) => shift(() => navigate(next));
  const openChat = (id: string) => shift(() => changeThread(id));
  const closePage = () => show('thread');
  function toggleTemporary() {
    if (thread?.temporary) {
      for (const key of canvasDrafts.current.keys()) if (key.startsWith(thread.id + ':')) canvasDrafts.current.delete(key);
      switchDraft(undefined, undefined, true);
      setActive(undefined); setOpenProjectId(undefined);
      setPreview(undefined); setViewImage(undefined); uploadDraft.clear(true);
    } else if (!privateOpening.current) {
      const opening = {};
      privateOpening.current = opening; setOpeningPrivate(true);
      void newThread('chat', false, { temporary: true }).catch(() => {
        if (privateOpening.current === opening) setStatus(uiText(en.l10n_the_chat_did_not_update_try_again));
      }).finally(() => {
        if (privateOpening.current === opening) { privateOpening.current = undefined; setOpeningPrivate(false); }
      });
    }
  }
  function showProject(value: Project) {
    setNarrowSidebar(false);
    uploadDraft.clear(true);
    switchDraft(undefined, value.id);
    setActive(undefined); setOpenProjectId(value.id); setView('thread');
    setAttachments([]); setFiles(undefined); setPreview(undefined); setStatus(''); setDiffOpen(false); setCanvas(undefined);
  }
  function updateProject(value: Project) {
    setData(previous => ({ ...previous,
      projects: previous.projects?.some(item => item.id === value.id)
        ? previous.projects.map(item => item.id === value.id ? value : item)
        : [value, ...(previous.projects ?? [])],
    }));
  }
  async function manageProject() {
    if (projectDialog === 'new') {
      const result = await window.orbit.saveProject({ name: newProjectName, color: newProjectColor, instructions: '' });
      if (!result.ok) { setStatus(result.error); return; }
      updateProject(result.value);
      showProject(result.value);
      focusComposer();
    } else if (project) {
      const result = await window.orbit.deleteProject(project.id);
      if (!result.ok) { setStatus(result.error); return; }
      drafts.current.discard(draftSlot(undefined, project.id));
      if (!activeThreadRef.current) setDraft(drafts.current.read(draftSlot()));
      setData(result.value); setOpenProjectId(undefined);
    }
    setProjectDialog(undefined);
  }
  async function changeChatFlags(item: Thread, action: 'pin' | 'archive' | 'project', value: boolean | string | null) {
    const result = await window.orbit.updateChat(item.id, action, value)
      .catch(() => ({ ok: false as const, error: uiText(en.l10n_the_chat_did_not_update_try_again) }));
    if (!result.ok) {
      if (view === 'settings' && action === 'archive' && !value) return result.error;
      setStatus(result.error);
      return;
    }
    record(result.value);
    if (action === 'archive' && value === true) {
      if (active === item.id) { switchDraft(); setActive(undefined); setOpenProjectId(undefined); uploadDraft.clear(true); }
      setToast({ text: uiText(en.toast_chat_archived), action: () => void changeChatFlags(result.value, 'archive', false) });
    }
  }
  function waitForPrivateUpload() {
    setStatus(uiText(en.wait_for_temporary_chat));
  }
  function pickFiles() {
    if (privateOpening.current) { waitForPrivateUpload(); return; }
    if (pending) return;
    setView('thread');
    setAddOpen(false);
    fileInput.current?.click();
  }
  async function addUploads(files: readonly File[]) {
    if (!files.length || pending || opening || setup || loadError) return;
    // There is no private attachment destination until create succeeds.
    if (privateOpening.current) { waitForPrivateUpload(); return; }
    setView('thread');
    await uploadDraft.add(files, active);
    compose.current?.focus();
  }
  async function changeBranch(message: Message, move: -1 | 1) {
    if (!thread || pending || keeping) return;
    setComparison(undefined);
    const result = await window.orbit.switchMessage(thread.id, message.id, move);
    if (result.ok) { record(result.value); setEditingMessage(undefined); }
    else setStatus(result.error);
  }
  async function streamBranch(message: Message, call: () => Promise<Reply<Thread>>, sent = '', partial = '') {
    if (!thread || pending || approval || keeping) return;
    setComparison(undefined);
    const index = thread.messages.findIndex(turn => turn.id === message.id);
    if (index < 0) return;
    stream.current = { frame: 0, text: partial, thinking: '', threadId: thread.id };
    setBranchPreview({ threadId: thread.id, index });
    if (sent) beginMessageEntry(thread);
    setOutgoing(sent); setOutgoingFiles([]); setStreamText(partial); setStreamThinking(''); setStatus(''); setPending(thread.id);
    try {
      const result = await call();
      if (result.ok) { record(result.value); setEditingMessage(undefined); }
      else setStatus(result.error);
    } finally {
      if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
      stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
      setBranchPreview(undefined); setPending(undefined); setOutgoing(''); setStreamText(''); setStreamThinking('');
    }
  }
  async function makePicture(request: import('../pictures').PictureRequest) {
    setPicture(undefined);
    if (!thread || pending) return;
    setOutgoing(request.prompt); setOutgoingFiles([]); setStreamText(''); setStatus(''); setPending(thread.id);
    const result = await window.orbit.makePicture(thread.id, request);
    if (result.ok) record(result.value); else setStatus(result.error);
    setPending(undefined); setOutgoing('');
  }
  /** A chat picks up a stopped reply where its text ends. A task goes on in a new turn, and its goal row has its own button. */
  function canContinue(message: Message) {
    return Boolean(message.budgetSource || mode === 'chat' && !message.text && !message.photoBatch || mode !== 'chat' && !(mode === 'act' && thread?.goal));
  }
  function continueStopped(message: Message) {
    if (!thread) return;
    if (message.budgetSource) void streamBranch(message, () => window.orbit.resumeBudget(thread.id), '', message.text);
    else if (mode === 'chat') retryMessage(message);
    else void submit(uiText(en.stopped_continue), false, undefined, true);
  }
  function retryMessage(message: Message, style?: 'shorter' | 'longer', model?: string) {
    if (!thread) return;
    if (thread.mode !== 'chat') {
      const previous = [...visibleMessages].reverse().find(turn => turn.role === 'user');
      if (previous) void submit(previous.text);
      return;
    }
    if (message.picture) {
      setPicture({ prompt: thread.messages[thread.messages.indexOf(message) - 1]?.text, again: message });
      return;
    }
    void streamBranch(message, () => window.orbit.retryMessage(thread.id, message.id, style, model));
  }
  const withImages = (reply: Message) => thread?.mode === 'chat' ? questionWithImages(thread.messages, reply) : undefined;
  function sendWithoutImages(reply: Message) {
    const asked = withImages(reply);
    if (asked) void streamBranch(asked, () => window.orbit.editMessage(thread!.id, asked.id, asked.text, true), asked.text);
  }
  async function startComparison(message: Message, model: string) {
    if (!thread || thread.mode !== 'chat' || pending || approval || openComparison) return;
    const request = { threadId: thread.id, originalId: message.id, model };
    stream.current = { frame: 0, text: '', thinking: '', threadId: thread.id };
    setComparison(request); setComparing(thread.id); setPending(thread.id);
    setEditingMessage(undefined); setStreamText(''); setStreamThinking(''); setStatus('');
    try {
      const result = await window.orbit.compareMessage(thread.id, message.id, model);
      if (result.ok) record(result.value.thread);
      setComparison(current => current === request ? {
        ...request, ...(result.ok ? { candidateId: result.value.candidateId } : { error: result.error }),
      } : current);
    } catch {
      setComparison(current => current === request ? { ...request, error: uiText(en.quick_reply_did_not_finish) } : current);
    } finally {
      if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
      stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
      setStreamText(''); setStreamThinking(''); setComparing(undefined); setPending(undefined);
    }
  }
  function closeComparison() {
    if (!openComparison || keeping) return;
    if (comparing === openComparison.threadId) void window.orbit.stop(openComparison.threadId);
    setComparison(undefined);
    requestAnimationFrame(() => {
      const row = log.current?.querySelector('[data-message-id="' + CSS.escape(openComparison.originalId) + '"]');
      row?.querySelector<HTMLElement>('.message-menu summary')?.focus();
    });
  }
  async function keepComparison(alternative: boolean) {
    if (!openComparison || comparing || keeping) return;
    if (!alternative) { closeComparison(); return; }
    if (!candidate) return;
    setKeeping(true);
    try {
      const result = await window.orbit.keepComparedReply(openComparison.threadId, openComparison.originalId, candidate.id);
      if (!result.ok) { setStatus(result.error); return; }
      record(result.value);
      setComparison(undefined);
      requestAnimationFrame(() => compose.current?.focus());
    } catch { setStatus(uiText(en.review_copy_19)); }
    finally { setKeeping(false); }
  }
  async function startReading(message: Message) {
    const synthesis = window.speechSynthesis;
    const request = ++readRequest.current;
    synthesis.cancel();
    if (reading === message.id) { setReading(undefined); return; }
    setReading(message.id);
    // Reading aloud needs the Markdown parser with its tables, so it loads on first use.
    const speech = await import('./speech').catch(() => undefined);
    if (request !== readRequest.current) return;
    if (!speech) { setReading(undefined); return; }
    const { localVoice, speakable } = speech;
    const text = speakable(message.text);
    const voice = localVoice(synthesis.getVoices(), navigator.language);
    if (!voice || !text) { setReading(undefined); if (!voice) setStatus(uiText(en.review_copy_20)); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const done = () => setReading(current => current === message.id ? undefined : current);
    utterance.onend = done;
    utterance.onerror = done;
    synthesis.speak(utterance);
  }
  useEffect(() => () => { readRequest.current++; window.speechSynthesis.cancel(); }, []);
  async function remember() {
    if (!memoryDraft?.trim()) return;
    const result = await window.orbit.remember(memoryDraft);
    if (result.ok) {
      const item = result.value;
      setData(previous => ({ ...previous, memory: [item, ...(previous.memory ?? [])] }));
      setMemoryDraft(undefined);
      setToast({ text: uiText(en.toast_memory_saved) });
    } else setStatus(result.error);
  }
  function openCanvas(item: CanvasItem) {
    setPreview(undefined); setFiles(undefined); setDiffOpen(false);
    setCanvas(item);
  }
  function toggleCanvas() {
    if (canvas) { setCanvas(undefined); return; }
    if (currentCanvas && view === 'thread') openCanvas(currentCanvas);
  }
  function resizeSidebar(width: number) {
    const value = clampSidebarWidth(width, window.innerWidth);
    liveSidebarWidth.current = value;
    setSidebarWidth(value);
  }
  function rememberSidebarWidth() {
    const value = liveSidebarWidth.current;
    if (value === undefined) return;
    void window.orbit.setSidebarWidth(value).then(result => {
      if (result.ok) setData(previous => ({ ...previous, sidebarWidth: value }));
      else setStatus(result.error);
    });
  }
  function resizeCanvas(width: number) {
    const value = Math.max(380, Math.min(2400, Math.round(window.innerWidth * .75), Math.round(width)));
    canvasResize.current = value;
    setCanvasWidth(value);
  }
  function rememberCanvasWidth() {
    const value = canvasResize.current;
    if (value === undefined) return;
    void window.orbit.setCanvasWidth(value).then(result => {
      if (!result.ok) setStatus(result.error);
    });
  }
  async function saveCanvasEdit(source: string): Promise<boolean> {
    if (!canvas || !thread) { setStatus(uiText(en.review_copy_21)); return false; }
    const result = await window.orbit.saveArtifactEdit(thread.id, canvas.key, source);
    if (!result.ok) { setStatus(result.error); return false; }
    const currentChatId = thread.id;
    const key = canvas.key;
    setData(previous => ({ ...previous, threads: previous.threads.map(chat =>
      chat.id === currentChatId ? { ...chat, artifactEdits: { ...chat.artifactEdits, [key]: result.value } } : chat) }));
    setToast({ text: uiText(en.toast_canvas_saved) });
    return true;
  }
  /** For a shortcut, which has no button to show it on. */
  async function copyByKey(text: string) {
    if (await copyWith(window.orbit.copy, text) === 'done') setToast({ text: uiText(en.copied) });
    else setStatus(copyFailedMessage);
  }
  async function showUpload(file: Attachment) {
    if (file.kind === 'image') { setViewImage(file); return; }
    const result = await window.orbit.attachmentText(file.id);
    if (result.ok) {
      setFiles(undefined); setDiffOpen(false); setCanvas(undefined); setPreview({ title: file.name, text: result.value });
    } else setStatus(result.error);
  }
  async function saveImage() {
    if (!viewImage) return;
    const result = await window.orbit.proposeImageSave(viewImage.id);
    if (result.ok) { setViewImage(undefined); setSaveProposal(result.value); }
    else setStatus(result.error);
  }
  useEffect(() => {
    const controller = new AbortController();
    const on = <K extends keyof WindowEventMap>(type: K, handle: (event: WindowEventMap[K]) => void) =>
      window.addEventListener(type, handle, { signal: controller.signal });
    on('dragenter', event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current++;
      if (!setup && !opening && !pending && !privateOpening.current) setDropping(true);
    });
    on('dragleave', () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDropping(false);
    });
    on('dragover', event => event.preventDefault());
    on('drop', event => {
      event.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      // Folders must be found while the drop event lasts; their size alone can look like a file's.
      markDroppedFolders(event.dataTransfer?.items, files);
      void addUploads(files);
    });
    on('paste', event => {
      const data = event.clipboardData, box = compose.current;
      if (!data || view !== 'thread' || setup || opening || document.querySelector('[aria-modal="true"]')) return;
      const files = [...data.files].filter(file => file.type.startsWith('image/'));
      if (!files.length) {
        if (!box || document.activeElement !== box) return;
        const text = data.getData('text/plain');
        // Native paste silently discards the part beyond maxLength. A selection frees up space.
        const room = box.maxLength - box.textLength + box.selectionEnd - box.selectionStart;
        // Leave ordinary text in the isolated temporary textarea; never turn it into a public file.
        if (text.length <= room && (privateOpening.current || pending || !longPaste(text))) return;
        if (privateOpening.current) { event.preventDefault(); waitForPrivateUpload(); return; }
        const file = new File([text], pastedName, { type: 'text/plain' });
        if (file.size > uploadSizeMB.text * 1024 * 1024) {
          event.preventDefault();
          setStatus(uiText(en.paste_smaller, uploadSizeMB.text));
          return;
        }
        files.push(file);
      }
      event.preventDefault();
      if (pending) setStatus(uiText(en.paste_later));
      else { setStatus(''); void addUploads(files); }
    });
    return () => controller.abort();
  });
  async function chooseWorkspace(target = thread) {
    if (!target) return;
    const result = await window.orbit.chooseWorkspace(target.id);
    if (!result.ok) { setStatus(result.error); return; }
    record(result.value);
    if (result.value.workspace) focusComposer();
  }
  async function showFiles() {
    if (!thread?.workspace) return;
    const result = await window.orbit.files(thread.id);
    if (result.ok) { setFiles(result.value.filter(item => item.kind === 'file')); setPreview(undefined); setCanvas(undefined); } else setStatus(result.error);
  }
  async function showFile(path: string) {
    if (!thread) return;
    const result = await window.orbit.preview(thread.id, path);
    if (result.ok) setPreview({ title: path, text: result.value }); else setStatus(result.error);
  }
  async function decideTool(step: ToolStep, approved: boolean, confirmRisk = false, pageReceipt?: string, standing = false) {
    if (!thread || pending) return;
    setRiskConfirm(undefined);
    stream.current.threadId = thread.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    setCommandOutput('');
    setRunningCommand(approved && step.name === 'run_command');
    stream.current.before = thread.workedMs;
    setStreamText(''); setPending(thread.id); setStatus('');
    const result = await Promise.resolve(approved ? review?.selection?.(thread.id) : undefined)
      .then(selection => standing ? window.orbit.allowInProject(thread.id, step.id, feedback) : window.orbit.decideTool(thread.id, step.id, approved, feedback, confirmRisk, selection, pageReceipt))
      .catch(() => ({ ok: false as const, error: uiText(en.l10n_orbit_could_not_confirm_the_decision_check_the_t) }));
    if (result.ok) record(result.value); else setStatus(result.error);
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPending(undefined); setFeedback(undefined); setStreamText(''); setDiffOpen(false); setRunningCommand(false);
  }
  async function startAct(choice?: { access: 'ask' | 'edit'; text?: string }) {
    if (!thread || pending) return;
    stream.current.threadId = thread.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    setStreamText(''); setPending(thread.id);
    const result = await window.orbit.startAct(thread.id, planRevision(thread), choice);
    if (result.ok) record(result.value); else setStatus(result.error);
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPending(undefined); setStreamText('');
  }
  async function rewind(message: Message, scope: RewindScope) {
    if (!thread || pending) return;
    const result = await window.orbit.rewind(thread.id, message.id, scope)
      .catch(() => ({ ok: false as const, error: uiText(en.l10n_orbit_couldn_t_rewind_this_chat_nothing_was_chan) }));
    if (!result.ok) { setStatus(result.error); return; }
    const { refused } = result.value;
    setRefusal(refused && { id: thread.id, message, refused });
    if (refused) return;
    record(result.value.thread);
    const text = result.value.text;
    if (text) { setDraft(current => current.trim() ? text + '\n' + current : text); focusComposer(); }
  }
  /** The same words, another way: a copy of the chat up to here, with this message back in the box. */
  async function branchFrom(message: Message) {
    if (!thread || pending) return;
    setRefusal(undefined);
    const result = await window.orbit.branchFrom(thread.id, message.id);
    if (!result.ok) { setStatus(result.error); return; }
    record(result.value.thread, true);
    changeThread(result.value.thread.id);
    setDraft(result.value.text);
    focusComposer();
  }
  const recentChats = useRef<string[]>([]), chatCycle = useRef<{ list: string[]; at: number }>();
  const unsentEdits = useRef(new Map<string, string>());
  useEffect(() => {
    if (active && !chatCycle.current) recentChats.current = [active, ...recentChats.current.filter(id => id !== active)].slice(0, 20);
    setFinding(0);
  }, [active]);
  async function openMessageMenu(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target as Element, row = target.closest<HTMLElement>('[data-message-id]');
    const message = visibleMessages.find(item => item.id === row?.dataset.messageId);
    // Selected words, links, pictures and fields have a menu of their own.
    if (!row || !message?.text || !thread || window.getSelection()?.toString().trim()
      || target.closest('a,img,svg,iframe,input,textarea,button,summary')) return;
    event.preventDefault();
    const rewinder = row.querySelector<HTMLDetailsElement>('.rewind-menu');
    const result = await window.orbit.messageMenu({
      rewind: Boolean(rewinder && !rewinder.querySelector('summary[aria-disabled=true]')), fork: mode === 'chat' && !pending && !thread.temporary,
    });
    if (!result.ok || !result.value) return;
    if (result.value === 'markdown') await window.orbit.copy(message.text);
    else if (result.value === 'text') await (message.role === 'user' ? window.orbit.copy(message.text) : copyPlain(message.text));
    else if (result.value === 'rewind') { if (rewinder) { rewinder.open = true; rewinder.querySelector<HTMLElement>('button:not(:disabled)')?.focus(); } }
    else await runCommand('fork', '');
  }
  function openWork() { setFiles(undefined); setPreview(undefined); setCanvas(undefined); setDiffOpen('work'); }
  async function restore(stepId: string) {
    if (!thread) return;
    const result = await window.orbit.restore(thread.id, stepId);
    if (result.ok) record(result.value); else setStatus(result.error);
  }
  async function renameChat() {
    if (!managed) return;
    const result = await window.orbit.rename(managed.id, titleDraft);
    if (!result.ok) { setStatus(result.error); return; }
    record(result.value);
    setTaskDialog(undefined);
  }
  /** The chat leaves the list at once. It is deleted when the time for Undo is over. */
  function deleteChat(item: Thread) {
    if (pending === item.id || item.steps?.some(step => step.status === 'pending' || step.status === 'running')) { setStatus(uiText(en.l10n_chat_busy_delete)); return; }
    void finishDelete();
    setData(previous => ({ ...previous, threads: previous.threads.filter(other => other.id !== item.id) }));
    if (activeThreadRef.current === item.id) { switchDraft(); setActive(undefined); setOpenProjectId(undefined); uploadDraft.clear(true); }
    leaving.current = { thread: item, timer: setTimeout(() => void finishDelete(), 8000) };
    // Orbit deletes it itself when it closes before then.
    void window.orbit.removeOnClose(item.id);
    setToast({ text: uiText(en.toast_chat_deleted), ms: 8000, action: () => {
      if (leaving.current?.thread.id !== item.id) return;
      clearTimeout(leaving.current.timer);
      leaving.current = undefined;
      void window.orbit.removeOnClose();
      setData(previous => ({ ...previous, threads: [...previous.threads.filter(other => other.id !== item.id), item] }));
    } });
  }
  async function finishDelete() {
    const gone = leaving.current;
    if (!gone) return;
    leaving.current = undefined;
    clearTimeout(gone.timer);
    const result = await window.orbit.remove(gone.thread.id);
    if (result.ok) {
      drafts.current.discard(draftSlot(gone.thread.id));
      setData(previous => ({ ...previous, threads: previous.threads.filter(item => item.id !== gone.thread.id) }));
    } else {
      setData(previous => ({ ...previous, threads: [...previous.threads.filter(item => item.id !== gone.thread.id), gone.thread] }));
      setStatus(result.error);
    }
  }
  async function saveScreenshots(answerId: string) {
    if (!thread) return;
    const result = await window.orbit.proposeScreenshotSave(thread.id, answerId)
      .catch(() => ({ ok: false as const, error: uiText(en.l10n_orbit_couldn_t_prepare_this_file_try_again) }));
    if (result.ok) setSaveProposal(result.value); else setStatus(result.error);
  }
  async function copyShared(item: Thread, kind: 'markdown' | 'code') {
    const result = kind === 'markdown' ? await window.orbit.copy(chatMarkdown(item)) : await window.orbit.copyChatCode(item.id);
    if (!result.ok) setStatus(result.error);
    return result;
  }
  async function shareThread(item: Thread, kind: 'file' | 'pdf' | 'docx' | 'json') {
    const result = await window.orbit.proposeChatExport(item.id, kind === 'file' ? 'markdown' : kind);
    if (result.ok) setSaveProposal(result.value); else setStatus(translatedChatExportIssue(result));
  }
  function openChatMatch(match: ChatMatch) {
    changeThread(match.id);
    if (!match.messageId) return;
    const chat = data.threads.find(item => item.id === match.id);
    const index = chat?.messages.findIndex(message => message.id === match.messageId) ?? -1;
    if (chat && index >= 0) {
      setHistory({ id: match.id, count: Math.max(60, chat.messages.length - index + 20), originals: index <= summaryEnd(chat.messages, chat.summary) });
      pendingSearchFocus.current = { threadId: match.id, messageId: match.messageId };
      setSearchTarget({ threadId: match.id, messageId: match.messageId });
    }
  }
  async function openFolderTask() {
    const target = thread?.mode === 'plan' && !thread.workspace ? thread : await newThread('plan');
    if (target) await chooseWorkspace(target);
  }
  async function switchTheme() {
    const light = data.theme === 'light' || (data.theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
    const result = await window.orbit.setTheme(light ? 'dark' : 'light');
    if (result.ok) setData(previous => ({ ...previous, theme: light ? 'dark' : 'light' }));
    else setStatus(result.error);
  }
  function focusComposer() { navigate('thread'); requestAnimationFrame(() => compose.current?.focus()); }
  function openRename(item: Thread) {
    setManagedId(item.id);
    setTitleDraft(item.title);
    setTaskDialog('rename');
  }
  /** What each shortcut does now. One that can do nothing here is left out, also from the palette. */
  const lastQuestion = mode === 'chat' && !pending ? [...visibleMessages].reverse().find(message => message.role === 'user') : undefined;
  const copyLast = (code: boolean) => {
    const replies = [...visibleMessages].reverse().filter(message => message.role === 'assistant' && message.text);
    const text = !code ? replies[0]?.text
      : replies.filter(message => !(message.inherited && message.displayOnly)).map(message => codeCanvases(message.text).at(-1)?.source).find(Boolean);
    if (text) void copyByKey(text);
  };
  const inChat = view === 'thread', hasReply = inChat && visibleMessages.some(message => message.role === 'assistant' && message.text);
  const canSpeak = inChat && (voice.recording || (!pending && !approval && voiceEnabled(voice.count)));
  const canCycle = mode !== 'chat' && Boolean(thread?.workspace) && !pending && !approval;
  const openModeMenu = () => {
    const menu = document.querySelector<HTMLDetailsElement>('.mode-menu:has(.mode-chip)');
    if (!menu) return;
    menu.open = !menu.open;
    (menu.open ? menu.querySelector<HTMLElement>('[aria-pressed=true]') : compose.current)?.focus();
  };
  const does: Partial<Record<Shortcut, (() => void) | false | undefined>> = {
    'new-chat': () => void newThread('chat'),
    'new-task': () => void newThread('plan'),
    temporary: toggleTemporary,
    recent: () => cycleChats(),
    palette: () => setPaletteOpen(true),
    find: inChat && visibleMessages.length > 0 && !openComparison && (() => setFinding(value => value + 1)),
    'search-chats': () => setPaletteOpen({ resume: '' }),
    focus: focusComposer,
    regions: () => cycleRegions(false),
    sidebar: () => void toggleSidebar(),
    canvas: inChat && (canvas || currentCanvas) && toggleCanvas,
    details: inChat && Boolean(thread?.steps?.length) && toggleDetails,
    close: (finding > 0 || canvas || panelOpen || view !== 'thread') && closeView,
    mode: inChat && !voice.recording && openModeMenu,
    'plan-act': inChat && canCycle && (() => void changeMode(mode === 'plan' ? 'act' : 'plan')),
    attach: !pending && pickFiles,
    voice: canSpeak && (() => { setAddOpen(false); setPromptMenu(false); void voice.toggle(); }),
    'edit-last': inChat && lastQuestion && !lastQuestion.displayOnly && (() => edit(lastQuestion)),
    'copy-code': hasReply && (() => copyLast(true)),
    'copy-reply': hasReply && (() => copyLast(false)),
    rename: thread && !thread.temporary && (() => openRename(thread)),
    delete: thread && (() => deleteChat(thread)),
    fork: inChat && thread && mode === 'chat' && !thread.temporary && !pending && (() => void runCommand('fork', '')),
    export: inChat && thread && !pending && (() => void runCommand('export', '')),
    settings: () => navigate('settings'),
    shortcuts: () => setShortcutsOpen(true),
  };
  const listed = (shortcut: Shortcut, icon: IconName, label: string, words?: string, second?: PaletteAction['second']): PaletteAction[] => {
    const run = does[shortcut];
    return run ? [{ shortcut, icon, label, words, run, second }] : [];
  };
  const actions = (): PaletteAction[] => [
    ...listed('new-chat', 'plus', uiText(en.new_chat), uiText(en.words_new_chat), { label: uiText(en.temporary_chat), run: toggleTemporary }),
    ...listed('new-task', 'task', uiText(en.new_task), uiText(en.words_new_task), { label: uiText(en.open_folder), run: () => void openFolderTask() }),
    { label: uiText(en.open_folder), icon: 'folder', words: uiText(en.words_folder), run: () => void openFolderTask() },
    { label: uiText(en.task_fleet), icon: 'fleet', words: uiText(en.words_fleet), run: () => navigate('fleet') },
    { label: uiText(en.review_copy_26), icon: 'bolt', words: uiText(en.words_model), run: () => { setView('thread'); setModelOpen(true); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.model-menu .flyout button')?.focus()); } },
    ...listed('settings', 'gear', uiText(en.settings), uiText(en.words_settings)),
    ...listed('shortcuts', 'keyboard', uiText(en.keyboard_shortcuts), uiText(en.words_shortcuts)),
    { label: uiText(en.review_copy_29), icon: 'sun', words: uiText(en.words_theme), run: () => void switchTheme() },
    ...listed('focus', 'chat', uiText(en.review_copy_30)),
    ...listed('find', 'search', uiText(en.find_in_chat), uiText(en.words_find)),
    ...listed('search-chats', 'search', uiText(en.keys_search_chats)),
    ...listed('temporary', 'temporary', uiText(en.temporary_chat), uiText(en.words_temporary)),
    ...listed('recent', 'chat', uiText(en.keys_recent_chats)),
    ...listed('mode', 'task', uiText(en.mode_menu_keys), uiText(en.words_mode)),
    ...listed('plan-act', 'bolt', uiText(en.mode_cycle_keys), uiText(en.words_mode)),
    ...listed('attach', 'file', uiText(en.add_photos_and_files), uiText(en.words_attach)),
    ...listed('voice', 'microphone', uiText(en.voice_typing), uiText(en.words_voice)),
    ...listed('edit-last', 'edit', uiText(en.l10n_edit_last_message)),
    ...listed('copy-reply', 'copy', uiText(en.l10n_copy_last_reply)),
    ...listed('copy-code', 'code', uiText(en.l10n_copy_last_code_block)),
    ...listed('canvas', 'canvas', uiText(en.canvas), uiText(en.words_canvas)),
    ...listed('sidebar', 'sidebar', uiText(en.l10n_toggle_sidebar), uiText(en.words_sidebar)),
    ...listed('close', 'close', uiText(en.keys_close_view)),
    ...listed('rename', 'edit', uiText(en.rename_chat), uiText(en.words_rename)),
    ...listed('fork', 'fleet', uiText(en.fork_chat), uiText(en.words_fork)),
    ...listed('details', 'task', uiText(detailed ? en.details_hide : en.details_show), uiText(en.words_details)),
    ...inChat && thread?.steps?.some(step => step.checkpoint) ? [{ label: uiText(en.review_changes), icon: 'edit' as const, words: uiText(en.words_work), run: openWork }] : [],
    ...listed('export', 'share', uiText(en.l10n_export_markdown), uiText(en.words_export)),
    ...listed('delete', 'close', uiText(en.keys_delete_chat), uiText(en.words_delete)),
  ];
  function closeFind() {
    setFinding(0);
    requestAnimationFrame(() => compose.current?.focus());
  }
  /** The view in front goes first: a search, the canvas, a panel, then a page. */
  function closeView() {
    if (view !== 'thread') setView('thread');
    else if (finding) closeFind();
    else if (canvas) setCanvas(undefined);
    else { setDiffOpen(false); setFiles(undefined); setPreview(undefined); }
  }
  function edit(message: Message) { setEditingMessage({ id: message.id, text: unsentEdits.current.get(message.id) ?? message.text }); }
  function stopEditing(keep: boolean) {
    if (editingMessage && keep) unsentEdits.current.set(editingMessage.id, editingMessage.text);
    else if (editingMessage) unsentEdits.current.delete(editingMessage.id);
    setEditingMessage(undefined);
  }
  /** Goes one chat further back each time, until Ctrl is let go. */
  function cycleChats() {
    const open = new Set(data.threads.filter(item => !item.archived).map(item => item.id));
    const list = (chatCycle.current?.list ?? recentChats.current).filter(id => open.has(id));
    if (!list.length) return;
    const at = chatCycle.current ? (chatCycle.current.at + 1) % list.length : list[0] === active && view === 'thread' ? 1 % list.length : 0;
    chatCycle.current = { list, at };
    if (list[at] !== active) changeThread(list[at]); else setView('thread');
  }
  function cycleRegions(back: boolean) {
    const regions = [['.sidebar', '.sidebar [aria-current=page], .sidebar .new-chat'], ['.thread, #orbit-main > :not(.composer-zone)', '.messages > :last-child[data-message-id], .messages [data-message-id]:last-of-type'], ['.composer-zone', '#message-box']]
      .map(([region, target]) => ({ region, target: document.querySelector<HTMLElement>(target) ?? (region.startsWith('.thread') ? document.getElementById('orbit-main') : null) }))
      .filter(item => item.target?.getClientRects().length);
    if (!regions.length) return;
    const now = regions.findIndex(item => document.activeElement?.closest(item.region));
    regions[now < 0 ? 0 : (now + (back ? -1 : 1) + regions.length) % regions.length].target!.focus();
  }
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => {
      if (setup || opening || loadError) return;
      const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].at(-1);
      if (modal && event.key === 'Tab') {
        const items = Array.from(modal.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], summary, [tabindex="0"]'));
        if (!items.length) return;
        const visible = items.filter(item => item.tabIndex >= 0 && item.getClientRects().length);
        const first = visible[0], last = visible.at(-1);
        if (!first || !last) return;
        if (!modal.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
        return;
      }
      const action = shortcut(event);
      if (action === 'escape' && event.defaultPrevented) return;
      const menu = document.querySelector<HTMLDetailsElement>(':is(.message-menu,.mode-menu,.share-menu,.profile-menu)[open]');
      // Menus close first, then dialogs and pages. Only then does Esc stop the reply. Typed text always stays.
      if (action === 'escape') {
        if (!modal && chatMenu?.open) {
          chatMenu.open = false;
          chatMenu.querySelector('summary')?.focus();
        }
        else if (!modal && (promptMenu || modelOpen || addOpen)) { setPromptMenu(false); setModelOpen(false); setAddOpen(false); }
        else if (!modal && menu) {
          menu.open = false;
          requestAnimationFrame(() => compose.current?.focus());
        }
        else if (controlsOpen) setControlsOpen(false);
        else if (whatsNew) closeWhatsNew();
        else if (confirmFull) setConfirmFull(undefined);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (saveProposal) void decideSave(false);
        else if (taskDialog) setTaskDialog(undefined);
        else if (projectDialog) setProjectDialog(undefined);
        else if (memoryDraft !== undefined) setMemoryDraft(undefined);
        else if (editingMessage) stopEditing(true);
        else if (viewImage) setViewImage(undefined);
        else if (narrow && narrowSidebar) setNarrowSidebar(false);
        else if (voice.recording) voice.stop(true);
        else if (openComparison) closeComparison();
        else if (view !== 'thread') setView('thread');
        else if (finding) closeFind();
        else if (canvas) setCanvas(undefined);
        else if (diffOpen || files || preview) { setDiffOpen(false); setFiles(undefined); setPreview(undefined); }
        else if (pending && pending === active) void window.orbit.stop(pending);
        else if (phoneRun && phoneRun.id === active) void window.orbit.stop(phoneRun.id);
        else return;
      } else if (action === 'palette' && paletteOpen) setPaletteOpen(false);
      else if (!action || action === 'edit-last' || modal) return;
      else if (action === 'rename' || action === 'delete') {
        // On a chat in the list these mean that chat. Delete means nothing anywhere else, so it can't be pressed by accident.
        const row = (event.target as Element | null)?.closest?.('.chat-history-row');
        const chat = row ? data.threads.find(item => item.id === row.getAttribute('data-chat')) : action === 'rename' ? thread : undefined;
        if (!chat) return;
        if (action === 'rename') openRename(chat);
        else {
          const next = (row!.nextElementSibling ?? row!.previousElementSibling)?.querySelector<HTMLElement>('.chat-history-title') ?? document.querySelector<HTMLElement>('.sidebar .new-chat');
          deleteChat(chat);
          next?.focus();
        }
      }
      else if (action === 'regions') cycleRegions(event.shiftKey);
      else if (action === 'voice' && event.repeat) { /* Held down: it has started already. */ }
      else {
        const run = does[action];
        // Ctrl+W never closes the window, also when there is no view to close.
        if (!run && action !== 'close' && action !== 'find') return;
        if (run) run();
      }
      event.preventDefault();
    };
    // Leaving the window hides the moment Ctrl is let go.
    const release = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Control' || !chatCycle.current) return;
      chatCycle.current = undefined;
      if (active) recentChats.current = [active, ...recentChats.current.filter(id => id !== active)];
    };
    window.addEventListener('keydown', handle);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', release);
    return () => { window.removeEventListener('keydown', handle); window.removeEventListener('keyup', release); window.removeEventListener('blur', release); };
  });
  const layered = Boolean(view !== 'thread' || controlsOpen || whatsNew || shortcutsOpen || paletteOpen || saveProposal || taskDialog || projectDialog
    || memoryDraft !== undefined || viewImage || canvas || panelOpen || modelOpen || promptMenu || addOpen);
  const wasLayered = useRef(false);
  useLayoutEffect(() => {
    const frame = wasLayered.current && !layered ? requestAnimationFrame(() => {
      const pending = pendingSearchFocus.current;
      if (pending && active === pending.threadId) {
        const selected = log.current?.querySelector<HTMLElement>(
          '[data-message-id="' + CSS.escape(pending.messageId) + '"]',
        );
        if (selected) {
          selected.scrollIntoView({ block: 'center' });
          selected.focus({ preventScroll: true });
          pendingSearchFocus.current = undefined;
          return;
        }
        // The search effect will focus the result once its older page renders.
        return;
      }
      // A closed screen already put focus back on the control that opened it.
      if (takeRestoredFocus()) return;
      compose.current?.focus();
    }) : undefined;
    wasLayered.current = layered;
    // A newer panel or dialog owns focus if it opens before the next paint.
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [layered]);
  useEffect(() => {
    if (!saveProposal && !taskDialog && !projectDialog && memoryDraft === undefined) return;
    const restore = rememberOpener();
    document.querySelector<HTMLElement>(taskDialog === 'rename' || projectDialog === 'new'
      ? '.modal input' : memoryDraft !== undefined ? '.modal textarea' : '.modal .secondary')?.focus();
    return restore;
  }, [saveProposal, taskDialog, projectDialog, memoryDraft !== undefined]);
  useEffect(() => {
    if (!panelOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    document.querySelector<HTMLElement>('.side-panel .panel-heading button')?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, [panelOpen]);
  async function saveCode(text: string, document = false) {
    const result = await window.orbit.proposeSave(text, document ? 'markdown' : 'code');
    if (result.ok) setSaveProposal(result.value);
    else setStatus(result.error);
  }
  async function saveDocument(text: string, format: 'pdf' | 'docx' | 'pptx' | 'xlsx', title?: string) {
    const result = await window.orbit.proposeDocument(text, format, title);
    if (result.ok) setSaveProposal(result.value); else setStatus(result.error);
  }
  async function decideSave(approved: boolean) {
    if (!saveProposal) return;
    // Closed first: a PDF or Word file may still be on its way, and a second click must not ask for it again.
    setSaveProposal(undefined);
    const result = await window.orbit.decideSave(saveProposal.id, approved);
    if (!result.ok) setStatus(result.error);
    else if (approved) setToast({ text: uiText(en.flow_copy_0) });
  }
  const groups = groupChats(data.threads, new Date());
  const hosted = connection && !['127.0.0.1', 'localhost'].includes(new URL(connection.url).hostname);
  if (setup || opening || loadError) return <div className="app-shell">
    <header className="thread-bar startup-header"><div className="title-brand"><Mark/><strong>{uiText(en.orbit)}</strong></div></header>
    {opening || loadError ? <main className="startup-state">
      {opening ? <p role="status">{uiText(en.opening_orbit)}</p> : <><p role="alert">{loadError}</p>
        <button className="primary" onClick={() => { setLoadError(''); setOpening(true); setLoadAttempt(loadAttempt + 1); }}>{uiText(en.try_again)}</button></>}
    </main> : <Suspense fallback={<p role="status">{uiText(en.opening_orbit)}</p>}><Onboarding connections={data.connections} onFinish={finishSetup} onSkip={() => finishSetup()}/></Suspense>}
  </div>;
  return <div className="app-shell">
    <a tabIndex={sidebarModal ? -1 : undefined} className="skip-workspace" href="#orbit-main" onClick={event => {
      event.preventDefault();
      document.getElementById('orbit-main')?.focus();
    }}>{uiText(en.skip_to_workspace)}</a>
    {view === 'thread' && !voice.recording && <a tabIndex={sidebarModal ? -1 : undefined} className="skip-workspace" href="#message-box" onClick={event => {
      event.preventDefault();
      compose.current?.focus();
    }}>{uiText(en.skip_to_message_box)}</a>}
    <input ref={fileInput} type="file" accept={uploadAccept} hidden multiple onChange={event => {
      const files = Array.from(event.target.files ?? []);
      event.currentTarget.value = '';
      void addUploads(files);
    }}/>
    <div className="workspace">
      {narrow && narrowSidebar && <button type="button" className="sidebar-scrim" tabIndex={-1} aria-hidden="true"
        onClick={() => setNarrowSidebar(false)}/>}
      {!sidebarHidden && <aside className="sidebar" ref={sidebarEntry} role={sidebarModal ? 'dialog' : undefined}
        aria-modal={sidebarModal || undefined} aria-label={sidebarModal ? uiText(en.navigation) : undefined}
        style={{ '--sidebar-sized': (sidebarWidth ?? data.sidebarWidth ?? SIDEBAR_DEFAULT) + 'px' } as CSSProperties}>
        <div className="sidebar-brand"><div className="title-brand"><Mark size={26}/><strong>{uiText(en.orbit)}</strong></div>
          <button className="icon-plain" aria-label={uiText(en.collapse_sidebar)} title={uiText(en.collapse_sidebar)} aria-keyshortcuts={ariaKeys('sidebar')} onClick={() => void toggleSidebar()}><Icon name="sidebar" size={18}/></button>
        </div>
        <div className="sidebar-top">
          <button className="sidebar-row new-chat" aria-keyshortcuts={ariaKeys('new-chat')} onClick={() => void newThread('chat')}><Icon name="plus" size={18}/><span>{uiText(en.new_chat)}</span><kbd aria-hidden="true">{keysOf('new-chat')}</kbd></button>
          <button className={'sidebar-row' + (view === 'fleet' ? ' active' : '')} aria-current={view === 'fleet' ? 'page' : undefined} onClick={() => show('fleet')}><Icon name="fleet" size={18}/><span>{uiText(en.task_fleet)}</span></button>
          <button className="sidebar-row" aria-keyshortcuts={ariaKeys('palette')} onClick={() => setPaletteOpen(true)}><Icon name="search" size={18}/><span>{uiText(en.search)}</span><kbd aria-hidden="true">{keysOf('palette')}</kbd></button>
          <button className={'sidebar-row' + (view === 'library' ? ' active' : '')} aria-current={view === 'library' ? 'page' : undefined} onClick={() => show('library')}><Icon name="book" size={18}/><span>{uiText(en.library)}</span></button>
        </div>
        <nav className="history scroll" aria-label={uiText(en.chats)}>
          <section><div className="projects-label"><h2>{uiText(en.projects)}</h2>
            <button type="button" className="icon-plain" aria-label={uiText(en.new_project)} title={uiText(en.new_project)} onClick={() => {
              setNewProjectName(''); setNewProjectColor('stone'); setProjectDialog('new');
            }}><Icon name="plus" size={16}/></button></div>
            {data.projects?.map(item => <button className={'sidebar-row project-row' + (project?.id === item.id ? ' active' : '')}
              type="button" key={item.id} title={item.name} aria-current={project?.id === item.id ? 'page' : undefined} onClick={() => showProject(item)}>
              <i className="project-color" data-swatch={item.color}/><span>{item.name}</span></button>)}
            {!data.projects?.length && <p className="muted sidebar-empty">{uiText(en.no_projects_yet_choose_the_button_to_group_related)}</p>}
          </section>
          {!groups.length && <p className="muted sidebar-empty">{uiText(en.no_chats_yet_choose_new_chat_to_start_one)}</p>}
          {groups.map(group => <section key={group.label}>
            <h2>{chatGroupLabel(group.label)}</h2>{group.chats.map(item => <div key={item.id} data-chat={item.id} className={'chat-history-row' + (item.id === active && view === 'thread' ? ' active' : '')}
              onContextMenu={event => {
                const menu = event.currentTarget.querySelector('details')!;
                if (menu.contains(event.target as Node)) return;
                event.preventDefault(); menu.open = true;
              }}>
              <button className="chat-history-title" title={item.title} aria-current={item.id === active && view === 'thread' ? 'page' : undefined} onClick={() => openChat(item.id)}>{item.title}</button>
              <details className="thread-actions" name="chat-actions" onToggle={event => {
                const target = event.currentTarget;
                setChatMenu(previous => target.open ? target : previous === target ? undefined : previous);
                setChatMenuId(previous => target.open ? item.id : previous === item.id ? undefined : previous);
                if (!target.open) setMoveChat(previous => previous === item.id ? undefined : previous);
              }}><summary aria-label={uiText(en.chat_actions)} title={uiText(en.chat_actions)}><Icon name="more" size={16}/></summary>
                {/* Built only when open: a long chat list stays light. */}
                {chatMenuId === item.id && <div className="flyout">
                  {chatTimes(item).length > 0 && <p className="chat-times">{chatTimes(item).map(line => <span key={line}>{line}</span>)}</p>}
                  <button type="button" onClick={event => {
                    event.currentTarget.closest('details')!.open = false; void changeChatFlags(item, 'pin', !item.pinned);
                  }}>{item.pinned ? uiText(en.unpin) : uiText(en.pin)}</button>
                  <button aria-keyshortcuts={ariaKeys('rename')} onClick={event => { event.currentTarget.closest('details')!.open = false; openRename(item); }}>{uiText(en.rename)}<kbd aria-hidden="true">{keysOf('rename')}</kbd></button>
                  {item.id === active && view === 'thread' && !!item.steps?.length && <button type="button" aria-keyshortcuts={ariaKeys('details')} onClick={event => {
                    event.currentTarget.closest('details')!.open = false; toggleDetails();
                  }}>{uiText(detailed ? en.details_hide : en.details_show)}<kbd aria-hidden="true">{keysOf('details')}</kbd></button>}
                  <button type="button" aria-expanded={moveChat === item.id} onClick={() => setMoveChat(moveChat === item.id ? undefined : item.id)}>{uiText(en.move_to_project)}<Icon name="right" size={14}/></button>
                  {moveChat === item.id && <div className="move-project-list scroll">
                    <button type="button" onClick={event => { event.currentTarget.closest('details')!.open = false;
                      setMoveChat(undefined); void changeChatFlags(item, 'project', null);
                    }}>{uiText(en.no_project)}</button>
                    {data.projects?.map(target => <button key={target.id} type="button" onClick={event => {
                      event.currentTarget.closest('details')!.open = false; setMoveChat(undefined);
                      void changeChatFlags(item, 'project', target.id);
                    }}>{target.name}</button>)}
                  </div>}
                  <button onClick={event => { event.currentTarget.closest('details')!.open = false; void shareThread(item, 'file'); }}>{uiText(en.msg_export)}</button>
                  <button onClick={event => { event.currentTarget.closest('details')!.open = false; void changeChatFlags(item, 'archive', true); }}>{uiText(en.archive)}</button>
                  <button className="danger-text" aria-keyshortcuts={ariaKeys('delete')} onClick={event => { event.currentTarget.closest('details')!.open = false; deleteChat(item); }}>{uiText(en.msg_delete)}<kbd aria-hidden="true">{keysOf('delete')}</kbd></button>
                </div>}
              </details>
            </div>)}
          </section>)}
        </nav>
        <div className="sidebar-foot">
          <button className={'sidebar-row' + (view === 'phone' ? ' active' : '')} aria-current={view === 'phone' ? 'page' : undefined} onClick={() => show('phone')}><Icon name="phone" size={18}/><span>{uiText(en.phone)}</span><i className={phoneHealth?.status === 'paired' ? 'phone-dot paired' : 'phone-dot'}/></button>
          <div className="profile-row"><Suspense fallback={<SettingsRow open={() => show('settings')}/>}><ProfileMenu name={data.personal?.name} manage={() => show('settings')}/></Suspense>
          </div>
        </div>
        {!narrow && <div className="sidebar-resizer" role="separator" aria-label={uiText(en.resize_navigation)}
          aria-orientation="vertical" aria-valuemin={220} aria-valuemax={420}
          aria-valuenow={sidebarWidth ?? data.sidebarWidth ?? SIDEBAR_DEFAULT} tabIndex={0}
          onPointerDown={event => {
            if (event.button !== 0) return;
            sidebarResize.current = { x: event.clientX, width: sidebarWidth ?? data.sidebarWidth ?? SIDEBAR_DEFAULT };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const drag = sidebarResize.current;
            if (drag) resizeSidebar(drag.width + event.clientX - drag.x);
          }}
          onPointerUp={() => { if (sidebarResize.current) { sidebarResize.current = undefined; rememberSidebarWidth(); } }}
          onPointerCancel={() => { sidebarResize.current = undefined; rememberSidebarWidth(); }}
          onKeyDown={event => {
            const value = sidebarWidth ?? data.sidebarWidth ?? SIDEBAR_DEFAULT;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
              event.preventDefault();
              resizeSidebar(event.key === 'Home' ? 220 : event.key === 'End' ? 420
                : value + (event.key === 'ArrowLeft' ? -16 : 16));
              // Persist the value synchronously from the most recent pointer/keyboard action.
              requestAnimationFrame(rememberSidebarWidth);
            }
          }}/>
        }
      </aside>}
      <main id="orbit-main" tabIndex={-1} className={'main' + (panelOpen ? ' has-panel' : '') + (canvas ? ' has-canvas' : '')}
        style={(canvasWidth ?? data.canvasWidth) ? { '--canvas-sized': (canvasWidth ?? data.canvasWidth) + 'px' } as CSSProperties : undefined}>
        <header className="thread-bar">
          <div className="thread-bar-controls">
            {sidebarHidden && <>
              <button id="thread-sidebar-toggle" ref={sidebarToggle} className="icon-plain" aria-label={uiText(en.show_sidebar)} title={uiText(en.show_sidebar)} aria-keyshortcuts={ariaKeys('sidebar')} onClick={() => void toggleSidebar()}><Icon name="sidebar" size={18}/></button>
              <button className="icon-plain" aria-label={uiText(en.new_chat)} title={uiText(en.new_chat)} aria-keyshortcuts={ariaKeys('new-chat')} onClick={() => void newThread('chat')}><Icon name="plus" size={18}/></button>
            </>}
            {view === 'thread' && <ModelMenu connections={data.connections} selected={connection} model={mode === 'plan' && thread?.options?.plan || thread?.model}
              open={modelOpen} toggle={() => { setModelQuery(''); setModelOpen(value => !value); }} choose={(id, name) => void choose(id, name)} query={modelQuery}
              settings={() => { setView('settings'); setModelOpen(false); }} loaded={loadedContext}
              effort={connection && shownModel ? thread?.options?.effort?.[modelKey(connection.id, shownModel)] : undefined} setEffort={level => void setEffort(level)}/>}
          </div>
          <UpdateAction busy={Boolean(pending || approval || voice.recording || uploadDraft.reading)}
            hasDrafts={() => Boolean((thread?.temporary && draft) || attachments.length || uploadDraft.files.length || canvasDrafts.current.size)}
            notify={text => setToast({ text })}/>
          {view === 'thread' && <div className="header-actions">
            <button type="button" className="icon-plain" disabled={Boolean(pending || approval)}
              aria-label={uiText(en.task_controls)} title={uiText(en.models_and_permissions)} onClick={() => void runCommand('controls', '')}><Icon name="controls" size={18}/></button>
            <button type="button" className={'icon-plain' + (thread?.temporary ? ' active' : '')}
              aria-label={uiText(en.temporary_chat)} title={uiText(en.temporary_chat)} aria-keyshortcuts={ariaKeys('temporary')}
              aria-pressed={Boolean(thread?.temporary)} onClick={toggleTemporary}><Icon name="temporary" size={18}/></button>
            {(canvas || currentCanvas) && <button type="button" className={'icon-plain' + (canvas ? ' active' : '')}
              aria-label={uiText(en.canvas)} aria-pressed={Boolean(canvas)} title={uiText(en.canvas)} aria-keyshortcuts={ariaKeys('canvas')}
              onClick={toggleCanvas}><Icon name="canvas" size={18}/></button>}
            {thread && !thread.temporary && <details className="share-menu">
              <summary className="icon-plain" aria-label={uiText(en.share)} title={uiText(en.share)}><Icon name="share" size={18}/></summary>
              <div className="flyout">
                {mode === 'chat' && <button type="button" aria-keyshortcuts={ariaKeys('fork')} disabled={Boolean(pending)} onClick={event => {
                  event.currentTarget.closest('details')!.open = false; void runCommand('fork', '');
                }}>{uiText(en.fork_chat)}<kbd aria-hidden="true">{keysOf('fork')}</kbd></button>}
                <CopyChoice label={uiText(en.copy_as_markdown)} write={() => copyShared(thread, 'markdown')}/>
                {(['file', 'pdf', 'docx', 'json'] as const).map(kind => <button type="button" key={kind} aria-keyshortcuts={kind === 'file' ? ariaKeys('export') : undefined} onClick={event => {
                event.currentTarget.closest('details')!.open = false; void shareThread(thread, kind);
              }}>{kind === 'file' ? <>{uiText(en.export_as_markdown_file)}<kbd aria-hidden="true">{keysOf('export')}</kbd></> : kind === 'json' ? uiText(en.export_as_json) : uiText(en.save_as, kind === 'pdf' ? 'PDF' : 'Word')}</button>)}
                <CopyChoice label={uiText(en.copy_share_code)} write={() => copyShared(thread, 'code')}/></div>
            </details>}
          </div>}
        </header>
        {view === 'settings' ? <Suspense fallback={<section className="settings"><div className="page-inner" role="status">{uiText(en.loading_settings)}</div></section>}>
            <Settings data={data} focusDrive={driveFocus} onDriveFocus={() => setDriveFocus(false)}
              voiceMissing={voice.count === 0}
              update={next => setData(current => typeof next === 'function' ? next(current)
                : { ...next, threads: current.threads, relay: current.relay })}
              close={closePage} runSetup={() => setSetup(true)}
            openWhatsNew={whatsNewAvailable ? () => setWhatsNew('settings') : undefined}
          unarchive={item => changeChatFlags(item, 'archive', false)} deleteChat={item => deleteChat(item)}/></Suspense> :
          view === 'library' ? <Suspense fallback={<p className="startup-state" role="status">{uiText(en.opening_library)}</p>}><Library data={data} update={setData} openChat={openChat} initial={fixture === 'personas' ? 'persona' : fixture === 'backups' ? 'backups' : fixture === 'plugins' ? 'plugins' : 'prompts'} reviewPlugin={fixture === 'plugins'} close={closePage} usePrompt={value => { setDraft(value); setView('thread'); requestAnimationFrame(() => compose.current?.focus()); }}/></Suspense> :
          view === 'phone' ? <Suspense fallback={<p className="startup-state" role="status">{uiText(en.opening_phone)}</p>}><Phone close={closePage} onHealth={setPhoneHealth}/></Suspense> :
          view === 'fleet' ? <Suspense fallback={<section className="settings fleet"><div className="page-inner" role="status">{uiText(en.loading_fleet)}</div></section>}><Fleet focusTask={fleetTask} browsePages={Boolean(data.browsePages)} openSettings={() => show('settings')} close={closePage}/></Suspense> : <>
          {thread?.temporary && <div className="temporary-banner"><span><Icon name="temporary" size={16}/>{uiText(en.temporary_chat_it_won_t_be_saved)}</span></div>}
          {thread?.workspace && <div className="scope-bar"><Icon name="folder" size={16}/><span title={thread.workspace}>{thread.workspace}</span><ReadOnlyChip allowed={allowed} thread={thread.id} folder={thread.workspaceId} failed={setStatus}/><GrantChips allowed={allowed} folder={thread.workspaceId} failed={setStatus}/><button className="secondary" onClick={() => void showFiles()}>{uiText(en.browse_files)}</button>{thread.instructions && <button className="secondary" onClick={() => { setFiles(undefined); setPreview({ title: uiText(en.l10n_notes_for_orbit), text: thread.instructions! }); }}>{uiText(en.notes)}</button>}</div>}
          {!historyDismissed && data.historyNotice && <div className="history-notice voice-notice" role="status">
            <p className="error">{data.historyNotice.message}</p>
            <div className="history-notice-actions">
              {data.historyNotice.canShowFile && <button type="button" className="secondary"
                onClick={() => void window.orbit.showHistoryFile()}>{uiText(en.show_file)}</button>}
              <button type="button" className="icon-plain" aria-label={uiText(en.dismiss)} title={uiText(en.dismiss)}
                onClick={() => setHistoryDismissed(true)}><Icon name="close" size={18}/></button>
            </div>
          </div>}
          {finding > 0 && <Suspense fallback={null}><FindBar key={active} messages={visibleMessages} focus={finding} close={closeFind}
            reveal={id => { const index = visibleMessages.findIndex(message => message.id === id); if (active && index >= 0 && !paintedMessages.some(message => message.id === id)) setHistory({ id: active, count: visibleMessages.length - index + 20, originals: originals || index <= summarizedTo }); }}/></Suspense>}
          {thread && thread.mode !== 'chat' && <TodoPanel todos={thread.todos} planned={thread.plan !== undefined}/>}
          {thread && thread.mode !== 'chat' && !!thread.steps?.length && <WorkActivity steps={thread.steps}/>}
          {thread && thread.mode !== 'chat' && thread.workspace && <Suspense fallback={null}><ChangesPanel onReview={() => void reviewChanges()} threadId={thread.id} busy={Boolean(visiblePending)}
            refresh={(thread.steps ?? []).map(step => step.status).join() + (visiblePending ? ' working' : '')}/></Suspense>}
          {/* An empty task has nothing to focus, and in a small window its text scrolls. */}
          <div className="thread scroll" ref={log} tabIndex={inTask && !thread?.messages.length && !visiblePending ? 0 : undefined} onScroll={event => {
            const element = event.currentTarget;
            const hasMessages = Boolean(visibleMessages.length || visiblePending);
            // Read the follow state after its own scroll listener has run, so one jump such as Home still shows the button.
            requestAnimationFrame(() => {
              // The newest thing is a card already in view, and the button would cover its answers.
              const card = element.querySelector('.review-card');
              setShowJumpToLatest(!following.current && shouldShowJumpToLatest(element, hasMessages)
                && !(card && card.getBoundingClientRect().top < element.getBoundingClientRect().bottom));
              if (element.scrollTop < 32) showOlder();
            });
          }}>
            {project && !thread && !visiblePending ? <Suspense fallback={null}><ProjectPage key={project.id} project={project} update={updateProject}
              chats={data.threads.filter(item => item.projectId === project.id && !item.archived)}
              openChat={openChat} openFile={file => void showUpload(file)} deleteProject={() => setProjectDialog('delete')}/></Suspense>
            : !thread?.messages.length && !visiblePending ? mode === 'chat' ? <EmptyChat key={active ?? 'new'}
              persona={data.personas.find(persona => persona.name === (thread?.persona ?? data.activePersona))}
              model={modelTitle(thread?.model ?? connection?.model, connection)} projectName={project?.name}
              attach={pickFiles} setPrompt={text => { setDraft(text); compose.current?.focus(); }}
              phonePaired={phoneHealth?.status === 'paired'} openPhone={() => show('phone')} ideas={isNew(data.threads)}/>
            : <EmptyTask hasWorkspace={inTask} openFolder={() => void chooseWorkspace()}/>
            : <div className="messages" role="log" aria-label={uiText(en.messages)} aria-relevant="additions"
              aria-busy={Boolean(visiblePending)} key={active} onContextMenu={openMessageMenu}
              data-photo-result={!visiblePending && visibleMessages.at(-1)?.photoBatch ? '' : undefined}>
              <h1 className="visually-hidden">{thread?.title || uiText(en.chat)}</h1>
              {historyStart > 0 && <button type="button" className="secondary earlier-messages" onClick={showOlder}>{uiText(en.show_earlier_messages)}</button>}
              {paintedMessages.map(message => message.notice === 'summary'
                ? <SummaryNotice key={message.id} text={message.text} originals={summarizedTo >= 0 && !visibleMessages[summarizedTo]!.notice ? { shown: originals, toggle: () => active && setHistory({ id: active, count: originals ? 60 : Math.max(historyCount, 120), originals: !originals }) } : undefined}/>
                : message.inherited && message.displayOnly
                ? <div key={message.id} className={message.role === 'user' ? 'user-row' : 'assistant-row'}
                    role="article" aria-label={message.role === 'user' ? uiText(en.you_imported) : uiText(en.imported_reply)} data-message-id={message.id} tabIndex={-1}>
                    <div className={message.role === 'user' ? 'user-bubble' : 'answer markdown'}>
                      <div className="plain-reply">{message.text}</div>
                    </div>
                    <div className="message-actions"><span className="muted">{uiText(en.imported_text)}</span>
                      <CopyMessage text={message.text} label={message.role === 'user' ? uiText(en.copy_message) : uiText(en.copy_reply)}/>
                    </div>
                  </div>
                : message.search && message.role === 'assistant'
                ? <div key={message.id} className="assistant-row" role="article" aria-label={uiText(en.web_search)} data-message-id={message.id} tabIndex={-1}>
                    <span className="assistant-marker"><Icon name="search"/></span>
                    <div className="answer"><SearchAnswer text={message.text} report={message.search}/>{replyCost(message, data.connections)}</div>
                  </div>
                : message.picture
                ? <Suspense key={message.id} fallback={null}><Pictures message={message} tree={activeTree} open={setViewImage} again={retryMessage}
                    busy={Boolean(pending)} move={changeBranch}/></Suspense>
                : message.role === 'tool'
                ? runs.has(message.id) && (runs.get(message.id)!.kind === 'edited' || !detailed) ? <StepRunRow key={message.id + detailed} run={runs.get(message.id)!} open={detailed}/>
                : <Fragment key={message.id}><ToolOutput step={stepsByCall.get(message.toolId ?? message.text)} text={message.text} open={detailed} note={notes.get(message.id)}
                  send={pending || approval || destination?.webSearch ? undefined : fixDrawing}/>
                  {stuckAt === message.id && <div className="step-stuck">
                    {pending === thread?.id && <button type="button" className="secondary" onClick={() => void window.orbit.stop(pending!)}>{uiText(en.stop)}</button>}
                    <button type="button" className="secondary" onClick={focusComposer}>{uiText(en.step_steer)}</button></div>}</Fragment>
                : message.role === 'user' ? <div key={message.id} className="user-row" role="article" aria-label={uiText(en.you)} data-message-id={message.id} tabIndex={-1}>
                  {message.attachments?.length ? <SentAttachments files={message.attachments} firstPhoto={message.firstPhoto} open={file => void showUpload(file)}/> : null}
                  {editingMessage?.id === message.id && thread ? <form className="edit-message" onSubmit={event => {
                    event.preventDefault();
                    const text = editingMessage.text;
                    void streamBranch(message, () => window.orbit.editMessage(thread.id, message.id, text), text);
                  }}>
                    <textarea autoFocus aria-label={uiText(en.edit_message)} maxLength={64000} value={editingMessage.text}
                      onChange={event => setEditingMessage({ id: message.id, text: event.target.value })}/>
                    <div><button type="button" className="secondary" onClick={() => stopEditing(false)}>{uiText(en.cancel)}</button>
                      <button className="primary" disabled={(!editingMessage.text.trim() && !message.attachments?.length) || Boolean(pending)}>{uiText(en.send)}</button></div>
                  </form> : <>
                    {message.text && (() => {
                      const plan = mode === 'chat' ? undefined : acceptedPlan(message.text);
                      return plan ? <details className="user-bubble plan-accepted"><summary>{uiText(plan.edited ? en.plan_accepted_edited : en.plan_accepted)}</summary><div className="markdown"><RenderMessage text={plan.text}/></div></details>
                        : <div className="user-bubble">{message.text}</div>;
                    })()}
                    <div className="message-actions">
                      {activeTree && <BranchArrows siblings={siblingsOf(activeTree, message.id)} id={message.id}
                        onMove={offset => void changeBranch(message, offset)} disabled={Boolean(pending)}/>}
                      <CopyMessage text={message.text} label={uiText(en.copy_message)}/>
                      {mode === 'chat' && !message.displayOnly && <button type="button" className="icon-plain" aria-label={uiText(en.edit)} title={uiText(en.edit)}
                        disabled={Boolean(pending)} onClick={() => edit(message)}><Icon name="edit" size={17}/></button>}
                      {activeTree && thread && <RewindMenu effects={rewindEffects(activeTree, thread.steps ?? [], message.id)}
                        blocked={rewindBlocked({ streaming: Boolean(pending || phoneHere), steps: thread.steps })} rewind={scope => void rewind(message, scope)}
                        branch={thread.temporary ? undefined : () => void branchFrom(message)}/>}
                    </div>
                  </>}
                </div>
                : openComparison?.originalId === message.id ? <Suspense key={openComparison.originalId} fallback={null}><ComparisonView
                  original={{ model: message.model ?? thread?.model ?? connection?.model ?? 'Model', reply: message }}
                  candidate={{ model: openComparison.model, error: openComparison.error, streaming: comparing === openComparison.threadId, waiting: waitingForModel,
                    reply: candidate ?? (comparing === openComparison.threadId
                      ? { id: '', role: 'assistant', text: streamText, thinking: streamThinking, status: 'streaming' }
                      : openComparison.error ? undefined : { id: '', role: 'assistant', text: '', status: 'cancelled' }) }}
                  keep={choice => void keepComparison(choice)} keeping={keeping} close={closeComparison}
                  stop={() => void window.orbit.stop(openComparison.threadId)} save={text => void saveCode(text)} canvas={openCanvas}/></Suspense>
                : message.text || message.thinking || message.status === 'cancelled' || message.status === 'error' || message.status === 'streaming'
                  ? <div key={message.id} data-message-id={message.id} tabIndex={-1} className={'assistant-row' + (message.id === lastReply ? ' last-reply' : message.toolCalls?.length ? ' step-note' : '')}
                      title={[message.model, message.provider].filter(Boolean).join(' · ') || undefined} role="article"
                      aria-label={[message.model ?? thread?.model ?? connection?.model ?? 'Orbit', message.provider].filter(Boolean).join(', ')}>
                    <span className="assistant-marker"><Mark/>
                      {(message.model || thread?.model || connection?.model) && <small className={message.model && message.model !== (thread?.model ?? connection?.model) ? 'model-name' : 'model-name same'}>
                        {message.model ?? thread?.model ?? connection?.model}
                      </small>}
                    </span><div className="answer">
                      <ReplyWatch message={message} provider={connection?.name} settings={data.continuity ?? defaultContinuity}
                        retryAt={thread?.resume?.messageId === message.id ? thread.resume.retryAt : undefined}/>
                      {message.relay?.map((receipt, index) => <p className="muted relay-receipt" key={index}>
                        {receipt.auto ? <Suspense fallback={null}><RelayNote receipt={receipt}/></Suspense> : <>{rich(en.relay_from_to, <bdi>{receipt.from}</bdi>, <bdi>{receipt.to}</bdi>)} · <bdi>{receipt.model}</bdi> · <bdi>{receipt.host}</bdi><br/>{uiText(message.photoBatch ? en.relay_tokens_notes : en.relay_tokens_history, receipt.carried.toLocaleString(), receipt.full.toLocaleString())}
                        {receipt.cache && ' ' + uiText(en.l10n_five_minute_cache_requested)}</>}
                      </p>)}
                      <ThoughtLine key={String(data.showThinking)} text={message.thinking} milliseconds={message.thinkingMs} shown={data.showThinking}/>
                      {message.text && (() => {
                        const around = message.id === planId ? planAround : undefined;
                        const body = <div className="markdown"><RenderMessage text={around ? [around.intro, around.outro].filter(Boolean).join('\n\n') : message.text} save={saveReplyCode} canvas={showReplyCanvas} make={makeDocument}
                          fix={pending || approval || destination?.webSearch ? undefined : fixDrawing}
                          photos={photosByAnswer?.get(message.id)} openPhoto={setViewImage}/></div>;
                        // A reply that became a reviewed table below would only repeat it as rows of | signs.
                        const index = visibleMessages.indexOf(message);
                        const table = mode === 'chat' && thread && index > 0 && screenshotResult(thread.id, visibleMessages[index - 1], message);
                        return table ? <details className="screenshot-raw"><summary>{uiText(en.reply_text)}</summary>{body}</details> : body;
                      })()}
                      {message.status === 'error' && <div className="reply-error">
                        {message.budgetReached && message.budgetSource && thread?.messages.at(-1)?.id === message.id
                          ? <button className="secondary" disabled={Boolean(pending || approval)}
                              onClick={() => void streamBranch(message, () => window.orbit.resumeBudget(thread.id), '', message.text)}>{uiText(en.resume)}</button>
                          : <button className="secondary" disabled={Boolean(pending || approval)}
                              onClick={() => retryMessage(message)}>{uiText(en.try_again)}</button>}
                        {message.error && <SettingLink error={message.error} open={() => setView('settings')}/>}
                        {message.error && cantReadImages(message.error) && <>
                          <button type="button" className="secondary" disabled={Boolean(pending || approval)} onClick={() => { setModelQuery(''); setModelOpen(true); }}>{uiText(en.review_copy_26)}</button>
                          {withImages(message) && <button type="button" className="secondary" disabled={Boolean(pending || approval)} onClick={() => sendWithoutImages(message)}>{uiText(en.images_remove)}</button>}
                        </>}
                      </div>}
                      {message.status === 'cancelled' && <div className="reply-stopped"><span role="status" data-watch="Stopped">{uiText(en.stopped)}</span>
                        {thread?.messages.at(-1)?.id === message.id && !busyHere && !pending && canContinue(message) &&
                          <button className="secondary" onClick={() => continueStopped(message)}>{uiText(en.fleet_lead_continue)}</button>}
                      </div>}
                      {message.workedMs && <Suspense fallback={null}><WorkedFor ms={message.workedMs}/></Suspense>}
                      {replyCost(message, data.connections)}
                      <div className="message-actions">
                        {activeTree && <BranchArrows siblings={siblingsOf(activeTree, message.id)} id={message.id}
                          onMove={offset => void changeBranch(message, offset)} disabled={Boolean(pending)}/>}
                        {message.text && <>
                          <CopyMessage text={message.text} label={uiText(en.copy_reply)}/>
                          <button type="button" className="icon-plain" aria-label={reading === message.id ? uiText(en.stop_reading) : uiText(en.read_aloud)}
                            title={reading === message.id ? uiText(en.stop_reading) : uiText(en.read_aloud)} onClick={() => void startReading(message)}>
                            <Icon name={reading === message.id ? 'stop' : 'speak'} size={17}/>
                          </button>
                        </>}
                        {mode === 'chat' && !message.photoBatch && message.status !== 'error' && <RetryMenu connection={connection}
                          model={message.model ?? thread?.model ?? connection?.model}
                          disabled={Boolean(pending || openComparison || keeping)} retry={(style, model) => retryMessage(message, style, model)}
                          compare={model => void startComparison(message, model)}/>}
                        {message.text && <details className="message-menu">
                          <summary className="icon-plain" aria-label={uiText(en.more_reply_actions)} title={uiText(en.more_reply_actions)}><Icon name="more" size={17}/></summary>
                          <div className="flyout">
                            <CopyChoice label={uiText(en.copy_text)} write={() => copyPlain(message.text)}/>
                            <CopyChoice label={uiText(en.copy_as_markdown)} write={() => window.orbit.copy(message.text)}/>
                            {replyCanvas(message.text) && <button type="button" onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              const item = replyCanvas(message.text);
                              if (item) openCanvas(item);
                            }}>{uiText(en.open_in_canvas)}</button>}
                            {(['pdf', 'docx'] as const).map(format => <button type="button" key={format} onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              makeDocument(message.text, format);
                            }}>{uiText(en.save_as, format === 'pdf' ? 'PDF' : 'Word')}</button>)}
                            <button type="button" onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              setMemoryDraft((window.getSelection()?.toString() || message.text).slice(0, 300));
                            }}>{uiText(en.remember_this)}</button>
                          </div>
                        </details>}
                      </div>
                      {mode === 'chat' && thread && (() => {
                        const index = visibleMessages.indexOf(message);
                        const result = index > 0 ? screenshotResult(thread.id, visibleMessages[index - 1], message) : undefined;
                        return result && <Suspense fallback={null}><ScreenshotReview result={result} canSave={!thread.temporary} save={() => void saveScreenshots(message.id)}/></Suspense>;
                      })()}
                      {message.id === lastReply && !pending && !data.hideFollowUps && <FollowUpChips
                        questions={followUps(thread, visibleMessages, visibleMessages.indexOf(message), followUpText)} draft={draft}
                        use={question => { setDraft(question); focusComposer(); }}/>}
                    </div>
                  </div> : null)}
              {!visiblePending && paintedMessages.at(-1)?.inherited && paintedMessages.at(-1)?.displayOnly &&
                <p className="history-reference muted" role="note">{uiText(en.imported_messages_stay_out_of_model_requests)}</p>}
              {visiblePending && comparing !== thread?.id && <>{(outgoing || outgoingFiles.length > 0) && <div ref={sentEntry} className="user-row" role="article" aria-label={uiText(en.you)}>
                <SentAttachments files={outgoingFiles} open={file => void showUpload(file)}/>
                {outgoing && <div className="user-bubble">{outgoing}</div>}
              </div>}{runningCommand && <section className="approval" aria-labelledby="command-output-title"><div className="section-label"><StepStatus state="running"/><div><h2 id="command-output-title">{uiText(en.command_output)}</h2><p className="path-text">{unseenCommand || approval?.params.command}</p></div></div>{commandOutput ? <pre className="command-console scroll">{commandOutput}</pre> : <p className="muted" role="status">{uiText(en.waiting_for_command_output)}</p>}</section>}
              {!runningCommand || streamText ? <div className="assistant-row" role="article" aria-busy="true"
                aria-label={thread?.model ?? connection?.model ?? uiText(en.orbit)}>
                <span className="assistant-marker">{streamText && <Mark/>}</span>
                <div className="answer">
                  {watch && !watch.retryAt && <ReplyWatch message={{ status: 'streaming', ...watch }} settings={data.continuity ?? defaultContinuity} resend={watch.resend}/>}
                  {relayed?.auto && <p className="muted relay-receipt" role="status"><Suspense fallback={null}><RelayNote receipt={relayed} live/></Suspense></p>}
                  {photoProgress && <Suspense fallback={null}><PhotoBatches progress={photoProgress}/></Suspense>}
                  {destination?.webSearch
                    ? streamText ? <div ref={replyEntry} className="web-answer-text">{streamText}</div> : <p role="status">{uiText(en.waiting_for_search_results)}</p>
                    : streamText && <><ThoughtLine text={streamThinking}/><div ref={replyEntry} className="markdown"><RenderMessage text={streamText} streaming/></div></>}
                  <div className="message-actions" aria-hidden="true"/>
                </div>
              </div> : null}</>}
              {!visiblePending && !approval && <Suspense fallback={null}><ChatUsage messages={visibleMessages}/></Suspense>}
              {thread?.steps?.filter(step => step.status === 'blocked').map(step => <section key={step.id} className="approval blocked"><div className="section-label"><StepStatus state="blocked"/><div><h2>{step.name === 'run_command' ? uiText(en.command_blocked) : uiText(en.tool_blocked)}</h2><p>{translatedIssue(step.output ?? '')}</p></div></div>{step.params.command && <pre className="command-console">{step.params.command}</pre>}</section>)}
              {cameBack && thread && <Suspense fallback={null}><ChatRecap key={cameBack.at} thread={thread} back={cameBack} running={visiblePending} asked={lastAsked}/></Suspense>}
              {thread && !visiblePending && !approval && <WorkDone thread={thread} open={openWork}/>}
              {planText !== undefined && planId && thread && <Suspense fallback={<p className="muted" role="status">{uiText(en.opening_review_controls)}</p>}>
                <PlanCard key={planId} id={planId} goal={planGoal(thread, planText)} plan={planText} apart={Boolean(planAround)} escape={!layered && !finding && !editingMessage} busy={Boolean(pending)} shown={setCardShown}
                  run={(access, text) => void startAct({ access, ...(text === undefined ? {} : { text }) })}
                  talk={message => { if (message) void submit(message, false, undefined, true); else focusComposer(); }}/>
              </Suspense>}
              {approval && !visiblePending && (thread && approval.name === 'browser_action' && approval.params.action === 'screenshot'
                ? <Suspense fallback={<p role="status">{uiText(en.opening_preview_controls)}</p>}>
                  <BrowserPreviewCard key={approval.id} thread={thread.id} step={approval} feedback={feedback} setFeedback={setFeedback} draft={Boolean(draft.trim())} escape={!layered && !finding && !editingMessage}
                    decide={(yes, receipt) => void decideTool(approval, yes, false, receipt)}/>
                </Suspense> : <Suspense fallback={<p className="muted" role="status">{uiText(en.opening_review_controls)}</p>}>
                  <ApprovalCard key={approval.id} shown={setCardShown} step={approval} folder={thread?.workspace} messages={visibleMessages} review={review} changes={previewChanges}
                    diffOpen={diffOpen === 'approval'} toggleDiff={() => { setFiles(undefined); setPreview(undefined); setCanvas(undefined); setDiffOpen(diffOpen === 'approval' ? false : 'approval'); }}
                    feedback={feedback} setFeedback={setFeedback} draft={Boolean(draft.trim())} escape={!layered && !finding && !editingMessage}
                    confirming={riskConfirm?.threadId === thread?.id && riskConfirm?.stepId === approval.id}
                    setConfirming={show => setRiskConfirm(show && thread ? { threadId: thread.id, stepId: approval.id } : undefined)}
                    allowInProject={() => void decideTool(approval, true, false, undefined, true)}
                    decide={(approved, confirmRisk) => void decideTool(approval, approved, confirmRisk)}/>
                </Suspense>)}
            </div>}
          </div>
          <div className="composer-zone"><div className="composer-wrap">
            {showJumpToLatest && <button type="button" className="jump-latest" aria-label={uiText(en.jump_to_latest_message)}
              title={uiText(en.jump_to_latest_message)} onClick={jumpToLatest}><Icon name="down" size={16}/>{uiText(en.latest)}</button>}
            {thread?.workspaceId && mode === 'act' && !approval && !visiblePending && allowed.offers.includes(thread.workspaceId) && accessOf(thread.options, fullAccess.has(thread.id)) === 'ask'
              && <EditOffer accept={() => void changeAccess(thread.id, 'edit')}
                dismiss={() => void window.orbit.dismissEditOffer(thread.id).then(result => { if (!result.ok) setStatus(result.error); }).catch(() => undefined)}/>}
            {thread && !pending && !approval && (cutOff || (contextPercent(thread.usedTokens, contextLimit) ?? 0) >= contextNearlyFull)
              && <ContextFull loaded={cutOff ? loadedContext : undefined} summarize={() => void summarizeOlder()} apart={thread.temporary ? undefined : () => void summarizeOlder(true)}/>}
            {status && <><ErrorNote error={status}/><SettingLink error={status} open={() => setView('settings')}/></>}
            {refusal && refusal.id === thread?.id && !visiblePending && <Suspense fallback={null}><RewindRefused refusal={refusal.refused}
              branch={thread.temporary ? undefined : () => void branchFrom(refusal.message)} dismiss={() => { setRefusal(undefined); focusComposer(); }}/></Suspense>}
            {voice.error && <VoiceNotice error={voice.error}/>}
            {thread?.goal && mode === 'act' && planText === undefined && <Suspense fallback={null}><GoalRow key={thread.id} thread={thread} goal={thread.goal} run={visiblePending ? stream.current : undefined}
              stop={() => void window.orbit.stop(thread.id)} resume={() => void submit(uiText(en.goal_continue), false, undefined, true)}
              change={text => window.orbit.setGoal(thread.id, text).then(result => {
                if (result.ok) setData(previous => ({ ...previous, threads: previous.threads.map(item => item.id === thread.id ? { ...item, goal: result.value } : item) }));
                else setStatus(result.error);
                return result.ok;
              })}/></Suspense>}
            {lineNeeded.current && <Suspense fallback={null}><WorkingLine run={visiblePending && comparing !== thread?.id ? stream.current : undefined} stop={() => void window.orbit.stop(pending!)}/></Suspense>}
            {thread && queueNeeded.current && <Suspense fallback={null}><QueueStrip key={thread.id} queue={thread} phone={phoneHere} edit={takeBack} remove={text => void changeQueue(thread.id, 'remove', text)}
              sendNow={approval ? undefined : text => void changeQueue(thread.id, 'now', text)}/></Suspense>}
            {openingPrivate ? <div className="composer" aria-busy="true"><textarea id="message-box" ref={compose} autoFocus rows={1} maxLength={64000}
              aria-label={uiText(en.message_orbit_temporary)} placeholder={uiText(en.message_orbit_temporary)} defaultValue={privateText.current}
              onChange={event => { privateText.current = event.currentTarget.value; }}
              onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) event.preventDefault(); }}/>
            </div> : <form className="composer" onSubmit={event => { event.preventDefault(); if (busyHere) queueDraft(false); else void submit(); }}>
              {token && <ComposerMenu label={token.kind === 'command' ? uiText(en.commands) : uiText(en.files_and_folders)} options={menuOptions} selected={menuSelected}
                empty={token.kind === 'command' ? uiText(en.composer_no_commands, token.query) : uiText(mentionFiles === undefined ? en.composer_reading_folder : mentionFiles ? en.composer_no_matching_files : en.composer_failed_folder)}
                problem={token.kind === 'command' ? skillProblem : undefined} choose={chooseMenu} hover={setMenuIndex}/>}
              {promptMenu && <div className="prompt-popover flyout" role="group" aria-label={uiText(en.saved_prompts)} onKeyDown={event => {
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPromptMenu(false); compose.current?.focus(); return; }
                moveFocus(event);
              }}>{data.prompts.map(prompt => <button type="button" key={prompt.text} onClick={() => { setDraft(prompt.text); setPromptMenu(false); compose.current?.focus(); }}><strong>{prompt.title}</strong></button>)}<button type="button" onClick={() => { setPromptMenu(false); setView('library'); }}>{uiText(en.open_prompt_library)}</button></div>}
              {!visiblePending && <AttachmentList rows={uploadDraft.rows} remove={uploadDraft.remove} removeMany={uploadDraft.removeMany}
                retry={key => void uploadDraft.retry(key, thread?.id)} open={file => void showUpload(file)}/>}
              {photoDraft && uploadDraft.files.length <= maxDraftUploads
                && <Suspense fallback={null}><ScreenshotPresets draft={draft} setDraft={applyPreset}/></Suspense>}
              {!visiblePending && !uploadDraft.reading && reviewFiles && (photoDraft && destination && uploadDraft.files.length > maxDraftUploads
                ? <Suspense fallback={null}><PhotoBatches chat={thread?.id} question={draft} setQuestion={applyPreset} files={uploadDraft.files}
                    connection={destination} note={reviewFiles.note} send={review => void submit(undefined, false, review)}/></Suspense>
                : <UploadReview review={reviewFiles} confirmed={!needsConsent} change={confirmUpload}/>)}
              {attachments.length > 0 && <div className="attached">{attachments.map(file => <button type="button" key={file} aria-label={uiText(en.flow_copy_27, file)} title={uiText(en.flow_copy_27, file)} onClick={() => setAttachments(current => current.filter(item => item !== file))}><Icon name="file" size={14}/>{file}<Icon name="close" size={12}/></button>)}</div>}
              {voice.recording ? <VoiceDraft recording={voice.recording}/> : <textarea ref={compose} value={draft} onChange={event => { setDraft(event.target.value); setCursor(event.target.selectionStart); setMenuClosed(undefined); voice.clearError(); }} onKeyDown={composerKey}
                onSelect={event => setCursor(event.currentTarget.selectionStart)} aria-autocomplete="list"
                aria-controls={token ? composerMenuId : undefined} aria-activedescendant={token && menuOptions.length ? optionId(menuSelected) : undefined} placeholder={thread?.temporary ? uiText(en.message_orbit_temporary) : inTask ? uiText(en.describe_the_work_type_for_commands_or_for_files) : project ? uiText(en.project_composer_placeholder, project.name) : uiText(en.message_orbit)}
                id="message-box" aria-label={uiText(en.message_orbit)} rows={1} maxLength={64000}/>}
              {voice.recording ? <VoiceToolbar recording={voice.recording} stop={voice.stop}/> : <div className="composer-actions">
                <div className="composer-tools">
                  <div className="add-menu" onKeyDown={event => {
                    if (!addOpen) return;
                    if (event.key === 'Escape') {
                      event.preventDefault(); event.stopPropagation(); setAddOpen(false);
                      event.currentTarget.querySelector<HTMLButtonElement>('.add-button')?.focus();
                      keepRestoredFocus();
                      return;
                    }
                    moveFocus(event);
                  }}>
                    <button type="button" className="add-button icon-plain" aria-label={uiText(en.add_to_message)} title={uiText(en.add_to_message)}
                      aria-expanded={addOpen} onClick={() => setAddOpen(value => !value)}><Icon name="plus" size={18}/></button>
                    {addOpen && <div className="flyout">
                      <button type="button" aria-keyshortcuts={ariaKeys('attach')} onClick={pickFiles}>{uiText(en.add_photos_and_files)}<kbd aria-hidden="true">{keysOf('attach')}</kbd></button>
                      {mode !== 'chat' && <button type="button" disabled={!thread?.workspace} onClick={() => {
                        setAddOpen(false); void showFiles();
                      }}>{uiText(en.add_from_workspace)}</button>}
                      {mode === 'chat' && <button type="button" onClick={() => { setAddOpen(false); void runCommand('picture', ''); }}>{uiText(en.picture_title)}</button>}
                      <button type="button" onClick={() => { setAddOpen(false); setView('library'); }}>{uiText(en.use_a_prompt)}</button>
                    </div>}
                  </div>
                  <ModeChips mode={mode} folder={Boolean(thread?.workspace)} access={accessOf(thread?.options, Boolean(thread && fullAccess.has(thread.id)))}
                    busy={Boolean(pending || approval)} setMode={next => void changeMode(next)}
                    setAccess={next => { if (next === 'full') setConfirmFull(thread!.id); else void changeAccess(thread!.id, next); }}/>
                </div>
                <div className="composer-right">
                  <ContextRing used={thread?.usedTokens} limit={contextLimit}
                    onSummarize={thread && !pending && !approval ? () => void summarizeOlder() : undefined}/>
                  {voiceEnabled(voice.count) && <button type="button" className="icon-plain" aria-label={uiText(en.voice_typing)}
                    title={uiText(en.voice_typing)} aria-keyshortcuts={ariaKeys('voice')} disabled={Boolean(pending || approval || phoneHere)}
                    onClick={() => { setAddOpen(false); setPromptMenu(false); void voice.toggle(); }}><Icon name="microphone" size={18}/></button>}
                  {visiblePending || recovering || phoneHere ? <button type="button" className="send-button" aria-label={uiText(en.stop)} title={uiText(en.stop)} aria-keyshortcuts={ariaKeys('escape')} onClick={() => void window.orbit.stop(visiblePending ? pending! : thread!.id)}><Icon name="stop" size={17}/></button> : <button className="send-button" aria-label={uiText(en.send_message)} title={uiText(en.send_message)} disabled={(!draft.trim() && !uploadDraft.files.length) || needsConsent || uploadDraft.reading || Boolean(pending || keeping) || (mode !== 'chat' && !thread?.workspace)}><Icon name="send"/></button>}
                </div>
              </div>}
            </form>}<div className="composer-caption">{destination?.webSearch ? uiText(en.setup_copy_0, destination.name) : data.vimKeys && vim.mode === 'normal' ? uiText(en.normal_mode_press_i_to_type) : busyHere ? uiText(en.queue_hint, keysOf('send-now')) : pending ? uiText(en.queue_other_chat) : hosted && connection ? uiText(en.setup_copy_1, connection.name, connection.name) : null}</div>
          </div></div>
          {(files || preview) && <aside className="side-panel" ref={previewEntry} aria-label={uiText(en.workspace_file_preview)}><div className="panel-heading"><h2>{preview?.title ?? uiText(en.workspace_files)}</h2><button className="icon-plain" aria-label={uiText(en.close_preview)} title={uiText(en.close_preview)} onClick={() => { setFiles(undefined); setPreview(undefined); }}><Icon name="close" size={16}/></button></div>{preview ? <>{preview.rich ? <div className="markdown side-review scroll"><RenderMessage text={preview.text}/></div> : <pre className="scroll">{preview.text}</pre>}{files && <div className="approval-actions"><button className="secondary" onClick={() => setPreview(undefined)}>{uiText(en.back_to_files)}</button><button className="primary" disabled={attachments.length >= 4 || attachments.includes(preview.title)} onClick={() => { setAttachments(current => [...current, preview.title]); setPreview(undefined); setFiles(undefined); }}>{uiText(en.attach)}</button></div>}</> : <div className="panel-files scroll">{files?.map(item => <button key={item.path} onClick={() => void showFile(item.path)}><Icon name="file" size={16}/>{item.path}</button>)}{!files?.length && <p className="muted">{uiText(en.no_files_to_preview)}</p>}</div>}</aside>}
          {canvas && versions.length > 0 && <Suspense fallback={null}><Canvas key={canvas.key} versions={versions} selected={canvasIndex}
            change={index => setCanvas(versions[index])} close={() => setCanvas(undefined)}
            save={(text, document) => void saveCode(text, document)} make={makeDocument}
            savedSource={thread?.artifactEdits?.[canvas.key]} saveEdit={saveCanvasEdit}
            unsavedSource={thread ? canvasDrafts.current.get(thread.id + ':' + canvas.key) : undefined}
            saveDraft={source => {
              if (!thread) return;
              const key = thread.id + ':' + canvas.key;
              if (source === undefined) canvasDrafts.current.delete(key);
              else canvasDrafts.current.set(key, source);
            }}
            resize={resizeCanvas} storeWidth={rememberCanvasWidth}/></Suspense>}
          {diffOpen === 'work' && thread && <aside className="side-panel diff-panel" ref={reviewEntry} aria-label={uiText(en.change_review)}><div className="panel-heading"><h2>{uiText(en.review_changes)}</h2><button className="icon-plain" aria-label={uiText(en.close_review_panel)} title={uiText(en.close_review_panel)} onClick={() => setDiffOpen(false)}><Icon name="close" size={16}/></button></div><Suspense fallback={null}><ChangeReview key={thread.id} thread={thread}
            busy={Boolean(pending || approval || phoneHere)} undone={record} restore={step => { setDiffOpen(false); void restore(step); }} send={text => void submit(text, false, undefined, true)}/></Suspense></aside>}
          {diffOpen === 'approval' && previewChanges && <aside className="side-panel diff-panel" ref={reviewEntry} aria-label={uiText(en.change_review)}><div className="panel-heading"><h2>{uiText(en.review_changes)}</h2><button className="icon-plain" aria-label={uiText(en.close_review_panel)} title={uiText(en.close_review_panel)} onClick={() => setDiffOpen(false)}><Icon name="close" size={16}/></button></div><div className="scroll">{previewChanges.length ? <ChangePreview changes={previewChanges}/> : <p role="status">{uiText(en.no_changes_selected)}</p>}</div></aside>}
        </>}
      </main>
    </div>
    {picture && <Suspense fallback={null}><Pictures draft={picture} connections={data.connections} active={connection?.id}
      make={makePicture} close={() => setPicture(undefined)}/></Suspense>}
    {relayReview && view === 'thread' && active === relayReview.chat && <Suspense fallback={null}>
      <RelayDialog key={relayReview.token} review={relayReview} answer={(token, approve) => {
        void window.orbit.relayDecision(token, approve).catch(() => setStatus(uiText(en.review_copy_22)));
      }}/>
    </Suspense>}
    {whatsNew && <Suspense fallback={null}><WhatsNew carriedSettings={upgradedCleanly} close={closeWhatsNew}/></Suspense>}
    {dropping && <DropOverlay/>}
    {viewImage && !saveProposal && <Suspense fallback={null}><ImageViewer file={viewImage} close={() => setViewImage(undefined)} save={() => void saveImage()}/></Suspense>}
    {saveProposal && <div className="overlay" onKeyDown={keepDialogFocus}><section className="modal" role="dialog" aria-modal="true" aria-label={uiText(en.save_this_file)}><h2>{uiText(en.save_this_file)}</h2><p className="path-text">{saveProposal.path}</p><div className="form-actions"><button type="button" className="secondary" onClick={() => void decideSave(false)}>{uiText(en.cancel)}</button><button type="button" className="primary" onClick={() => void decideSave(true)}>{uiText(en.save)}</button></div></section></div>}
    {memoryDraft !== undefined && <div className="overlay" onKeyDown={keepDialogFocus}><form className="modal" role="dialog" aria-modal="true" aria-label={uiText(en.remember_this)}
      onSubmit={event => { event.preventDefault(); void remember(); }}>
      <h2>{uiText(en.remember_this)}</h2>
      <p className="muted memory-help" id="memory-help">{uiText(en.orbit_uses_this_in_every_chat_keep_the_part)}</p>
      <textarea aria-label={uiText(en.memory)} aria-describedby="memory-help memory-count" rows={5} maxLength={300} value={memoryDraft}
        onChange={event => setMemoryDraft(event.target.value)}/>
      <small className="muted memory-count" id="memory-count">{uiText(en.of_300_characters, memoryDraft.length)}</small>
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setMemoryDraft(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={!memoryDraft.trim()}>{uiText(en.save)}</button></div>
    </form></div>}
    {taskDialog && <div className="overlay" onKeyDown={keepDialogFocus}><form className="modal" role="dialog" aria-modal="true" aria-label={uiText(en.rename_chat)} onSubmit={event => { event.preventDefault(); void renameChat(); }}>
      <h2>{uiText(en.rename_chat)}</h2><label className="feedback">{uiText(en.title)}<input value={titleDraft} maxLength={100} onChange={event => setTitleDraft(event.target.value)}/></label>
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setTaskDialog(undefined)}>{uiText(en.cancel)}</button><button className="primary" disabled={!titleDraft.trim()}>{uiText(en.rename)}</button></div>
    </form></div>}
    {projectDialog && <div className="overlay" onKeyDown={keepDialogFocus}><form className="modal" role="dialog" aria-modal="true"
      aria-label={projectDialog === 'new' ? uiText(en.new_project) : uiText(en.delete_project_493a27)} onSubmit={event => { event.preventDefault(); void manageProject(); }}>
      <h2>{projectDialog === 'new' ? uiText(en.new_project) : uiText(en.delete_project_493a27)}</h2>
      {projectDialog === 'new' ? <><label className="feedback">{uiText(en.name)}<input value={newProjectName} onChange={event => setNewProjectName(event.target.value)}
        maxLength={100}/></label><Suspense fallback={null}><ProjectColors value={newProjectColor} change={setNewProjectColor}/></Suspense></> : <p className="muted">{uiText(en.its_chats_stay_in_your_chat_list)}</p>}
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setProjectDialog(undefined)}>{uiText(en.cancel)}</button>
        <button className={'primary' + (projectDialog === 'delete' ? ' destructive' : '')}
          disabled={projectDialog === 'new' && !newProjectName.trim()}>{projectDialog === 'new' ? uiText(en.create) : uiText(en.msg_delete)}</button>
      </div>
    </form></div>}
    {paletteOpen && <Suspense fallback={<div className="overlay instant"><p className="modal muted" role="status">{uiText(en.opening_search)}</p></div>}>
      <Palette actions={actions()} renameChat={id => { const chat = data.threads.find(item => item.id === id); if (chat) openRename(chat); }} resume={typeof paletteOpen === 'object' ? paletteOpen.resume : undefined} chats={data.threads} openChat={openChatMatch} close={() => setPaletteOpen(false)}/>
    </Suspense>}
    {controlsOpen && thread && <Suspense fallback={null}><TaskControls key={thread.id} thread={thread} reads={!!data.approveReads} connection={connection}
      save={record} close={() => setControlsOpen(false)}/></Suspense>}
    {confirmFull && <FullAccessDialog cancel={() => setConfirmFull(undefined)} allow={() => { setConfirmFull(undefined); void changeAccess(confirmFull, 'full'); }}/>}
    {shortcutsOpen && <Suspense fallback={null}><ShortcutsSheet close={() => setShortcutsOpen(false)}/></Suspense>}
    {called && !toast && <div className="toast called" role="status"><span><b>{called.title}</b> {called.body}</span>
      <button type="button" onClick={() => openNotice.current(called.target)}>{uiText(en.profile_open)}</button>
      <button type="button" className="called-close" aria-label={uiText(en.dismiss)} title={uiText(en.dismiss)} onClick={() => setCalled(undefined)}><Icon name="close" size={16}/></button></div>}
    {toast && <div className="toast" role="status">{toast.text}
      {toast.action && <button type="button" onClick={() => { toast.action?.(); setToast(undefined); }}>{uiText(en.undo)}</button>}</div>}
  </div>;
}

const root = createRoot(document.getElementById('root')!);
const renderOrbit = () => root.render(<ErrorBoundary>{route.has('quick-ask')
  ? <Suspense fallback={null}><QuickPanel/></Suspense>
  : route.has('drive-companion') ? <Suspense fallback={null}><DriveCompanion pill={route.get('drive-companion') === 'pill'}/></Suspense> : <App/>}</ErrorBoundary>);

void startLocale().catch(() => {}).then(() => {
  subscribeLocale(renderOrbit);
  renderOrbit();
  // Not needed for the first picture, so it loads after it.
  void import('./tooltip').then(({ startTooltips }) => startTooltips()).catch(() => {});
  void import('./menu-side').then(({ startMenuSides }) => startMenuSides()).catch(() => {});
});
