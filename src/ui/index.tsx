import { WhatsNew } from './whats-new';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { numberedPlan, uploadAccept, type Attachment, type PhoneHealth, type AppData, type Connection, type StreamEvent, type Thread, type ToolStep } from '../shared';
import { Icon, Mark, OrbitIndicator, RenderMessage, ThoughtLine } from './visuals';
import { groupChats } from './groups';
import { ModelMenu } from './model-menu';
import { EmptyChat } from './empty-chat';
import { shouldShowJumpToLatest } from './chat-scroll';
import { clampSidebarWidth, SIDEBAR_DEFAULT } from './sidebar-width';
import { DraftCache, draftSlot } from './draft-cache';
import { AttachmentList, DropOverlay, ImageViewer, SentAttachments, useUploads } from './uploads';
import { BranchArrows, CopyMessage, RetryMenu } from './message-actions';
import { ComparisonView } from './comparison-view';
import { localVoice, speakable } from './speech';
import { siblingsOf, treeOf } from '../tree';
import type { CreateChatOptions, Message, Project, ProjectColor, Reply } from '../shared';
import { chatMarkdown } from '../chat-export';
import type { ChatMatch } from './chat-search';
import { ProjectColors, ProjectPage } from './projects';
import { ContextRing, StepStatus } from './utility-panels';
import { WorkActivity } from './work-activity';
import { canvasVersions, codeCanvases, latestCanvas, replyCanvas, type CanvasItem } from './canvas-content';
import { ChangePreview } from './diff';
import { RiskList, SummaryNotice, TodoPanel } from './agent-panels';
import { ComposerMenu, commandOptions, composerMenuId, helpText, optionId, pathOptions } from './composer-menu';
import { builtInCommands, composerToken, expandCommand, initPrompt, matchCommands, parseSlash, rankPaths, type SlashCommand } from '../composer';
import { Library, Phone, phoneDot } from './library';
import { Palette, type PaletteAction } from './palette';
import { Onboarding } from './onboarding';
import { shortcut } from './shortcuts';
import { useVoiceInput, VoiceDraft, VoiceNotice, VoiceToolbar, voiceEnabled } from './voice-input';
import './theme.css';

const QuickPanel = lazy(() => import('./quick-panel'));
const Settings = lazy(() => import('./settings'));
const Canvas = lazy(() => import('./canvas').then(({ Canvas }) => ({ default: Canvas })));
const ShortcutsSheet = lazy(() => import('./shortcuts-sheet'));

const blankData: AppData = { theme: 'system', firstRun: false, connections: [], threads: [], prompts: [], personas: [] };
const fixture = new URLSearchParams(location.search).get('fixture');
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
  const [history, setHistory] = useState<{ id: string; count: number }>();
  const [searchTarget, setSearchTarget] = useState<{ threadId: string; messageId: string }>();
  const pendingSearchFocus = useRef<{ threadId: string; messageId: string }>();
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const historyAnchor = useRef<{ top: number; height: number }>();
  const [narrowSidebar, setNarrowSidebar] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>();
  const sidebarResize = useRef<{ x: number; width: number }>();
  const liveSidebarWidth = useRef<number>();
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 520px)').matches);
  const [active, setActive] = useState<string>();
  const [view, setView] = useState<'thread' | 'settings' | 'library' | 'phone'>(fixture === 'settings-appearance' ? 'settings' : fixture === 'settings' || fixture === 'library' || fixture === 'phone' ? fixture : fixture === 'personas' || fixture === 'backups' ? 'library' : 'thread');
  const [draft, setDraft] = useState('');
  const drafts = useRef(new DraftCache());
  const activeThreadRef = useRef<string>();
  useEffect(() => { activeThreadRef.current = active; }, [active]);
  const [phoneHealth, setPhoneHealth] = useState<PhoneHealth>();
  const [modelOpen, setModelOpen] = useState(false);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState<string>();
  const [waitingForModel, setWaitingForModel] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [streamThinking, setStreamThinking] = useState('');
  const [outgoing, setOutgoing] = useState('');
  const [saveProposal, setSaveProposal] = useState<{ id: string; path: string }>();
  const [files, setFiles] = useState<{ path: string; kind: string }[]>();
  const [preview, setPreview] = useState<{ title: string; text: string }>();
  const [attachments, setAttachments] = useState<string[]>([]);
  const [outgoingFiles, setOutgoingFiles] = useState<Attachment[]>([]);
  const [viewImage, setViewImage] = useState<Attachment>();
  const [dropping, setDropping] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const uploadDraft = useUploads();
  const [feedback, setFeedback] = useState<string>();
  const [riskConfirm, setRiskConfirm] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [taskDialog, setTaskDialog] = useState<'rename' | 'delete'>();
  const [titleDraft, setTitleDraft] = useState('');
  const [managedId, setManagedId] = useState<string>();
  const [editingMessage, setEditingMessage] = useState<{ id: string; text: string }>();
  const [branchPreview, setBranchPreview] = useState<{ threadId: string; index: number }>();
  const [comparison, setComparison] = useState<Comparison>();
  const [comparing, setComparing] = useState<string>();
  const [keeping, setKeeping] = useState(false);
  const [reading, setReading] = useState<string>();
  const [memoryDraft, setMemoryDraft] = useState<string>();
  const [openProjectId, setOpenProjectId] = useState<string>();
  const [projectDialog, setProjectDialog] = useState<'new' | 'delete'>();
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectColor, setNewProjectColor] = useState<ProjectColor>('stone');
  const [moveChat, setMoveChat] = useState<string>();
  const [toast, setToast] = useState<{ text: string; action?: () => void }>();
  const [canvas, setCanvas] = useState<CanvasItem>();
  const canvasDrafts = useRef(new Map<string, string>()); // session-only until Save; never persisted by autosave
  const [canvasWidth, setCanvasWidth] = useState<number>();
  const canvasResize = useRef<number>();
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 1099px)').matches);
  const [commandOutput, setCommandOutput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [promptMenu, setPromptMenu] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState<string>();
  const [slashCommands, setSlashCommands] = useState<SlashCommand[]>([]);
  const [mentionFiles, setMentionFiles] = useState<{ threadId: string; items: { path: string; kind: string }[] }>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const compose = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const stream = useRef({ frame: 0, text: '', thinking: '', threadId: '' });
  const thread = data.threads.find(item => item.id === active);
  const connection = data.connections.find(item => item.id === (thread?.model ? thread.connectionId : data.activeConnection));
  const managed = data.threads.find(item => item.id === managedId);
  const project = data.projects?.find(item => item.id === (thread ? thread.projectId : openProjectId));
  const activeTree = thread ? treeOf(thread) : undefined;
  const openComparison = comparison && comparison.threadId === thread?.id && view === 'thread' ? comparison : undefined;
  const candidate = openComparison?.candidateId ? activeTree?.nodes[openComparison.candidateId] : undefined;

  useEffect(() => {
    setComparison(current => current?.threadId === active && view === 'thread' ? current : undefined);
  }, [active, view]);
  const visibleMessages = branchPreview && branchPreview.threadId === thread?.id
    ? thread.messages.slice(0, branchPreview.index) : thread?.messages ?? [];
  const historyCount = history?.id === active ? history?.count ?? 60 : 60;
  const historyStart = thread?.mode === 'chat' ? Math.max(0, visibleMessages.length - historyCount) : 0;
  const paintedMessages = historyStart ? visibleMessages.slice(historyStart) : visibleMessages;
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
  const saveReplyCode = useCallback((text: string) => void saveCode(text), []);
  const showReplyCanvas = useCallback((item: CanvasItem) => openCanvas(item), []);
  function jumpToLatest() {
    const element = log.current;
    if (!element) return;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
    setShowJumpToLatest(false);
  }
  function showOlder() {
    const element = log.current;
    if (!active || !element || !historyStart || historyAnchor.current) return;
    historyAnchor.current = { top: element.scrollTop, height: element.scrollHeight };
    setHistory({ id: active, count: historyCount + 60 });
  }
  useLayoutEffect(() => {
    if (historyAnchor.current && log.current) {
      const { top, height } = historyAnchor.current;
      log.current.scrollTop = top + Math.max(0, log.current.scrollHeight - height);
    }
    historyAnchor.current = undefined;
  }, [historyStart, active]);
  useLayoutEffect(() => {
    if (visibleMessages.length > 60 && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [active]);
  useEffect(() => {
    const width = matchMedia('(max-width: 520px)');
    const changed = () => { setNarrow(width.matches); setNarrowSidebar(false); };
    width.addEventListener('change', changed);
    return () => width.removeEventListener('change', changed);
  }, []);
  const currentCanvas = useMemo(() => latestCanvas(thread?.messages ?? []), [thread?.messages]);
  const versions = useMemo(() => canvas ? canvasVersions(thread?.messages ?? [], canvas) : [], [canvas, thread?.messages]);
  const canvasIndex = canvas ? Math.max(0, versions.findIndex(item => item.source === canvas.source)) : 0;
  useEffect(() => {
    const width = matchMedia('(max-width: 1099px)');
    const changed = () => setCompact(width.matches);
    width.addEventListener('change', changed);
    return () => width.removeEventListener('change', changed);
  }, []);
  useEffect(() => { if (view !== 'thread') setCanvas(undefined); }, [view]);
  const visiblePending = Boolean(pending && pending === active);
  const mode = thread?.mode ?? 'chat';
  const approval = thread?.steps?.find(step => step.status === 'pending');
  const voice = useVoiceInput(!opening && !setup && !loadError && view === 'thread', active ?? '', draft, setDraft,
    () => requestAnimationFrame(() => {
      const input = compose.current;
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }));
  const inTask = Boolean(thread && thread.mode !== 'chat' && thread.workspace);
  const rawToken = voice.recording || editingMessage ? undefined : composerToken(draft, Math.min(cursor, draft.length));
  const token = rawToken && (rawToken.kind === 'command' || inTask) && menuClosed !== rawToken.kind + ':' + rawToken.start + ':' + draft.slice(0, rawToken.start) ? rawToken : undefined;
  const menuCommands = token?.kind === 'command' ? matchCommands(token.query, [...builtInCommands, ...slashCommands], inTask) : [];
  const menuPaths = token?.kind === 'mention' && mentionFiles?.threadId === thread?.id ? rankPaths(token.query, mentionFiles?.items ?? []) : [];
  const menuOptions = token?.kind === 'command' ? commandOptions(menuCommands) : pathOptions(menuPaths);
  const menuSelected = Math.min(menuIndex, Math.max(0, menuOptions.length - 1));
  useEffect(() => {
    if (token?.kind !== 'command') return;
    let live = true;
    void window.orbit.commands(thread?.id).then(result => { if (live && result.ok) setSlashCommands(result.value); });
    return () => { live = false; };
  }, [token?.kind, thread?.id]);
  useEffect(() => {
    const id = thread?.id;
    if (token?.kind !== 'mention' || !id) return;
    let live = true;
    void window.orbit.files(id, true).then(result => { if (live && result.ok) setMentionFiles({ threadId: id, items: result.value }); });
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
  const planReady = mode === 'plan' && !approval && !visiblePending && thread?.messages.some(message => message.role === 'assistant' && message.status === 'done' && numberedPlan(message.text));

  useEffect(() => {
    let alive = true;
    void window.orbit.initial().then(result => {
      if (!alive) return;
      setOpening(false);
      if (!result.ok) { setLoadError(result.error); return; }
      setData(result.value);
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
      if (fixture === 'canvas-code' || fixture === 'canvas-preview') setActive('fixture-canvas');
      if (fixture === 'temporary') setActive('fixture-temp');
      if (fixture === 'project') setOpenProjectId('field-study');
      if (fixture === 'plan-act') setActive('fixture-act');
      if (fixture === 'agent-task') setActive('fixture-agent');
      if (fixture === 'composer-menu') setActive('fixture-act');
      if (fixture === 'task-empty') setActive('fixture-empty');
      if (fixture === 'plan' || fixture === 'file-preview') setActive('fixture-plan');
      if (fixture === 'act' || fixture === 'diff' || fixture === 'a11y-review') setActive('fixture-act');
      if (fixture === 'diff') setDiffOpen(true);
      if (fixture === 'command' || fixture === 'blocked-command') setActive('fixture-' + fixture);
      if (fixture === 'file-preview') setPreview({ title: 'docs/onboarding.md', text: '1: # Onboarding\n2: \n3: Choose a model source.\n4: Connect and test.\n5: Start a chat.' });
    }).catch(() => {
      if (alive) { setOpening(false); setLoadError('Orbit could not open its local data.'); }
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
      if (event.waiting !== undefined || event.done) setWaitingForModel(event.waiting === true);
      stream.current.text += event.delta ?? '';
      stream.current.thinking += event.thinking ?? '';
      if (!stream.current.frame) stream.current.frame = requestAnimationFrame(() => {
        stream.current.frame = 0;
        setStreamText(stream.current.text);
        setStreamThinking(stream.current.thinking);
      });
    });
    const unsubscribeCommand = window.orbit.onCommand(event => {
      if (stream.current.threadId === event.threadId) setCommandOutput(output => output + event.delta);
    });
    // Work a paired phone starts or approves shows up here as well.
    const phoneThread = window.orbit.onThread(chat => record(chat));
    const phoneState = () => void window.orbit.phoneStatus().then(result => { if (result.ok) setPhoneHealth(phoneDot(result.value)); });
    phoneState();
    const phoneChange = window.orbit.onPhone(phoneState);
    return () => { quickChat(); unsubscribe(); unsubscribeCommand(); phoneThread(); phoneChange(); if (stream.current.frame) cancelAnimationFrame(stream.current.frame); };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = data.theme;
    root.dataset.accent = data.accent ?? 'sun';
    root.dataset.readingFont = data.readingFont ?? 'sans';
  }, [data.theme, data.accent, data.readingFont]);
  useEffect(() => {
    if (log.current && log.current.scrollHeight - log.current.scrollTop - log.current.clientHeight < 160) {
      log.current.scrollTop = log.current.scrollHeight;
    }
  }, [streamText, thread?.messages.length, active]);

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(undefined), 3000);
    return () => clearTimeout(timeout);
  }, [toast]);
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
      setDraft('');
      setActive(undefined);
    }
  }, [activeTemporary, active, view]);

  function switchDraft(nextThreadId?: string, nextProjectId?: string, discardCurrent = false) {
    const current = draftSlot(active, openProjectId);
    if (discardCurrent || thread?.temporary) drafts.current.discard(current);
    else drafts.current.save(current, draft);
    activeThreadRef.current = nextThreadId;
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
    const result = await window.orbit.create(type, options);
    if (!result.ok) { setStatus(result.error); return; }
    record(result.value, true);
    switchDraft(result.value.id, result.value.projectId, keepUploads);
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
  async function summarizeOlder() {
    if (!thread || pending) return;
    const target = thread.id;
    setOutgoing(''); setOutgoingFiles([]); setStreamText(''); setPending(target);
    setStatus('Summarizing older messages');
    const result = await window.orbit.compact(target);
    setPending(undefined);
    if (result.ok) { record(result.value); setStatus('Older messages summarized'); }
    else setStatus(result.error);
  }
  async function submit(text = draft) {
    let value = text.trim();
    const uploads = uploadDraft.files;
    if ((!value && !uploads.length) || pending || approval || uploadDraft.reading || keeping || voice.recording) return;
    const slash = parseSlash(value);
    if (slash) {
      if (builtInCommands.some(command => command.name === slash.name)) {
        if (text === draft) setDraft('');
        await runCommand(slash.name, slash.args);
        return;
      }
      let custom = slashCommands.find(command => command.name === slash.name);
      if (!custom) {
        const listed = await window.orbit.commands(thread?.id);
        if (listed.ok) { setSlashCommands(listed.value); custom = listed.value.find(command => command.name === slash.name); }
      }
      // An unknown name is sent as ordinary text, so a message can still start with a slash.
      if (custom?.body) value = expandCommand(custom.body, slash.args).trim();
    }
    setComparison(undefined);
    if (!connection) { setStatus('Choose a model connection to start chatting.'); setView('settings'); return; }
    const target = thread ?? await newThread('chat', true, { projectId: project?.id });
    if (!target) return;
    stream.current.threadId = target.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    drafts.current.discard(draftSlot(target.id, target.projectId));
    setOutgoing(value); setOutgoingFiles(uploads); setStreamText(''); setDraft(''); setStatus(''); setPending(target.id);
    const result = await window.orbit.send(target.id, value, { workspaceFiles: attachments, uploads: uploads.map(file => file.id) });
    if (result.ok) { record(result.value); setAttachments([]); uploadDraft.clear(false); }
    else {
      drafts.current.save(draftSlot(target.id, target.projectId), value);
      if (activeThreadRef.current === target.id) { setStatus(result.error); setDraft(value); }
    }
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPending(undefined); setOutgoing(''); setOutgoingFiles([]); setStreamText('');
  }
  async function choose(id: string, model: string) {
    const chat = thread?.mode === 'chat' ? thread : undefined;
    const result = await window.orbit.setModel(id, model, chat?.id);
    if (result.ok && chat) record({ ...chat, connectionId: id, model });
    else if (result.ok) setData(previous => ({ ...previous, activeConnection: id,
      connections: previous.connections.map(item => item.id === id ? { ...item, model } : item),
    }));
    else setStatus(result.error);
    setModelOpen(false);
  }
  async function toggleSidebar() {
    if (narrow) { setNarrowSidebar(previous => !previous); return; }
    if (!data.sidebarCollapsed && canvas && compact) { setCanvas(undefined); return; }
    const value = !data.sidebarCollapsed;
    const result = await window.orbit.setSidebarCollapsed(value);
    if (result.ok) setData(previous => ({ ...previous, sidebarCollapsed: value }));
    else setStatus(result.error);
  }
  function finishSetup(candidate?: Connection) {
    setData(previous => candidate ? {
      ...previous, firstRun: false, activeConnection: candidate.id,
      connections: [...previous.connections.filter(item => item.id !== candidate.id), candidate],
    } : { ...previous, firstRun: false });
    setSetup(false);
    setView('thread');
  }
  function composerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (shortcut(event.nativeEvent) === 'edit-last' && !draft && !pending && mode === 'chat') {
      const last = [...visibleMessages].reverse().find(message => message.role === 'user');
      if (last) { event.preventDefault(); setEditingMessage({ id: last.id, text: last.text }); }
      return;
    }
    if (token && !event.nativeEvent.isComposing) {
      const count = menuOptions.length;
      if (event.key === 'ArrowDown' && count) { event.preventDefault(); setMenuIndex((menuSelected + 1) % count); return; }
      if (event.key === 'ArrowUp' && count) { event.preventDefault(); setMenuIndex((menuSelected - 1 + count) % count); return; }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        if (count) { event.preventDefault(); chooseMenu(menuSelected); return; }
        if (event.key === 'Tab') return;
      }
      if (event.key === 'Escape') { event.preventDefault(); setMenuClosed(token.kind + ':' + token.start + ':' + draft.slice(0, token.start)); return; }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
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
    if (command.source === 'built-in' && command.name !== 'init') { setDraft(draft.slice(token.end).trimStart()); void runCommand(command.name, ''); return; }
    if (command.name === 'init') { setDraft(''); void runCommand('init', ''); return; }
    const next = '/' + command.name + ' ' + draft.slice(token.end).trimStart();
    setDraft(next);
    placeCursor(command.name.length + 2);
  }
  /** Runs a built-in command. Returns false when the name is not a built-in. */
  async function runCommand(name: string, args: string) {
    setPromptMenu(false);
    if (name === 'compact') { await summarizeOlder(); return true; }
    if (name === 'init') {
      if (!inTask) { setStatus('Open a folder in a Plan or Act task first, then use /init.'); return true; }
      await submit(initPrompt + (args ? '\n\nAlso: ' + args : ''));
      return true;
    }
    if (name === 'new') { await newThread(mode === 'chat' ? 'chat' : 'plan', false, { projectId: project?.id }); return true; }
    if (name === 'plan') { await newThread('plan'); return true; }
    if (name === 'model') { setModelOpen(true); return true; }
    if (name === 'files') { if (inTask) await showFiles(); else setStatus('Open a folder in a Plan or Act task to browse files.'); return true; }
    if (name === 'prompts') { setPromptMenu(true); return true; }
    if (name === 'help') {
      setFiles(undefined); setDiffOpen(false); setCanvas(undefined);
      setPreview({ title: 'What you can type', text: helpText(slashCommands, inTask) });
      return true;
    }
    return false;
  }
  function changeThread(id: string) {
    pendingSearchFocus.current = undefined;
    setNarrowSidebar(false);
    if (id !== active) setHistory(undefined);
    if (id !== active) uploadDraft.clear(true);
    switchDraft(id);
    setActive(id); setOpenProjectId(undefined); setView('thread'); setStatus(''); setAttachments([]); setFiles(undefined);
    setPreview(undefined); setFeedback(undefined); setDiffOpen(false); setViewImage(undefined); setCanvas(undefined);
    setEditingMessage(undefined);
    setSearchTarget(undefined);
    if (reading) { window.speechSynthesis.cancel(); setReading(undefined); }
  }
  function toggleTemporary() {
    if (thread?.temporary) {
      for (const key of canvasDrafts.current.keys()) if (key.startsWith(thread.id + ':')) canvasDrafts.current.delete(key);
      switchDraft(undefined, undefined, true);
      setActive(undefined); setOpenProjectId(undefined);
      setPreview(undefined); setViewImage(undefined); uploadDraft.clear(true);
    } else void newThread('chat', false, { temporary: true });
  }
  function showProject(value: Project) {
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
    } else if (project) {
      const result = await window.orbit.deleteProject(project.id);
      if (!result.ok) { setStatus(result.error); return; }
      setData(result.value); setOpenProjectId(undefined);
    }
    setProjectDialog(undefined);
  }
  async function changeChatFlags(item: Thread, action: 'pin' | 'archive' | 'project', value: boolean | string | null) {
    const result = await window.orbit.updateChat(item.id, action, value);
    if (!result.ok) { setStatus(result.error); return; }
    record(result.value);
    if (action === 'archive' && value === true) {
      if (active === item.id) { switchDraft(); setActive(undefined); uploadDraft.clear(true); }
      setToast({ text: 'Chat archived.', action: () => void changeChatFlags(result.value, 'archive', false) });
    }
  }
  function pickFiles() {
    if (pending) return;
    setView('thread');
    setAddOpen(false);
    fileInput.current?.click();
  }
  async function addUploads(files: readonly File[]) {
    if (!files.length || pending || opening || setup || loadError) return;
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
  async function streamBranch(message: Message, call: () => Promise<Reply<Thread>>, sent = '') {
    if (!thread || pending || approval || keeping) return;
    setComparison(undefined);
    const index = thread.messages.findIndex(turn => turn.id === message.id);
    if (index < 0) return;
    stream.current = { frame: 0, text: '', thinking: '', threadId: thread.id };
    setBranchPreview({ threadId: thread.id, index });
    setOutgoing(sent); setOutgoingFiles([]); setStreamText(''); setStreamThinking(''); setStatus(''); setPending(thread.id);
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
  function retryMessage(message: Message, style?: 'shorter' | 'longer', model?: string) {
    if (!thread) return;
    if (thread.mode !== 'chat') {
      const previous = [...visibleMessages].reverse().find(turn => turn.role === 'user');
      if (previous) void submit(previous.text);
      return;
    }
    void streamBranch(message, () => window.orbit.retryMessage(thread.id, message.id, style, model));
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
      setComparison(current => current === request ? { ...request, error: 'Orbit could not finish the reply. Try again.' } : current);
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
    } catch { setStatus('Orbit could not keep that reply. Try again.'); }
    finally { setKeeping(false); }
  }
  function startReading(message: Message) {
    const synthesis = window.speechSynthesis;
    synthesis.cancel();
    if (reading === message.id) { setReading(undefined); return; }
    const text = speakable(message.text);
    const voice = localVoice(synthesis.getVoices(), navigator.language);
    if (!voice || !text) { setReading(undefined); if (!voice) setStatus('No local voice is available.'); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const done = () => setReading(current => current === message.id ? undefined : current);
    utterance.onend = done;
    utterance.onerror = done;
    setReading(message.id);
    synthesis.speak(utterance);
  }
  useEffect(() => () => window.speechSynthesis.cancel(), []);
  async function remember() {
    if (!memoryDraft?.trim()) return;
    const result = await window.orbit.remember(memoryDraft);
    if (result.ok) {
      const item = result.value;
      setData(previous => ({ ...previous, memory: [item, ...(previous.memory ?? [])] }));
      setMemoryDraft(undefined);
      setToast({ text: 'Saved to memory' });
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
    if (!canvas || !thread) { setStatus('Open a chat artifact first.'); return false; }
    const result = await window.orbit.saveArtifactEdit(thread.id, canvas.key, source);
    if (!result.ok) { setStatus(result.error); return false; }
    const currentChatId = thread.id;
    const key = canvas.key;
    setData(previous => ({ ...previous, threads: previous.threads.map(chat =>
      chat.id === currentChatId ? { ...chat, artifactEdits: { ...chat.artifactEdits, [key]: result.value } } : chat) }));
    setToast({ text: 'Artifact copy saved in this chat' });
    return true;
  }
  async function copyCanvas(text: string) {
    const result = await window.orbit.copy(text);
    if (result.ok) setToast({ text: 'Copied' }); else setStatus(result.error);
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
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current++;
      if (!setup && !opening && !pending) setDropping(true);
    };
    const leave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDropping(false);
    };
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      void addUploads(files);
    };
    const paste = (event: ClipboardEvent) => {
      if (view !== 'thread' || setup || opening || pending || document.querySelector('[aria-modal="true"]')) return;
      const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/'));
      if (files.length) {
        event.preventDefault();
        void addUploads(files);
      } else if (document.activeElement === compose.current) {
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (text.length > 1500) {
          event.preventDefault();
          void addUploads([new File([text], 'Pasted text', { type: 'text/plain' })]);
        }
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  });
  async function chooseWorkspace() {
    if (!thread) return;
    const result = await window.orbit.chooseWorkspace(thread.id);
    if (result.ok) record(result.value); else setStatus(result.error);
  }
  async function showFiles() {
    if (!thread?.workspace) return;
    const result = await window.orbit.files(thread.id);
    if (result.ok) { setFiles(result.value); setPreview(undefined); setCanvas(undefined); } else setStatus(result.error);
  }
  async function showFile(path: string) {
    if (!thread) return;
    const result = await window.orbit.preview(thread.id, path);
    if (result.ok) setPreview({ title: path, text: result.value }); else setStatus(result.error);
  }
  async function decideTool(step: ToolStep, approved: boolean, confirmRisk = false) {
    if (!thread || pending) return;
    setRiskConfirm(false);
    stream.current.threadId = thread.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    setCommandOutput('');
    setRunningCommand(approved && step.name === 'run_command');
    setStreamText(''); setPending(thread.id); setStatus('');
    const result = await window.orbit.decideTool(thread.id, step.id, approved, feedback, confirmRisk);
    if (result.ok) record(result.value); else setStatus(result.error);
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPending(undefined); setFeedback(undefined); setStreamText(''); setDiffOpen(false); setRunningCommand(false);
  }
  async function startAct() {
    if (!thread || pending) return;
    stream.current.threadId = thread.id;
    stream.current.text = '';
    stream.current.thinking = '';
    setStreamThinking('');
    setStreamText(''); setPending(thread.id);
    const result = await window.orbit.startAct(thread.id);
    if (result.ok) record(result.value); else setStatus(result.error);
    if (stream.current.frame) cancelAnimationFrame(stream.current.frame);
    stream.current = { frame: 0, text: '', thinking: '', threadId: '' };
    setStreamThinking('');
    setPending(undefined); setStreamText('');
  }
  async function restore(stepId: string) {
    if (!thread) return;
    const result = await window.orbit.restore(thread.id, stepId);
    if (result.ok) record(result.value); else setStatus(result.error);
  }
  async function manageTask() {
    if (!managed) return;
    if (taskDialog === 'rename') {
      const result = await window.orbit.rename(managed.id, titleDraft);
      if (!result.ok) { setStatus(result.error); return; }
      record(result.value);
    } else {
      const result = await window.orbit.remove(managed.id);
      if (!result.ok) { setStatus(result.error); return; }
      setData(previous => ({ ...previous, threads: previous.threads.filter(item => item.id !== managed.id) }));
      drafts.current.discard(draftSlot(managed.id));
      if (active === managed.id) { switchDraft(undefined, undefined, true); setActive(undefined); }
    }
    setTaskDialog(undefined);
  }
  async function shareThread(item: Thread, kind: 'markdown' | 'file' | 'json' | 'code') {
    if (kind === 'file' || kind === 'json') {
      const result = await window.orbit.proposeChatExport(item.id, kind === 'json' ? 'json' : 'markdown');
      if (result.ok) setSaveProposal(result.value); else setStatus(result.error);
      return;
    }
    const result = kind === 'markdown' ? await window.orbit.copy(chatMarkdown(item)) : await window.orbit.copyChatCode(item.id);
    if (result.ok) setToast({ text: 'Copied' }); else setStatus(result.error);
  }
  function openChatMatch(match: ChatMatch) {
    changeThread(match.id);
    if (!match.messageId) return;
    const chat = data.threads.find(item => item.id === match.id);
    const index = chat?.messages.findIndex(message => message.id === match.messageId) ?? -1;
    if (chat && index >= 0) {
      setHistory({ id: match.id, count: Math.max(60, chat.messages.length - index + 20) });
      pendingSearchFocus.current = { threadId: match.id, messageId: match.messageId };
      setSearchTarget({ threadId: match.id, messageId: match.messageId });
    }
  }
  async function openFolderTask() {
    const target = thread?.mode === 'plan' && !thread.workspace ? thread : await newThread('plan');
    if (!target) return;
    const result = await window.orbit.chooseWorkspace(target.id);
    if (result.ok) record(result.value); else setStatus(result.error);
  }
  async function switchTheme() {
    const light = data.theme === 'light' || (data.theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
    const result = await window.orbit.setTheme(light ? 'dark' : 'light');
    if (result.ok) setData(previous => ({ ...previous, theme: light ? 'dark' : 'light' }));
    else setStatus(result.error);
  }
  function focusComposer() { setView('thread'); requestAnimationFrame(() => compose.current?.focus()); }
  function openChatDialog(kind: 'rename' | 'delete', item: Thread) {
    setManagedId(item.id);
    setTitleDraft(item.title);
    setTaskDialog(kind);
  }
  const actions: PaletteAction[] = [
    { label: 'New chat', icon: 'plus', keys: 'Ctrl+N', run: () => void newThread('chat') },
    { label: 'New task', icon: 'task', keys: 'Ctrl+Shift+N', run: () => void newThread('plan') },
    { label: 'Open folder', icon: 'folder', run: () => void openFolderTask() },
    { label: 'Switch model', icon: 'bolt', run: () => { setView('thread'); setModelOpen(true); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.model-menu .flyout button')?.focus()); } },
    { label: 'Settings', icon: 'gear', keys: 'Ctrl+,', run: () => setView('settings') },
    { label: 'Keyboard shortcuts', icon: 'task', keys: 'Ctrl+/', run: () => setShortcutsOpen(true) },
    { label: 'Toggle theme', icon: 'sun', run: () => void switchTheme() },
    { label: 'Focus composer', icon: 'chat', keys: 'Ctrl+L', run: focusComposer },
  ];
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => {
      if (setup || opening || loadError) return;
      const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].at(-1);
      if (modal && event.key === 'Tab') {
        const items = Array.from(modal.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]'));
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (!modal.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
        return;
      }
      const action = shortcut(event);
      if (action === 'escape' && event.defaultPrevented) return;
      if (action === 'escape') {
        if (whatsNew) closeWhatsNew();
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (saveProposal) void decideSave(false);
        else if (taskDialog) setTaskDialog(undefined);
        else if (projectDialog) setProjectDialog(undefined);
        else if (memoryDraft !== undefined) setMemoryDraft(undefined);
        else if (editingMessage) setEditingMessage(undefined);
        else if (viewImage) setViewImage(undefined);
        else if (voice.recording) voice.stop(true);
        else if (openComparison) closeComparison();
        else if (pending && document.activeElement === compose.current) void window.orbit.stop(pending);
        else if (canvas) setCanvas(undefined);
        else if (view !== 'thread') setView('thread');
        else if (narrow && narrowSidebar) setNarrowSidebar(false);
        else if (diffOpen || files || preview) { setDiffOpen(false); setFiles(undefined); setPreview(undefined); }
        else if (promptMenu || modelOpen || addOpen) { setPromptMenu(false); setModelOpen(false); setAddOpen(false); }
        else {
          const menu = document.querySelector<HTMLDetailsElement>(':is(.thread-actions,.message-menu,.mode-menu,.share-menu)[open]');
          if (!menu) return;
          menu.open = false;
          requestAnimationFrame(() => compose.current?.focus());
        }
      } else if (!modal && action === 'voice' && view === 'thread' && (voice.recording || (!pending && !approval && voiceEnabled(voice.count)))) {
        if (!event.repeat) { setAddOpen(false); setPromptMenu(false); void voice.toggle(); }
      } else if (!modal && action === 'palette') setPaletteOpen(true);
      else if (!modal && action === 'new-chat') void newThread('chat');
      else if (!modal && action === 'new-task') void newThread('plan');
      else if (!modal && action === 'focus') focusComposer();
      else if (!modal && action === 'sidebar') void toggleSidebar();
      else if (!modal && action === 'attach') pickFiles();
      else if (!modal && action === 'temporary') toggleTemporary();
      else if (!modal && action === 'canvas') toggleCanvas();
      else if (!modal && action === 'settings') setView('settings');
      else if (!modal && action === 'shortcuts') setShortcutsOpen(true);
      else if (!modal && (action === 'copy-reply' || action === 'copy-code')) {
        const replies = [...visibleMessages].reverse().filter(message => message.role === 'assistant' && message.text);
        const text = action === 'copy-reply' ? replies[0]?.text
          : replies.map(message => codeCanvases(message.text).at(-1)?.source).find(Boolean);
        if (text) void copyCanvas(text);
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });
  const layered = Boolean(view !== 'thread' || whatsNew || shortcutsOpen || paletteOpen || saveProposal || taskDialog || projectDialog
    || memoryDraft !== undefined || viewImage || canvas || panelOpen || modelOpen || promptMenu || addOpen);
  const wasLayered = useRef(false);
  useEffect(() => {
    if (wasLayered.current && !layered) requestAnimationFrame(() => {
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
      compose.current?.focus();
    });
    wasLayered.current = layered;
  }, [layered]);
  useEffect(() => {
    if (!saveProposal && !taskDialog && !projectDialog && memoryDraft === undefined) return;
    const previous = document.activeElement as HTMLElement | null;
    document.querySelector<HTMLElement>('.modal .secondary, .modal input')?.focus();
    return () => previous?.focus();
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
  async function decideSave(approved: boolean) {
    if (!saveProposal) return;
    const result = await window.orbit.decideSave(saveProposal.id, approved);
    setSaveProposal(undefined);
    if (!result.ok) setStatus(result.error);
    else if (approved) setToast({ text: 'Saved' });
  }
  const groups = groupChats(data.threads, new Date());
  const hosted = connection && !['127.0.0.1', 'localhost'].includes(new URL(connection.url).hostname);
  if (setup || opening || loadError) return <div className="app-shell">
    <header className="thread-bar startup-header"><div className="title-brand"><Mark/><strong>Orbit</strong></div></header>
    {opening || loadError ? <main className="startup-state">
      {opening ? <p role="status">Opening Orbit…</p> : <><p role="alert">{loadError}</p>
        <button className="primary" onClick={() => { setLoadError(''); setOpening(true); setLoadAttempt(loadAttempt + 1); }}>Try again</button></>}
    </main> : <Onboarding connections={data.connections} onFinish={finishSetup} onSkip={() => finishSetup()}/>}
  </div>;
  return <div className="app-shell">
    <a className="skip-workspace" href="#orbit-main" onClick={event => {
      event.preventDefault();
      document.getElementById('orbit-main')?.focus();
    }}>Skip to workspace</a>
    <input ref={fileInput} type="file" accept={uploadAccept} hidden multiple onChange={event => {
      const files = Array.from(event.target.files ?? []);
      event.currentTarget.value = '';
      void addUploads(files);
    }}/>
    <div className="workspace">
      {!sidebarHidden && <aside className="sidebar"
        style={{ '--sidebar-sized': (sidebarWidth ?? data.sidebarWidth ?? SIDEBAR_DEFAULT) + 'px' } as CSSProperties}>
        <div className="sidebar-brand"><div className="title-brand"><Mark/><strong>Orbit</strong></div>
          <button className="icon-plain" aria-label="Collapse sidebar" title="Collapse sidebar (Ctrl+B)" onClick={() => void toggleSidebar()}><Icon name="sidebar" size={18}/></button>
        </div>
        <div className="sidebar-top">
          <button className="sidebar-row" onClick={() => void newThread('chat')}><Icon name="plus" size={18}/><span>New chat</span><kbd>Ctrl N</kbd></button>
          <button className="sidebar-row" onClick={() => setPaletteOpen(true)}><Icon name="search" size={18}/><span>Search</span><kbd>Ctrl K</kbd></button>
          <button className={'sidebar-row' + (view === 'library' ? ' active' : '')} onClick={() => setView('library')}><Icon name="book" size={18}/><span>Library</span></button>
        </div>
        <nav className="history scroll" aria-label="Chats">
          <section><div className="projects-label"><h2>Projects</h2>
            <button type="button" className="icon-plain" aria-label="New project" title="New project" onClick={() => {
              setNewProjectName(''); setNewProjectColor('stone'); setProjectDialog('new');
            }}><Icon name="plus" size={16}/></button></div>
            {data.projects?.map(item => <button className={'sidebar-row project-row' + (project?.id === item.id ? ' active' : '')}
              type="button" key={item.id} title={item.name} onClick={() => showProject(item)}>
              <i className="project-color" data-swatch={item.color}/><span>{item.name}</span></button>)}
          </section>
          {groups.map(group => <section key={group.label}>
            <h2>{group.label}</h2>{group.chats.map(item => <div key={item.id} className={'chat-history-row' + (item.id === active && view === 'thread' ? ' active' : '')}>
              <button className="chat-history-title" title={item.title} onClick={() => changeThread(item.id)}>{item.title}</button>
              <details className="thread-actions"><summary aria-label="Chat actions" title="Chat actions"><Icon name="more" size={16}/></summary>
                <div className="flyout">
                  <button type="button" onClick={event => {
                    event.currentTarget.closest('details')!.open = false; void changeChatFlags(item, 'pin', !item.pinned);
                  }}>{item.pinned ? 'Unpin' : 'Pin'}</button>
                  <button onClick={event => { event.currentTarget.closest('details')!.open = false; openChatDialog('rename', item); }}>Rename</button>
                  <button type="button" aria-expanded={moveChat === item.id} onClick={() => setMoveChat(moveChat === item.id ? undefined : item.id)}>
                    Move to project <Icon name="right" size={14}/></button>
                  {moveChat === item.id && <div className="move-project-list scroll">
                    <button type="button" onClick={event => { event.currentTarget.closest('details')!.open = false;
                      setMoveChat(undefined); void changeChatFlags(item, 'project', null);
                    }}>No project</button>
                    {data.projects?.map(target => <button key={target.id} type="button" onClick={event => {
                      event.currentTarget.closest('details')!.open = false; setMoveChat(undefined);
                      void changeChatFlags(item, 'project', target.id);
                    }}>{target.name}</button>)}
                  </div>}
                  <button onClick={event => { event.currentTarget.closest('details')!.open = false; void shareThread(item, 'file'); }}>Export</button>
                  <button onClick={event => { event.currentTarget.closest('details')!.open = false; void changeChatFlags(item, 'archive', true); }}>Archive</button>
                  <button className="danger-text" onClick={event => { event.currentTarget.closest('details')!.open = false; openChatDialog('delete', item); }}>Delete</button>
                </div>
              </details>
            </div>)}
          </section>)}
        </nav>
        <div className="sidebar-foot">
          <button className={'sidebar-row' + (view === 'phone' ? ' active' : '')} onClick={() => setView('phone')}><Icon name="phone" size={18}/><span>Phone</span><i className={phoneHealth?.status === 'paired' ? 'phone-dot paired' : 'phone-dot'}/></button>
          <div className="profile-row"><span className="profile-letter">{(data.personal?.name || 'Orbit')[0].toUpperCase()}</span>
            <span>{data.personal?.name || 'Orbit'}</span>
            <button className="icon-plain" aria-label="Settings" title="Settings" onClick={() => setView('settings')}><Icon name="gear" size={18}/></button>
          </div>
        </div>
        {!narrow && <div className="sidebar-resizer" role="separator" aria-label="Resize navigation"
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
              <button className="icon-plain" aria-label="Show sidebar" title="Show sidebar (Ctrl+B)" onClick={() => void toggleSidebar()}><Icon name="sidebar" size={18}/></button>
              <button className="icon-plain" aria-label="New chat" title="New chat (Ctrl+N)" onClick={() => void newThread('chat')}><Icon name="plus" size={18}/></button>
            </>}
            {view === 'thread' && <ModelMenu connections={data.connections} selected={connection} model={thread?.model}
              open={modelOpen} toggle={() => setModelOpen(value => !value)} choose={(id, name) => void choose(id, name)}
              settings={() => { setView('settings'); setModelOpen(false); }}/>}
          </div>
          {view === 'thread' && <div className="header-actions">
            <button type="button" className={'icon-plain' + (thread?.temporary ? ' active' : '')}
              aria-label="Temporary chat" title="Temporary chat (Ctrl+Shift+T)"
              aria-pressed={Boolean(thread?.temporary)} onClick={toggleTemporary}><Icon name="temporary" size={18}/></button>
            <button type="button" className={'icon-plain' + (canvas ? ' active' : '')}
              aria-label="Canvas" aria-pressed={Boolean(canvas)} title="Canvas (Ctrl+.)"
              disabled={!canvas && !currentCanvas} onClick={toggleCanvas}><Icon name="canvas" size={18}/></button>
            {thread && !thread.temporary && <details className="share-menu">
              <summary className="icon-plain" aria-label="Share" title="Share"><Icon name="share" size={18}/></summary>
              <div className="flyout">{(['markdown', 'file', 'json', 'code'] as const).map(kind => <button type="button" key={kind} onClick={event => {
                event.currentTarget.closest('details')!.open = false; void shareThread(thread, kind);
              }}>{kind === 'markdown' ? 'Copy as Markdown' : kind === 'file' ? 'Export as Markdown file' : kind === 'json' ? 'Export as JSON' : 'Copy share code'}</button>)}</div>
            </details>}
          </div>}
        </header>
        {view === 'settings' ? <Suspense fallback={<section className="settings"><div className="page-inner" role="status">Loading settings…</div></section>}>
          <Settings data={data} voiceMissing={voice.count === 0} update={setData} close={() => setView('thread')} runSetup={() => setSetup(true)}
            openWhatsNew={whatsNewAvailable ? () => setWhatsNew('settings') : undefined}
          unarchive={item => void changeChatFlags(item, 'archive', false)} deleteChat={item => openChatDialog('delete', item)}/></Suspense> :
          view === 'library' ? <Library data={data} update={setData} initial={fixture === 'personas' ? 'persona' : fixture === 'backups' ? 'backups' : 'prompts'} close={() => setView('thread')} usePrompt={value => { setDraft(value); setView('thread'); requestAnimationFrame(() => compose.current?.focus()); }}/> :
          view === 'phone' ? <Phone close={() => setView('thread')} onHealth={setPhoneHealth}/> : <>
          {thread?.temporary && <div className="temporary-banner"><span><Icon name="temporary" size={16}/>Temporary chat. It won't be saved.</span></div>}
          {thread?.workspace && <div className="scope-bar"><Icon name="folder" size={16}/><span title={thread.workspace}>{thread.workspace}</span><button className="secondary" onClick={() => void showFiles()}>Browse files</button>{thread.instructions && <button className="secondary" onClick={() => { setFiles(undefined); setPreview({ title: 'Notes for Orbit', text: thread.instructions! }); }}>Notes</button>}</div>}
          {!historyDismissed && data.historyNotice && <div className="history-notice voice-notice" role="status">
            <p className="error">{data.historyNotice.message}</p>
            <div className="history-notice-actions">
              {data.historyNotice.canShowFile && <button type="button" className="secondary"
                onClick={() => void window.orbit.showHistoryFile()}>Show file</button>}
              <button type="button" className="icon-plain" aria-label="Dismiss" title="Dismiss"
                onClick={() => setHistoryDismissed(true)}><Icon name="close" size={18}/></button>
            </div>
          </div>}
          {thread && thread.mode !== 'chat' && <TodoPanel todos={thread.todos}/>}
          {thread && thread.mode !== 'chat' && <WorkActivity steps={thread.steps ?? []}/>}
          <div className="thread scroll" ref={log} onScroll={event => {
            const element = event.currentTarget;
            setShowJumpToLatest(shouldShowJumpToLatest(element, Boolean(visibleMessages.length || visiblePending)));
            if (element.scrollTop < 32) showOlder();
          }}>
            {project && !thread && !visiblePending ? <ProjectPage key={project.id} project={project} update={updateProject}
              chats={data.threads.filter(item => item.projectId === project.id && !item.archived)}
              openChat={changeThread} openFile={file => void showUpload(file)} deleteProject={() => setProjectDialog('delete')}/>
            : !thread?.messages.length && !visiblePending ? mode === 'chat' ? <EmptyChat key={active ?? 'new'}
              persona={data.personas.find(persona => persona.name === (thread?.persona ?? data.activePersona))}
              name={data.personal?.name} projectName={project?.name}
              attach={pickFiles} setPrompt={text => { setDraft(text); compose.current?.focus(); }}/>
            : <div className="welcome task-welcome">
              <h1>Open a folder to start a task</h1>
              <p>Give Orbit a project folder so it can help you plan the work.</p>
              {!thread?.workspace && <button className="primary" onClick={() => void chooseWorkspace()}><Icon name="folder" size={16}/> Open folder</button>}
            </div> : <div className="messages">
              {historyStart > 0 && <button type="button" className="secondary earlier-messages" onClick={showOlder}>Show earlier messages</button>}
              {paintedMessages.map(message => message.notice === 'summary'
                ? <SummaryNotice key={message.id} text={message.text} replaced={thread?.summary?.text === message.text ? thread.summary.replaced : undefined}/>
                : message.role === 'tool'
                ? <details key={message.id} className="tool-output"><summary><StepStatus state={thread?.steps?.find(step => step.callId === message.toolId)?.status}/> Workspace tool output</summary><pre>{message.text}</pre></details>
                : message.role === 'user' ? <div key={message.id} className="user-row" data-message-id={message.id} tabIndex={-1}>
                  {message.attachments?.length ? <SentAttachments files={message.attachments} open={file => void showUpload(file)}/> : null}
                  {editingMessage?.id === message.id && thread ? <form className="edit-message" onSubmit={event => {
                    event.preventDefault();
                    const text = editingMessage.text;
                    void streamBranch(message, () => window.orbit.editMessage(thread.id, message.id, text), text);
                  }}>
                    <textarea autoFocus aria-label="Edit message" maxLength={64000} value={editingMessage.text}
                      onChange={event => setEditingMessage({ id: message.id, text: event.target.value })}/>
                    <div><button type="button" className="secondary" onClick={() => setEditingMessage(undefined)}>Cancel</button>
                      <button className="primary" disabled={(!editingMessage.text.trim() && !message.attachments?.length) || Boolean(pending)}>Send</button></div>
                  </form> : <>
                    {message.text && <div className="user-bubble">{message.text}</div>}
                    <div className="message-actions">
                      {activeTree && <BranchArrows siblings={siblingsOf(activeTree, message.id)} id={message.id}
                        onMove={offset => void changeBranch(message, offset)} disabled={Boolean(pending)}/>}
                      <CopyMessage text={message.text}/>
                      {mode === 'chat' && <button type="button" className="icon-plain" aria-label="Edit" title="Edit"
                        disabled={Boolean(pending)} onClick={() => setEditingMessage({ id: message.id, text: message.text })}><Icon name="edit" size={17}/></button>}
                    </div>
                  </>}
                </div>
                : openComparison?.originalId === message.id ? <ComparisonView key={openComparison.originalId}
                  original={{ model: message.model ?? thread?.model ?? connection?.model ?? 'Model', reply: message }}
                  candidate={{ model: openComparison.model, error: openComparison.error, streaming: comparing === openComparison.threadId, waiting: waitingForModel,
                    reply: candidate ?? (comparing === openComparison.threadId
                      ? { id: '', role: 'assistant', text: streamText, thinking: streamThinking, status: 'streaming' }
                      : openComparison.error ? undefined : { id: '', role: 'assistant', text: '', status: 'cancelled' }) }}
                  keep={choice => void keepComparison(choice)} keeping={keeping} close={closeComparison}
                  stop={() => void window.orbit.stop(openComparison.threadId)} save={text => void saveCode(text)} canvas={openCanvas}/>
                : message.text || message.thinking || message.status === 'cancelled' || message.status === 'error'
                  ? <div key={message.id} data-message-id={message.id} tabIndex={-1} className={'assistant-row' + (message.id === lastReply ? ' last-reply' : '')}
                      title={message.model}>
                    <span className="assistant-marker"><Mark/>
                      {(message.model || thread?.model || connection?.model) && <small className={message.model && message.model !== (thread?.model ?? connection?.model) ? 'model-name' : 'model-name same'}>
                        {message.model ?? thread?.model ?? connection?.model}
                      </small>}
                    </span><div className="answer">
                      <ThoughtLine text={message.thinking} milliseconds={message.thinkingMs}/>
                      {message.text && <div className="markdown"><RenderMessage text={message.text} save={saveReplyCode} canvas={showReplyCanvas}/></div>}
                      {message.status === 'cancelled' && <p className="stopped-reply">Stopped</p>}
                      {message.status === 'error' && <div className="reply-error" role="status">
                        <span>{message.error ?? (message.text ? '' : 'Orbit could not finish the reply. Try again.')}</span>
                        <button className="secondary" disabled={Boolean(pending || approval)}
                          onClick={() => retryMessage(message)}>Try again</button>
                      </div>}
                      <div className="message-actions">
                        {activeTree && <BranchArrows siblings={siblingsOf(activeTree, message.id)} id={message.id}
                          onMove={offset => void changeBranch(message, offset)} disabled={Boolean(pending)}/>}
                        {message.text && <>
                          <CopyMessage text={message.text}/>
                          <button type="button" className="icon-plain" aria-label={reading === message.id ? 'Stop reading' : 'Read aloud'}
                            title={reading === message.id ? 'Stop reading' : 'Read aloud'} onClick={() => startReading(message)}>
                            <Icon name={reading === message.id ? 'stop' : 'speak'} size={17}/>
                          </button>
                        </>}
                        {mode === 'chat' && message.status !== 'error' && <RetryMenu connection={connection}
                          model={message.model ?? thread?.model ?? connection?.model}
                          disabled={Boolean(pending || openComparison || keeping)} retry={(style, model) => retryMessage(message, style, model)}
                          compare={model => void startComparison(message, model)}/>}
                        {message.text && <details className="message-menu">
                          <summary className="icon-plain" aria-label="More reply actions" title="More reply actions"><Icon name="more" size={17}/></summary>
                          <div className="flyout">
                            <button type="button" onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              void window.orbit.copy(message.text);
                            }}>Copy as Markdown</button>
                            {replyCanvas(message.text) && <button type="button" onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              const item = replyCanvas(message.text);
                              if (item) openCanvas(item);
                            }}>Open in canvas</button>}
                            <button type="button" onClick={event => {
                              event.currentTarget.closest('details')!.open = false;
                              setMemoryDraft((window.getSelection()?.toString() || message.text).slice(0, 300));
                            }}>Remember this</button>
                          </div>
                        </details>}
                      </div>
                    </div>
                  </div> : null)}
              {visiblePending && comparing !== thread?.id && <>{(outgoing || outgoingFiles.length > 0) && <div className="user-row">
                <SentAttachments files={outgoingFiles} open={file => void showUpload(file)}/>
                {outgoing && <div className="user-bubble">{outgoing}</div>}
              </div>}{runningCommand && <section className="approval"><div className="section-label"><StepStatus state="running"/><div><h2>Command output</h2><p className="path-text">{approval?.params.command}</p></div></div><pre className="command-console scroll">{commandOutput || 'Waiting for output…'}</pre></section>}
              {!runningCommand || streamText ? <div className="assistant-row">
                <span className="assistant-marker"><OrbitIndicator writing={Boolean(streamText)}/></span>
                <div className="answer">
                  {!streamText && <ThoughtLine running/>}
                  {waitingForModel && <p className="muted" role="status">Still waiting for the model.</p>}
                  {streamText && <><ThoughtLine text={streamThinking}/><div className="markdown"><RenderMessage text={streamText}/></div></>}
                </div>
              </div> : null}</>}
              {thread?.steps?.filter(step => step.status === 'blocked').map(step => <section key={step.id} className="approval blocked"><div className="section-label"><StepStatus state="blocked"/><div><h2>Command blocked <span className="risk-label">Risky</span></h2><p>{step.output}</p></div></div><pre className="command-console">{step.params.command}</pre></section>)}
              {thread?.steps?.filter(step => step.checkpoint).map(step => <details key={step.id} className="tool-output"><summary>{step.output}</summary><button className="secondary" disabled={Boolean(approval) || visiblePending} onClick={() => void restore(step.id)}>Restore to before this step</button></details>)}
              {planReady && <section className="approval plan-start"><div><h2>Ready to start?</h2><p className="muted">You’ll review each change before it runs.</p></div><button className="primary" onClick={() => void startAct()}>Start</button></section>}
              {approval && !visiblePending && <section className="approval"><div className="section-label"><StepStatus state={approval.status}/><div><h2>{approval.changes ? (approval.name === 'restore' ? 'Restore workspace files' : approval.name === 'edit_file' ? 'Edit a workspace file' : 'Write a workspace file') : approval.name === 'run_command' ? (approval.shell ? 'Run a PowerShell command' : 'Run a PowerShell inspection') : approval.name === 'read_file' ? 'Read a workspace file' : approval.name === 'search_files' ? 'Search the workspace' : 'List workspace files'}</h2><p>{approval.changes ? 'Review the proposed changes before approving' : approval.name === 'run_command' ? thread?.workspace : 'Read only'}</p></div></div>
                {approval.changes ? <><ChangePreview changes={approval.changes}/><button className="secondary diff-button" onClick={() => { setFiles(undefined); setPreview(undefined); setCanvas(undefined); setDiffOpen(!diffOpen); }}>{diffOpen ? 'Close review panel' : 'Open review panel'}</button></> : approval.name === 'run_command' ? <><pre className="command-console">{approval.params.command}</pre><RiskList risks={approval.risks}/></> : <p className="path-text">{approval.params.path ?? '.'}</p>}{approval.params.pattern && <p className="muted">{approval.params.pattern}</p>}
                {feedback !== undefined && <label className="feedback">Feedback<input value={feedback} maxLength={2000} onChange={event => setFeedback(event.target.value)}/></label>}
                <div className="approval-actions" role="group" aria-label="Review decision"><button type="button" className="secondary" onClick={() => void decideTool(approval, false)}>Reject</button><button type="button" className="secondary" onClick={() => feedback === undefined ? setFeedback('') : void decideTool(approval, false)}>Reject with feedback</button><button type="button" className="primary" onClick={() => approval.risks?.length ? setRiskConfirm(true) : void decideTool(approval, true)}>Approve</button></div>
                {riskConfirm && approval.risks?.length ? <div className="risk-confirm" role="alertdialog" aria-label="Confirm risky command"><p>This command is risky. Run it anyway?</p><div className="approval-actions"><button type="button" className="secondary" autoFocus onClick={() => setRiskConfirm(false)}>Cancel</button><button type="button" className="danger" onClick={() => void decideTool(approval, true, true)}>Run risky command</button></div></div> : null}</section>}
            </div>}
          </div>
          <div className="composer-zone"><div className="composer-wrap">
            {showJumpToLatest && <button type="button" className="jump-latest" aria-label="Jump to latest message"
              title="Jump to latest message" onClick={jumpToLatest}><Icon name="down" size={16}/>Latest</button>}
            {status && <p className="error" role="status">{status}</p>}
            {voice.error && <VoiceNotice error={voice.error}/>}
            <form className="composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
              {token && <ComposerMenu label={token.kind === 'command' ? 'Commands' : 'Files and folders'} options={menuOptions} selected={menuSelected}
                empty={token.kind === 'command' ? 'No command starts with /' + token.query + '. Press Enter to send it as text.' : mentionFiles ? 'No matching file or folder in this task.' : 'Reading the folder'}
                choose={chooseMenu} hover={setMenuIndex}/>}
              {promptMenu && <div className="prompt-popover flyout" aria-label="Saved prompts">{data.prompts.map(prompt => <button type="button" key={prompt.text} onClick={() => { setDraft(prompt.text); setPromptMenu(false); compose.current?.focus(); }}><strong>{prompt.title}</strong></button>)}<button type="button" onClick={() => { setPromptMenu(false); setView('library'); }}>Open prompt library</button></div>}
              {!visiblePending && <AttachmentList rows={uploadDraft.rows} remove={key => void uploadDraft.remove(key)}
                retry={key => void uploadDraft.retry(key, thread?.id)} open={file => void showUpload(file)}/>}
              {attachments.length > 0 && <div className="attached">{attachments.map(file => <button type="button" key={file} onClick={() => setAttachments(current => current.filter(item => item !== file))}><Icon name="file" size={14}/>{file}<Icon name="close" size={12}/></button>)}</div>}
              {voice.recording ? <VoiceDraft recording={voice.recording}/> : <textarea ref={compose} value={draft} onChange={event => { setDraft(event.target.value); setCursor(event.target.selectionStart); setMenuClosed(undefined); voice.clearError(); }} onKeyDown={composerKey}
                onSelect={event => setCursor(event.currentTarget.selectionStart)} aria-autocomplete="list"
                aria-controls={token ? composerMenuId : undefined} aria-activedescendant={token && menuOptions.length ? optionId(menuSelected) : undefined} placeholder={thread?.temporary ? 'Message Orbit (temporary)' : inTask ? 'Describe the work. Type / for commands or @ for files' : project ? 'Message Orbit in ' + project.name : 'Message Orbit'}
                aria-label="Message Orbit" rows={1} maxLength={64000}/>}
              {voice.recording ? <VoiceToolbar recording={voice.recording} stop={voice.stop}/> : <div className="composer-actions">
                <div className="composer-tools">
                  <div className="add-menu">
                    <button type="button" className="add-button icon-plain" aria-label="Add to message" title="Add to message"
                      aria-expanded={addOpen} onClick={() => setAddOpen(value => !value)}><Icon name="plus" size={18}/></button>
                    {addOpen && <div className="flyout composer-menu">
                      <button type="button" onClick={pickFiles}>Add photos and files</button>
                      {mode !== 'chat' && <button type="button" disabled={!thread?.workspace} onClick={() => {
                        setAddOpen(false); void showFiles();
                      }}>Add from workspace</button>}
                      <button type="button" onClick={() => { setAddOpen(false); setView('library'); }}>Use a prompt</button>
                    </div>}
                  </div>
                  <details className="mode-menu">
                    <summary className={mode !== 'chat' ? 'active' : ''} aria-label="Mode">{mode === 'chat' ? 'Chat' : mode === 'plan' ? 'Plan' : 'Act'}<Icon name="down" size={14}/></summary>
                    <div className="flyout composer-menu">
                      {(['chat', 'plan', 'act'] as const).map(next => <button type="button" key={next}
                        disabled={next !== mode && next === 'act' && !planReady} onClick={event => {
                          const menu = event.currentTarget.closest('details');
                          if (menu) menu.open = false;
                          if (next === mode) return;
                          if (next === 'act') void startAct(); else void newThread(next);
                        }}>{next === 'chat' ? 'Chat' : next === 'plan' ? 'Plan' : 'Act'}{next === mode && <Icon name="check" size={16}/>}</button>)}
                    </div>
                  </details>
                </div>
                <div className="composer-right">
                  <ContextRing used={thread?.usedTokens} limit={connection?.contextTokens}
                    onSummarize={thread && !pending && !approval ? () => void summarizeOlder() : undefined}/>
                  {voiceEnabled(voice.count) && <button type="button" className="icon-plain" aria-label="Voice typing"
                    title="Voice typing (Ctrl+Shift+Space)" disabled={Boolean(pending || approval)}
                    onClick={() => { setAddOpen(false); setPromptMenu(false); void voice.toggle(); }}><Icon name="microphone" size={18}/></button>}
                  {visiblePending ? <button type="button" className="send-button" aria-label="Stop" title="Stop" onClick={() => void window.orbit.stop(pending!)}><span className="stop-orbit"><Mark size={34} orbiting/></span><Icon name="stop" size={17}/></button> : <button className="send-button" aria-label="Send message" title="Send message" disabled={(!draft.trim() && !uploadDraft.files.length) || uploadDraft.reading || Boolean(pending || keeping) || Boolean(approval) || (mode !== 'chat' && !thread?.workspace)}><Icon name="send"/></button>}
                </div>
              </div>}
            </form><div className="composer-caption">{hosted && connection ? 'Using ' + connection.name + '. Your messages and files go to ' + connection.name + '.' : 'Answers can be wrong. Double-check anything important.'}</div>
          </div></div>
          {(files || preview) && <aside className="side-panel" aria-label="Workspace file preview"><div className="panel-heading"><h2>{preview?.title ?? 'Workspace files'}</h2><button className="icon-plain" aria-label="Close preview" title="Close preview" onClick={() => { setFiles(undefined); setPreview(undefined); }}><Icon name="close" size={16}/></button></div>{preview ? <><pre className="scroll">{preview.text}</pre>{files && <div className="approval-actions"><button className="secondary" onClick={() => setPreview(undefined)}>Back to files</button><button className="primary" disabled={attachments.length >= 4 || attachments.includes(preview.title)} onClick={() => { setAttachments(current => [...current, preview.title]); setPreview(undefined); setFiles(undefined); }}>Attach</button></div>}</> : <div className="panel-files scroll">{files?.filter(item => item.kind === 'file').map(item => <button key={item.path} onClick={() => void showFile(item.path)}><Icon name="file" size={16}/>{item.path}</button>)}{!files?.some(item => item.kind === 'file') && <p className="muted">No files to preview.</p>}</div>}</aside>}
          {canvas && versions.length > 0 && <Suspense fallback={null}><Canvas key={canvas.key} versions={versions} selected={canvasIndex}
            change={index => setCanvas(versions[index])} close={() => setCanvas(undefined)}
            copy={text => void copyCanvas(text)} save={(text, document) => void saveCode(text, document)}
            savedSource={thread?.artifactEdits?.[canvas.key]} saveEdit={saveCanvasEdit}
            unsavedSource={thread ? canvasDrafts.current.get(thread.id + ':' + canvas.key) : undefined}
            saveDraft={source => {
              if (!thread) return;
              const key = thread.id + ':' + canvas.key;
              if (source === undefined) canvasDrafts.current.delete(key);
              else canvasDrafts.current.set(key, source);
            }}
            resize={resizeCanvas} storeWidth={rememberCanvasWidth}/></Suspense>}
          {diffOpen && approval?.changes && <aside className="side-panel diff-panel" aria-label="Change review"><div className="panel-heading"><h2>Review changes</h2><button className="icon-plain" aria-label="Close review panel" title="Close review panel" onClick={() => setDiffOpen(false)}><Icon name="close" size={16}/></button></div><div className="scroll"><ChangePreview changes={approval.changes}/></div></aside>}
        </>}
      </main>
    </div>
    {whatsNew && <WhatsNew carriedSettings={upgradedCleanly} close={closeWhatsNew}/>}
    {dropping && <DropOverlay/>}
    {viewImage && !saveProposal && <ImageViewer file={viewImage} close={() => setViewImage(undefined)} save={() => void saveImage()}/>}
    {saveProposal && <div className="overlay"><section className="modal" role="dialog" aria-modal="true" aria-label="Approve file export"><h2>Save this file?</h2><p className="path-text">{saveProposal.path}</p><div className="form-actions"><button type="button" className="secondary" onClick={() => void decideSave(false)}>Cancel</button><button type="button" className="primary" onClick={() => void decideSave(true)}>Approve</button></div></section></div>}
    {memoryDraft !== undefined && <div className="overlay"><form className="modal" role="dialog" aria-modal="true" aria-label="Remember this"
      onSubmit={event => { event.preventDefault(); void remember(); }}>
      <h2>Remember this</h2><textarea aria-label="Memory" autoFocus rows={4} maxLength={300} value={memoryDraft}
        onChange={event => setMemoryDraft(event.target.value)}/>
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setMemoryDraft(undefined)}>Cancel</button>
        <button className="primary" disabled={!memoryDraft.trim()}>Save</button></div>
    </form></div>}
    {taskDialog && <div className="overlay"><form className="modal" role="dialog" aria-modal="true" aria-label={taskDialog === 'rename' ? 'Rename chat' : 'Delete chat?'} onSubmit={event => { event.preventDefault(); void manageTask(); }}><h2>{taskDialog === 'rename' ? 'Rename chat' : 'Delete chat?'}</h2>{taskDialog === 'rename' ? <label className="feedback">Title<input value={titleDraft} maxLength={100} onChange={event => setTitleDraft(event.target.value)}/></label> : <p className="muted">This deletes "{managed?.title}" and its files. You can't undo this.</p>}<div className="form-actions"><button type="button" className="secondary" onClick={() => setTaskDialog(undefined)}>Cancel</button><button className={'primary' + (taskDialog === 'delete' ? ' destructive' : '')} disabled={taskDialog === 'rename' && !titleDraft.trim()}>{taskDialog === 'rename' ? 'Rename' : 'Delete'}</button></div></form></div>}
    {projectDialog && <div className="overlay"><form className="modal" role="dialog" aria-modal="true"
      aria-label={projectDialog === 'new' ? 'New project' : 'Delete project?'} onSubmit={event => { event.preventDefault(); void manageProject(); }}>
      <h2>{projectDialog === 'new' ? 'New project' : 'Delete project?'}</h2>
      {projectDialog === 'new' ? <><label className="feedback">Name<input value={newProjectName} onChange={event => setNewProjectName(event.target.value)}
        maxLength={100}/></label><ProjectColors value={newProjectColor} change={setNewProjectColor}/></> : <p className="muted">Its chats stay in your chat list.</p>}
      <div className="form-actions"><button type="button" className="secondary" onClick={() => setProjectDialog(undefined)}>Cancel</button>
        <button className={'primary' + (projectDialog === 'delete' ? ' destructive' : '')}
          disabled={projectDialog === 'new' && !newProjectName.trim()}>{projectDialog === 'new' ? 'Create' : 'Delete'}</button>
      </div>
    </form></div>}
    {paletteOpen && <Palette actions={actions} chats={data.threads} openChat={openChatMatch} close={() => setPaletteOpen(false)}/>}
    {shortcutsOpen && <Suspense fallback={null}><ShortcutsSheet close={() => setShortcutsOpen(false)}/></Suspense>}
    {toast && <div className="toast" role="status">{toast.text}
      {toast.action && <button type="button" onClick={() => { toast.action?.(); setToast(undefined); }}>Undo</button>}</div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(new URLSearchParams(location.search).has('quick-ask')
  ? <Suspense fallback={null}><QuickPanel/></Suspense> : <App/>);
